import { createReadStream, createWriteStream } from 'node:fs'
import {
  mkdir,
  readdir,
  stat as fsStat
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { SFTPWrapper, Stats } from 'ssh2'
import {
  BINARY_SCAN_BYTES,
  MAX_EDIT_BYTES
} from '../../shared/file-limits'
import type { OpenRemoteFileResult, RemoteDirEntry } from '../../shared/types'

export class TransferAbortedError extends Error {
  constructor(message = 'Transfer canceled') {
    super(message)
    this.name = 'TransferAbortedError'
  }
}

export type TransferProgressFn = (info: {
  bytesTransferred: number
  bytesTotal: number
  filesDone: number
  filesTotal: number
  currentLocal: string
  currentRemote: string
}) => void

function joinRemote(dir: string, name: string): string {
  if (dir === '/') return `/${name}`
  return `${dir.replace(/\/$/, '')}/${name}`
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new TransferAbortedError()
}

export function listDir(
  sftp: SFTPWrapper,
  remotePath: string
): Promise<RemoteDirEntry[]> {
  return new Promise((resolve, reject) => {
    sftp.readdir(remotePath, (err, list) => {
      if (err) {
        reject(err)
        return
      }
      const entries = list
        .filter((e) => e.filename !== '.' && e.filename !== '..')
        .map((e) => {
          const attrs = e.attrs
          const mode = attrs.mode ?? 0
          const isDirectory = (mode & 0o170000) === 0o040000
          const isSymlink = (mode & 0o170000) === 0o120000
          const isFile = (mode & 0o170000) === 0o100000
          const path =
            remotePath === '/'
              ? `/${e.filename}`
              : `${remotePath.replace(/\/$/, '')}/${e.filename}`
          let type: RemoteDirEntry['type'] = '-'
          if (isDirectory) type = 'd'
          else if (isSymlink) type = 'l'
          else if (isFile) type = '-'
          return {
            name: e.filename,
            path,
            type,
            size: attrs.size ?? 0,
            modifyTime: (attrs.mtime ?? 0) * 1000,
            accessTime: (attrs.atime ?? 0) * 1000,
            isDirectory,
            isFile,
            isSymlink
          }
        })
        .sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
          return a.name.localeCompare(b.name)
        })
      resolve(entries)
    })
  })
}

export function readFileUtf8(
  sftp: SFTPWrapper,
  remotePath: string,
  maxBytes = 256_000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    const stream = sftp.createReadStream(remotePath, {
      start: 0,
      end: Math.max(0, maxBytes - 1)
    })
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      total += chunk.length
      if (total >= maxBytes) stream.destroy()
    })
    stream.on('error', reject)
    stream.on('close', () => {
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })
}

export function realpath(sftp: SFTPWrapper, remotePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    sftp.realpath(remotePath, (err, abs) => {
      if (err) reject(err)
      else resolve(abs)
    })
  })
}

export function statPath(sftp: SFTPWrapper, remotePath: string): Promise<Stats> {
  return new Promise((resolve, reject) => {
    sftp.stat(remotePath, (err, stats) => {
      if (err) reject(err)
      else resolve(stats)
    })
  })
}

function looksBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, BINARY_SCAN_BYTES))
  if (sample.includes(0)) return true
  let weird = 0
  for (let i = 0; i < sample.length; i++) {
    const c = sample[i]
    // Allow common whitespace; count other C0 controls as suspicious.
    if (c < 7 || (c > 13 && c < 32)) weird += 1
  }
  return sample.length > 0 && weird / sample.length > 0.3
}

/**
 * Load a remote text file for editing. Rejects oversized / binary files.
 */
export async function openRemoteTextFile(
  sftp: SFTPWrapper,
  remotePath: string,
  maxBytes = MAX_EDIT_BYTES
): Promise<OpenRemoteFileResult> {
  const stats = await statPath(sftp, remotePath)
  if (stats.isDirectory()) {
    throw new Error('Path is a directory')
  }
  const size = stats.size ?? 0
  if (size > maxBytes) {
    throw new Error(
      `File is too large to edit (${formatBytes(size)}; limit ${formatBytes(maxBytes)}). Use Live tail for logs.`
    )
  }

  const buf = await readFileBuffer(sftp, remotePath, size)
  if (looksBinary(buf)) {
    throw new Error('File looks binary and cannot be edited as text')
  }

  return {
    path: remotePath,
    content: buf.toString('utf8'),
    size,
    mtimeMs: (stats.mtime ?? 0) * 1000
  }
}

function readFileBuffer(
  sftp: SFTPWrapper,
  remotePath: string,
  expectedSize: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    const stream = sftp.createReadStream(remotePath)
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      total += chunk.length
      if (total > MAX_EDIT_BYTES) {
        stream.destroy(new Error('File exceeded edit size limit while reading'))
      }
    })
    stream.on('error', reject)
    stream.on('close', () => {
      const buf = Buffer.concat(chunks, total)
      // expectedSize may be 0 for some special files; still return what we got
      void expectedSize
      resolve(buf)
    })
  })
}

export function writeRemoteTextFile(
  sftp: SFTPWrapper,
  remotePath: string,
  content: string
): Promise<{ bytesWritten: number }> {
  const buf = Buffer.from(content, 'utf8')
  if (buf.length > MAX_EDIT_BYTES) {
    return Promise.reject(
      new Error(
        `Content exceeds edit size limit (${formatBytes(MAX_EDIT_BYTES)})`
      )
    )
  }

  return new Promise((resolve, reject) => {
    const stream = sftp.createWriteStream(remotePath)
    stream.on('error', reject)
    stream.on('close', () => {
      resolve({ bytesWritten: buf.length })
    })
    stream.end(buf)
  })
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${(n / (1024 * 1024)).toFixed(1)} MiB`
}

export function renameRemote(
  sftp: SFTPWrapper,
  fromPath: string,
  toPath: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    sftp.rename(fromPath, toPath, (err) => {
      if (err) reject(err)
      else resolve()
    })
  })
}

function mkdirRemote(sftp: SFTPWrapper, remotePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    sftp.mkdir(remotePath, (err) => {
      if (!err) {
        resolve()
        return
      }
      // Already exists is fine for recursive uploads.
      const code = String((err as NodeJS.ErrnoException).code ?? '')
      if (
        code === '4' ||
        code === 'EEXIST' ||
        /failure|exists|EEXIST/i.test(err.message)
      ) {
        resolve()
        return
      }
      reject(err)
    })
  })
}

async function ensureRemoteDir(
  sftp: SFTPWrapper,
  remotePath: string
): Promise<void> {
  if (!remotePath || remotePath === '/') return
  const parts = remotePath.split('/').filter(Boolean)
  let cur = ''
  for (const part of parts) {
    cur += `/${part}`
    try {
      const st = await statPath(sftp, cur)
      if (!st.isDirectory()) {
        throw new Error(`Remote path exists and is not a directory: ${cur}`)
      }
    } catch (err) {
      const code = String((err as NodeJS.ErrnoException)?.code ?? '')
      if (
        code === '2' ||
        code === 'ENOENT' ||
        /no such file|ENOENT/i.test(String(err))
      ) {
        await mkdirRemote(sftp, cur)
      } else if (
        !(err instanceof Error && /not a directory/i.test(err.message))
      ) {
        // Retry mkdir on other stat failures; mkdirRemote tolerates exists.
        await mkdirRemote(sftp, cur)
      } else {
        throw err
      }
    }
  }
}

interface LocalEntry {
  localPath: string
  relativePath: string
  isDirectory: boolean
  size: number
}

/** Walk a local path. `relativePath` is '' at the root, else path under root. */
async function walkLocal(
  rootPath: string,
  relativePath = ''
): Promise<LocalEntry[]> {
  const st = await fsStat(rootPath)
  if (st.isDirectory()) {
    const out: LocalEntry[] = [
      {
        localPath: rootPath,
        relativePath,
        isDirectory: true,
        size: 0
      }
    ]
    const names = await readdir(rootPath)
    for (const name of names) {
      const childRel = relativePath ? join(relativePath, name) : name
      out.push(...(await walkLocal(join(rootPath, name), childRel)))
    }
    return out
  }
  return [
    {
      localPath: rootPath,
      relativePath,
      isDirectory: false,
      size: st.size
    }
  ]
}

interface RemoteWalkEntry {
  remotePath: string
  relativePath: string
  isDirectory: boolean
  size: number
}

/** Walk a remote path. `relativePath` is '' at the root, else path under root. */
async function walkRemote(
  sftp: SFTPWrapper,
  rootPath: string,
  relativePath = ''
): Promise<RemoteWalkEntry[]> {
  const st = await statPath(sftp, rootPath)
  if (st.isDirectory()) {
    const out: RemoteWalkEntry[] = [
      {
        remotePath: rootPath,
        relativePath,
        isDirectory: true,
        size: 0
      }
    ]
    const children = await listDir(sftp, rootPath)
    for (const child of children) {
      const childRel = relativePath ? join(relativePath, child.name) : child.name
      out.push(...(await walkRemote(sftp, child.path, childRel)))
    }
    return out
  }
  return [
    {
      remotePath: rootPath,
      relativePath,
      isDirectory: false,
      size: st.size ?? 0
    }
  ]
}

function uploadOneFile(
  sftp: SFTPWrapper,
  localPath: string,
  remotePath: string,
  fileSize: number,
  onBytes: (n: number) => void,
  signal?: AbortSignal
): Promise<void> {
  assertNotAborted(signal)
  return new Promise((resolve, reject) => {
    const read = createReadStream(localPath)
    const write = sftp.createWriteStream(remotePath)
    let transferred = 0
    let settled = false

    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      read.destroy()
      try {
        write.destroy()
      } catch {
        // ignore
      }
      reject(err)
    }

    const onAbort = (): void => {
      fail(new TransferAbortedError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    read.on('data', (chunk: string | Buffer) => {
      const len = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
      transferred += len
      onBytes(Math.min(transferred, fileSize || transferred))
    })
    read.on('error', fail)
    write.on('error', fail)
    write.on('close', () => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      if (fileSize > 0) onBytes(fileSize)
      resolve()
    })
    read.pipe(write)
  })
}

function downloadOneFile(
  sftp: SFTPWrapper,
  remotePath: string,
  localPath: string,
  fileSize: number,
  onBytes: (n: number) => void,
  signal?: AbortSignal
): Promise<void> {
  assertNotAborted(signal)
  return new Promise((resolve, reject) => {
    const read = sftp.createReadStream(remotePath)
    const write = createWriteStream(localPath)
    let transferred = 0
    let settled = false

    const fail = (err: Error): void => {
      if (settled) return
      settled = true
      try {
        read.destroy()
      } catch {
        // ignore
      }
      write.destroy()
      reject(err)
    }

    const onAbort = (): void => {
      fail(new TransferAbortedError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    read.on('data', (chunk: Buffer) => {
      transferred += chunk.length
      onBytes(Math.min(transferred, fileSize || transferred))
    })
    read.on('error', fail)
    write.on('error', fail)
    write.on('close', () => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      if (fileSize > 0) onBytes(fileSize)
      resolve()
    })
    read.pipe(write)
  })
}

/**
 * Upload a local file or directory into `remoteDir` (basename preserved).
 * Uses the session SFTP channel (not SCP).
 */
export async function uploadPath(
  sftp: SFTPWrapper,
  localPath: string,
  remoteDir: string,
  onProgress?: TransferProgressFn,
  signal?: AbortSignal
): Promise<{ remotePath: string }> {
  assertNotAborted(signal)
  const name = basename(localPath)
  const remoteRoot = joinRemote(remoteDir, name)
  const entries = await walkLocal(localPath)
  const files = entries.filter((e) => !e.isDirectory)
  const bytesTotal = files.reduce((sum, e) => sum + e.size, 0)
  let bytesTransferred = 0
  let filesDone = 0
  const filesTotal = Math.max(1, files.length)

  const emit = (currentLocal: string, currentRemote: string): void => {
    onProgress?.({
      bytesTransferred,
      bytesTotal,
      filesDone,
      filesTotal,
      currentLocal,
      currentRemote
    })
  }

  emit(localPath, remoteRoot)
  await ensureRemoteDir(sftp, remoteDir)

  for (const entry of entries) {
    assertNotAborted(signal)
    const rel = entry.relativePath.replace(/\\/g, '/')
    const remotePath = rel ? joinRemote(remoteRoot, rel) : remoteRoot
    if (entry.isDirectory) {
      await ensureRemoteDir(sftp, remotePath)
      emit(entry.localPath, remotePath)
      continue
    }
    const parent = dirname(remotePath).replace(/\\/g, '/')
    await ensureRemoteDir(sftp, parent === '.' ? remoteDir : parent)
    const base = bytesTransferred
    await uploadOneFile(
      sftp,
      entry.localPath,
      remotePath,
      entry.size,
      (n) => {
        bytesTransferred = base + n
        emit(entry.localPath, remotePath)
      },
      signal
    )
    bytesTransferred = base + entry.size
    filesDone += 1
    emit(entry.localPath, remotePath)
  }

  return { remotePath: remoteRoot }
}

/**
 * Download a remote file or directory to `localPath` (exact destination path).
 * For a file, `localPath` is the destination file. For a directory, it is the
 * destination folder that will hold the remote tree.
 */
export async function downloadPath(
  sftp: SFTPWrapper,
  remotePath: string,
  localPath: string,
  onProgress?: TransferProgressFn,
  signal?: AbortSignal
): Promise<{ localPath: string }> {
  assertNotAborted(signal)
  const entries = await walkRemote(sftp, remotePath)
  const files = entries.filter((e) => !e.isDirectory)
  const bytesTotal = files.reduce((sum, e) => sum + e.size, 0)
  let bytesTransferred = 0
  let filesDone = 0
  const filesTotal = Math.max(1, files.length)

  const emit = (currentLocal: string, currentRemote: string): void => {
    onProgress?.({
      bytesTransferred,
      bytesTotal,
      filesDone,
      filesTotal,
      currentLocal,
      currentRemote
    })
  }

  emit(localPath, remotePath)

  for (const entry of entries) {
    assertNotAborted(signal)
    const rel = entry.relativePath.replace(/\\/g, '/')
    const dest = rel ? join(localPath, rel) : localPath
    if (entry.isDirectory) {
      await mkdir(dest, { recursive: true })
      emit(dest, entry.remotePath)
      continue
    }
    await mkdir(dirname(dest), { recursive: true })
    const base = bytesTransferred
    await downloadOneFile(
      sftp,
      entry.remotePath,
      dest,
      entry.size,
      (n) => {
        bytesTransferred = base + n
        emit(dest, entry.remotePath)
      },
      signal
    )
    bytesTransferred = base + entry.size
    filesDone += 1
    emit(dest, entry.remotePath)
  }

  return { localPath }
}
