import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  unlink
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Transform } from 'node:stream'
import { spawn } from 'node:child_process'
import * as zlib from 'node:zlib'
import type { SFTPWrapper } from 'ssh2'
import {
  getCompressionCodec,
  stripCompressionExtension,
  type CompressionCodec
} from '../../shared/compress'
import { MAX_EDIT_BYTES } from '../../shared/file-limits'
import { downloadPath } from './sftp'
import type { TailHandle } from './tail'

/** Soft cap for decompressed log/tail views (matches LogView budget). */
export const MAX_DECOMPRESS_VIEW_BYTES = 2_000_000

const sessionTempRoots = new Map<string, string>()

async function sessionTempRoot(sessionId: string): Promise<string> {
  const existing = sessionTempRoots.get(sessionId)
  if (existing) return existing
  const root = await mkdtemp(join(tmpdir(), `termzor-view-${sessionId.slice(0, 8)}-`))
  sessionTempRoots.set(sessionId, root)
  return root
}

/** Remove all view temps for a session (call on disconnect). */
export async function cleanupSessionViewTemps(sessionId: string): Promise<void> {
  const root = sessionTempRoots.get(sessionId)
  if (!root) return
  sessionTempRoots.delete(sessionId)
  try {
    await rm(root, { recursive: true, force: true })
  } catch {
    // best-effort
  }
}

function looksBinary(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 8_192))
  if (sample.includes(0)) return true
  let weird = 0
  for (let i = 0; i < sample.length; i++) {
    const c = sample[i]
    if (c < 7 || (c > 13 && c < 32)) weird += 1
  }
  return sample.length > 0 && weird / sample.length > 0.3
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${(n / (1024 * 1024)).toFixed(1)} MiB`
}

function nodeDecompressTransform(codec: CompressionCodec): Transform | null {
  switch (codec) {
    case 'gz':
      return zlib.createGunzip()
    case 'br':
      return zlib.createBrotliDecompress()
    case 'zst': {
      const createZstd = (
        zlib as typeof zlib & {
          createZstdDecompress?: () => Transform
        }
      ).createZstdDecompress
      return typeof createZstd === 'function' ? createZstd() : null
    }
    default:
      return null
  }
}

function externalDecompressCmd(
  codec: CompressionCodec
): { cmd: string; args: string[] } | null {
  switch (codec) {
    case 'bz2':
      return { cmd: 'bzip2', args: ['-dc'] }
    case 'xz':
      return { cmd: 'xz', args: ['-dc'] }
    case 'zst':
      return { cmd: 'zstd', args: ['-dc'] }
    case 'gz':
      return { cmd: 'gzip', args: ['-dc'] }
    default:
      return null
  }
}

async function decompressFile(
  inputPath: string,
  outputPath: string,
  codec: CompressionCodec,
  maxBytes: number
): Promise<void> {
  const transform = nodeDecompressTransform(codec)
  if (transform) {
    let written = 0
    const input = createReadStream(inputPath)
    const output = createWriteStream(outputPath)
    transform.on('data', (chunk: Buffer) => {
      written += chunk.length
      if (written > maxBytes) {
        input.destroy()
        transform.destroy()
        output.destroy()
      }
    })
    try {
      await pipeline(input, transform, output)
    } catch (err) {
      try {
        await unlink(outputPath)
      } catch {
        // ignore
      }
      if (written > maxBytes) {
        throw new Error(
          `Decompressed content exceeds view limit (${formatBytes(maxBytes)})`
        )
      }
      throw new Error(
        `Failed to decompress ${codec}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
    if (written > maxBytes) {
      try {
        await unlink(outputPath)
      } catch {
        // ignore
      }
      throw new Error(
        `Decompressed content exceeds view limit (${formatBytes(maxBytes)})`
      )
    }
    return
  }

  const ext = externalDecompressCmd(codec)
  if (!ext) {
    throw new Error(`Unsupported compression type: ${codec}`)
  }

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ext.cmd, ext.args, {
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let written = 0
    let stderr = ''
    let settled = false
    const input = createReadStream(inputPath)
    const output = createWriteStream(outputPath)

    const fail = (message: string): void => {
      if (settled) return
      settled = true
      input.destroy()
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
      output.destroy()
      void unlink(outputPath).catch(() => undefined)
      reject(new Error(message))
    }

    child.on('error', (err) => {
      fail(
        `Cannot run ${ext.cmd} to decompress .${codec} (${err.message}). Install it or use .gz.`
      )
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.stdout?.on('data', (chunk: Buffer) => {
      written += chunk.length
      if (written > maxBytes) {
        fail(
          `Decompressed content exceeds view limit (${formatBytes(maxBytes)})`
        )
      }
    })
    output.on('error', (err) => fail(err.message))
    child.on('close', (code) => {
      if (settled) return
      settled = true
      if (code !== 0) {
        void unlink(outputPath).catch(() => undefined)
        reject(
          new Error(
            stderr.trim() ||
              `${ext.cmd} exited with code ${code ?? '—'} while decompressing`
          )
        )
        return
      }
      resolve()
    })
    input.on('error', (err) => fail(err.message))
    input.pipe(child.stdin!)
    child.stdout!.pipe(output)
  })
}

export interface DecompressedViewFile {
  /** Absolute local path of the decompressed temp file. */
  localPath: string
  /** Directory holding this view’s temps (delete recursively when done). */
  viewDir: string
  codec: CompressionCodec
  /** Remote path with compression suffix stripped (for language / log heuristics). */
  innerPath: string
  size: number
}

/**
 * Download a compressed remote file and decompress into a session temp file.
 * Caller owns cleanup via `rm(viewDir)` / `cleanupSessionViewTemps`.
 */
export async function materializeDecompressedView(
  sftp: SFTPWrapper,
  sessionId: string,
  remotePath: string,
  maxBytes: number
): Promise<DecompressedViewFile> {
  const codec = getCompressionCodec(remotePath)
  if (!codec) {
    throw new Error('Not a supported compressed file')
  }

  const root = await sessionTempRoot(sessionId)
  const viewDir = join(root, randomUUID())
  await mkdir(viewDir, { recursive: true })

  const innerName =
    basename(stripCompressionExtension(remotePath)) || 'file'
  const compressedPath = join(viewDir, `source.${codec}`)
  const localPath = join(viewDir, innerName)

  try {
    await downloadPath(sftp, remotePath, compressedPath)
    await decompressFile(compressedPath, localPath, codec, maxBytes)
    await unlink(compressedPath).catch(() => undefined)
    const st = await stat(localPath)
    return {
      localPath,
      viewDir,
      codec,
      innerPath: stripCompressionExtension(remotePath),
      size: st.size
    }
  } catch (err) {
    await rm(viewDir, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }
}

/**
 * Open a compressed remote file as UTF-8 text for the editor.
 * Decompressed temp stays under the session view root until disconnect.
 */
export async function openCompressedRemoteTextFile(
  sftp: SFTPWrapper,
  sessionId: string,
  remotePath: string,
  maxBytes = MAX_EDIT_BYTES
): Promise<{
  path: string
  content: string
  size: number
  mtimeMs: number
  decompressed: true
  compression: CompressionCodec
  languagePath: string
}> {
  const view = await materializeDecompressedView(
    sftp,
    sessionId,
    remotePath,
    maxBytes
  )
  try {
    const buf = await readFile(view.localPath)
    if (looksBinary(buf)) {
      throw new Error(
        'Decompressed file looks binary and cannot be edited as text'
      )
    }
    return {
      path: remotePath,
      content: buf.toString('utf8'),
      size: buf.length,
      mtimeMs: Date.now(),
      decompressed: true,
      compression: view.codec,
      languagePath: view.innerPath
    }
  } catch (err) {
    await rm(view.viewDir, { recursive: true, force: true }).catch(
      () => undefined
    )
    throw err
  }
}

/**
 * Serve a decompressed remote file through the tail event channel (static dump).
 * Temp exists until stop() or natural end.
 */
export function startCompressedViewTail(
  sftp: SFTPWrapper,
  sessionId: string,
  remotePath: string,
  handlers: {
    onData: (data: string) => void
    onEnded: (info: {
      code: number | null
      signal: string | null
      error?: string
    }) => void
  }
): TailHandle {
  const tailId = randomUUID()
  let stopped = false
  let viewDir: string | null = null

  const cleanup = async (): Promise<void> => {
    if (viewDir) {
      await rm(viewDir, { recursive: true, force: true }).catch(() => undefined)
      viewDir = null
    }
  }

  void (async () => {
    try {
      const view = await materializeDecompressedView(
        sftp,
        sessionId,
        remotePath,
        MAX_DECOMPRESS_VIEW_BYTES
      )
      viewDir = view.viewDir
      if (stopped) {
        await cleanup()
        return
      }

      const buf = await readFile(view.localPath)
      if (stopped) {
        await cleanup()
        return
      }
      if (looksBinary(buf)) {
        await cleanup()
        handlers.onEnded({
          code: null,
          signal: null,
          error:
            'Decompressed file looks binary and cannot be shown as a log view'
        })
        return
      }

      const text = buf.toString('utf8')
      // Chunk large dumps so the renderer can paint progressively.
      const chunkSize = 64_000
      for (let i = 0; i < text.length; i += chunkSize) {
        if (stopped) break
        handlers.onData(text.slice(i, i + chunkSize))
      }
      await cleanup()
      if (!stopped) {
        handlers.onEnded({ code: 0, signal: null })
      }
    } catch (err) {
      await cleanup()
      if (!stopped) {
        handlers.onEnded({
          code: null,
          signal: null,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }
  })()

  return {
    tailId,
    path: remotePath,
    stop: () => {
      stopped = true
      void cleanup()
    }
  }
}
