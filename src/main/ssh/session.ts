import { readFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Client, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import type { RemoteDirEntry } from '../../shared/types'
import {
  parseConnectTarget,
  resolveSshConfig,
  type ResolvedSshConfig
} from './config'
import { openProxySock } from './proxy-sock'
import type { OpenRemoteFileResult } from '../../shared/types'
import {
  listDir,
  openRemoteTextFile,
  readFileUtf8,
  realpath,
  writeRemoteTextFile
} from './sftp'
import { startRemoteTail, type TailHandle } from './tail'

export type SessionEvents = {
  onProgress: (status: string, message?: string) => void
  onAuthPrompt: (prompt: string, echo: boolean) => void
  onTerminalData: (data: string) => void
}

interface PendingAuth {
  finish: (responses: string[]) => void
  prompts: Array<{ prompt: string; echo: boolean }>
  index: number
  responses: string[]
}

export class SshSession {
  readonly sessionId = randomUUID()
  readonly hostAlias: string
  readonly targetRaw: string
  private client = new Client()
  private sftp: SFTPWrapper | null = null
  private cfg!: ResolvedSshConfig
  private events: SessionEvents
  private ready = false
  private pendingAuth: PendingAuth | null = null
  private authBuffer = ''
  private tails = new Map<string, TailHandle>()
  remoteHome = ''
  username = ''
  hostname = ''
  port = 22

  constructor(targetRaw: string, events: SessionEvents) {
    this.targetRaw = targetRaw
    this.hostAlias = parseConnectTarget(targetRaw)
    this.events = events
  }

  get hasProxyJump(): boolean {
    return Boolean(this.cfg?.proxyJump)
  }

  get hasProxyCommand(): boolean {
    return Boolean(this.cfg?.proxyCommand)
  }

  async connect(): Promise<void> {
    this.events.onProgress(
      'connecting',
      `Resolving ${this.hostAlias} via OpenSSH…`
    )
    this.cfg = await resolveSshConfig(this.hostAlias)
    this.username = this.cfg.user
    this.hostname = this.cfg.hostname
    this.port = this.cfg.port

    // Log jump/proxy presence only — never the ProxyCommand string (may hold secrets).
    const jumpNote = this.cfg.proxyJump
      ? ` (via ProxyJump ${this.cfg.proxyJump})`
      : this.cfg.proxyCommand
        ? ' (via ProxyCommand)'
        : ''
    this.events.onProgress(
      'connecting',
      `Connecting to ${this.cfg.user}@${this.cfg.hostname}:${this.cfg.port}${jumpNote}…`
    )

    await this.connectClient()
    this.events.onProgress('connecting', 'Opening SFTP…')
    this.sftp = await this.openSftp()
    this.remoteHome = await this.resolveRemoteHome()
    this.ready = true
    this.events.onProgress('ready', `Connected · home ${this.remoteHome}`)
  }

  private connectClient(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false
      const done = (err?: Error): void => {
        if (settled) return
        settled = true
        if (err) reject(err)
        else resolve()
      }

      this.client
        .on('ready', () => done())
        .on('error', (err) => done(err))
        .on('close', () => {
          if (!settled) done(new Error('SSH connection closed before ready'))
          if (this.ready) {
            this.ready = false
            this.events.onProgress('disconnected', 'SSH connection closed')
          }
        })
        .on(
          'keyboard-interactive',
          (_name, _instructions, _lang, prompts, finish) => {
            this.events.onProgress('auth', 'Authentication required')
            this.pendingAuth = {
              finish,
              prompts: prompts.map((p) => ({
                prompt: p.prompt,
                echo: Boolean(p.echo)
              })),
              index: 0,
              responses: []
            }
            this.emitNextAuthPrompt()
          }
        )

      const base: ConnectConfig = {
        username: this.cfg.user,
        readyTimeout: 60_000,
        tryKeyboard: true,
        agent: process.env.SSH_AUTH_SOCK,
        ...this.loadPrivateKeys()
      }

      if (this.cfg.proxyCommand) {
        try {
          const sock = openProxySock(this.cfg, (line) => {
            // Proxy stderr can include sensitive material; keep UI brief.
            const trimmed = line.trim()
            if (!trimmed) return
            this.events.onProgress(
              'connecting',
              trimmed.length > 160 ? `${trimmed.slice(0, 160)}…` : trimmed
            )
          })
          this.client.connect({ ...base, sock })
        } catch (err) {
          done(err instanceof Error ? err : new Error(String(err)))
        }
      } else {
        this.client.connect({
          ...base,
          host: this.cfg.hostname,
          port: this.cfg.port
        })
      }
    })
  }

  private openSftp(): Promise<SFTPWrapper> {
    return new Promise((resolve, reject) => {
      this.client.sftp((err, sftp) => {
        if (err) reject(err)
        else resolve(sftp)
      })
    })
  }

  private loadPrivateKeys(): Pick<ConnectConfig, 'privateKey'> {
    for (const file of this.cfg.identityFiles) {
      if (!existsSync(file)) continue
      if (file.endsWith('.pub')) continue
      try {
        return { privateKey: readFileSync(file) }
      } catch {
        // try next
      }
    }
    return {}
  }

  private emitNextAuthPrompt(): void {
    if (!this.pendingAuth) return
    const { prompts, index } = this.pendingAuth
    if (index >= prompts.length) {
      const { finish, responses } = this.pendingAuth
      this.pendingAuth = null
      finish(responses)
      return
    }
    const p = prompts[index]
    this.authBuffer = ''
    this.events.onAuthPrompt(p.prompt, p.echo)
    this.events.onTerminalData(p.prompt)
  }

  respondAuth(response: string): void {
    if (!this.pendingAuth) return
    this.pendingAuth.responses.push(response)
    this.pendingAuth.index += 1
    this.emitNextAuthPrompt()
  }

  writeTerminal(data: string): void {
    if (!this.pendingAuth) return

    if (data === '\r' || data === '\n' || data === '\r\n') {
      const line = this.authBuffer
      this.authBuffer = ''
      const echo = this.pendingAuth.prompts[this.pendingAuth.index]?.echo
      this.events.onTerminalData('\r\n')
      if (!echo) {
        // already masked while typing
      }
      this.respondAuth(line)
      return
    }
    if (data === '\u007f' || data === '\b') {
      this.authBuffer = this.authBuffer.slice(0, -1)
      this.events.onTerminalData('\b \b')
      return
    }
    // Ignore non-printable control sequences except the above
    if (data.charCodeAt(0) < 32) return

    this.authBuffer += data
    const echo = this.pendingAuth.prompts[this.pendingAuth.index]?.echo
    this.events.onTerminalData(echo ? data : '*')
  }

  resizeTerminal(_cols: number, _rows: number): void {
    // Auth micro-terminal only in v1; no interactive shell PTY yet.
  }

  private async resolveRemoteHome(): Promise<string> {
    try {
      const out = await this.execCapture('printf %s "$HOME"')
      if (out.trim().startsWith('/')) return out.trim()
    } catch {
      // fall through
    }
    if (!this.sftp) return '/'
    try {
      return await realpath(this.sftp, '.')
    } catch {
      return '/'
    }
  }

  execCapture(command: string): Promise<string> {
    return new Promise((resolve, reject) => {
      this.client.exec(command, (err, stream) => {
        if (err) {
          reject(err)
          return
        }
        let stdout = ''
        let stderr = ''
        stream.on('data', (d: Buffer) => {
          stdout += d.toString('utf8')
        })
        stream.stderr.on('data', (d: Buffer) => {
          stderr += d.toString('utf8')
        })
        stream.on('close', (code: number) => {
          if (code && code !== 0) {
            reject(
              new Error(stderr.trim() || `exec failed (${code}): ${command}`)
            )
          } else {
            resolve(stdout)
          }
        })
      })
    })
  }

  async listDir(remotePath: string): Promise<RemoteDirEntry[]> {
    this.assertReady()
    return listDir(this.sftp!, remotePath)
  }

  async openFilePreview(
    remotePath: string,
    maxBytes = 256_000
  ): Promise<string> {
    this.assertReady()
    return readFileUtf8(this.sftp!, remotePath, maxBytes)
  }

  async openRemoteFile(remotePath: string): Promise<OpenRemoteFileResult> {
    this.assertReady()
    return openRemoteTextFile(this.sftp!, remotePath)
  }

  async saveRemoteFile(
    remotePath: string,
    content: string
  ): Promise<{ bytesWritten: number }> {
    this.assertReady()
    return writeRemoteTextFile(this.sftp!, remotePath, content)
  }

  startTail(
    remotePath: string,
    onChunk: (tailId: string, data: string) => void,
    onEnded: (
      tailId: string,
      info: { code: number | null; signal: string | null; error?: string }
    ) => void
  ): string {
    this.assertReady()
    const handle = startRemoteTail(this.client, remotePath, {
      onData: (data) => onChunk(handle.tailId, data),
      onEnded: (info) => {
        this.tails.delete(handle.tailId)
        onEnded(handle.tailId, info)
      }
    })
    this.tails.set(handle.tailId, handle)
    return handle.tailId
  }

  stopTail(tailId: string): void {
    const handle = this.tails.get(tailId)
    if (!handle) return
    handle.stop()
    this.tails.delete(tailId)
  }

  async disconnect(): Promise<void> {
    for (const handle of this.tails.values()) {
      handle.stop()
    }
    this.tails.clear()
    this.sftp = null
    this.client.end()
    this.ready = false
    this.events.onProgress('disconnected', 'Disconnected')
  }

  private assertReady(): void {
    if (!this.ready || !this.sftp) throw new Error('SSH session is not ready')
  }
}
