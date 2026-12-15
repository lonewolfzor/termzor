import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { Duplex } from 'node:stream'
import type { ResolvedSshConfig } from './config'
import { expandProxyCommand } from './config'
import { sshChildEnv } from './agent-env'

/**
 * Duplex wrapping a child process stdin/stdout for use as ssh2 `sock`.
 * Used when OpenSSH carries the TCP path (ProxyJump / ProxyCommand / ssh -W).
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
            `OpenSSH tunnel exited with code ${code}${signal ? ` signal ${signal}` : ''}`
          )
        )
      } else {
        this.push(null)
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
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
      callback(new Error('OpenSSH tunnel stdin closed'))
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

export interface OpenTunnelOptions {
  /** SSH_AUTH_SOCK for the OpenSSH child (Electron often lacks it). */
  agentSock?: string
  onStderr?: (line: string) => void
}

/**
 * Preferred transport for jump / ProxyCommand hosts: let system OpenSSH open
 * a stdio tunnel with the Host alias so ProxyJump, IdentityAgent, and agent
 * sockets match CLI `ssh`.
 *
 *   ssh -W hostname:port hostAlias
 */
export function openSshAliasTunnel(
  cfg: ResolvedSshConfig,
  options: OpenTunnelOptions = {}
): Duplex {
  const target = `${cfg.hostname}:${cfg.port}`
  const child = spawn(
    'ssh',
    [
      // Stdio is the raw TCP stream to hostname:port through OpenSSH’s jump path.
      '-W',
      target,
      // Non-interactive: avoid hanging on password/host-key prompts without a TTY.
      '-o',
      'BatchMode=yes',
      cfg.hostAlias
    ],
    {
      shell: false,
      env: sshChildEnv(options.agentSock),
      stdio: ['pipe', 'pipe', 'pipe']
    }
  ) as ChildProcessWithoutNullStreams

  const sock = new ProcessSock(child)
  if (options.onStderr) {
    sock.on('proxy-stderr', options.onStderr)
  }
  return sock
}

/**
 * Spawn OpenSSH ProxyCommand from `ssh -G` (fallback when -W path is unsuitable).
 */
export function openProxySock(
  cfg: ResolvedSshConfig,
  options: OpenTunnelOptions | ((line: string) => void) = {}
): Duplex {
  if (!cfg.proxyCommand) {
    throw new Error('openProxySock called without proxyCommand')
  }

  const opts: OpenTunnelOptions =
    typeof options === 'function' ? { onStderr: options } : options

  const command = expandProxyCommand(cfg.proxyCommand, cfg)
  const child = spawn(command, {
    shell: true,
    env: sshChildEnv(opts.agentSock),
    stdio: ['pipe', 'pipe', 'pipe']
  }) as ChildProcessWithoutNullStreams

  const sock = new ProcessSock(child)
  if (opts.onStderr) {
    sock.on('proxy-stderr', opts.onStderr)
  }
  return sock
}

/** True when OpenSSH should own the TCP path (jump / custom proxy). */
export function needsOpenSshTunnel(cfg: ResolvedSshConfig): boolean {
  return Boolean(cfg.proxyJump || cfg.proxyCommand)
}
