import type { SFTPWrapper, Stats } from 'ssh2'
import {
  BINARY_SCAN_BYTES,
  MAX_EDIT_BYTES
} from '../../shared/file-limits'
import type { OpenRemoteFileResult, RemoteDirEntry } from '../../shared/types'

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
