import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { Duplex } from 'node:stream'
import type { ResolvedSshConfig } from './config'
import { expandProxyCommand } from './config'

/**
 * Duplex wrapping a child process stdin/stdout for use as ssh2 `sock`.
 * Used when OpenSSH config supplies ProxyCommand (including ProxyJump expansion).
 */
class ProcessSock extends Duplex {
  private child: ChildProcessWithoutNullStreams
  private readingPaused = false

  constructor(child: ChildProcessWithoutNullStreams) {
    super()
    this.child = child

    child.stdout.on('data', (chunk: Buffer) => {
      if (!this.push(chunk) && !this.readingPaused) {
        this.readingPaused = true
        child.stdout.pause()
      }
    })
    child.stdout.on('end', () => this.push(null))
    child.on('error', (err) => this.destroy(err))
    child.on('close', (code, signal) => {
      if (code && code !== 0) {
        this.destroy(
          new Error(
            `ProxyCommand exited with code ${code}${signal ? ` signal ${signal}` : ''}`
          )
        )
      } else {
        this.push(null)
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      // Surface proxy noise for debugging without killing the stream.
      if (chunk.trim()) {
        this.emit('proxy-stderr', chunk)
      }
    })
  }

  override _read(): void {
    if (this.readingPaused) {
      this.readingPaused = false
      this.child.stdout.resume()
    }
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void
  ): void {
    if (this.child.stdin.destroyed) {
      callback(new Error('ProxyCommand stdin closed'))
      return
    }
    this.child.stdin.write(chunk, callback)
  }

  override _final(callback: (error?: Error | null) => void): void {
    this.child.stdin.end()
    callback()
  }

  override _destroy(
    error: Error | null,
    callback: (error?: Error | null) => void
  ): void {
    if (!this.child.killed) {
      this.child.kill('SIGTERM')
    }
    callback(error)
  }
}

/**
 * Spawn OpenSSH ProxyCommand (already expanded by `ssh -G` for ProxyJump).
 * Returns a Duplex suitable for ssh2 Client `sock`.
 */
export function openProxySock(
  cfg: ResolvedSshConfig,
  onStderr?: (line: string) => void
): Duplex {
  if (!cfg.proxyCommand) {
    throw new Error('openProxySock called without proxyCommand')
  }

  const command = expandProxyCommand(cfg.proxyCommand, cfg)
  const child = spawn(command, {
    shell: true,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe']
  }) as ChildProcessWithoutNullStreams

  const sock = new ProcessSock(child)
  if (onStderr) {
    sock.on('proxy-stderr', onStderr)
  }
  return sock
}
