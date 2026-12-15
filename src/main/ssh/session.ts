import { readFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import {
  Client,
  type ClientChannel,
  type ConnectConfig,
  type SFTPWrapper
} from 'ssh2'
import type { RemoteDirEntry } from '../../shared/types'
import {
  parseConnectTarget,
  resolveSshConfig,
  type ResolvedSshConfig
} from './config'
import {
  ensureSshAuthSock,
  type AgentResolveResult
} from './agent-env'
import {
  needsOpenSshTunnel,
  openProxySock,
  openSshAliasTunnel
} from './proxy-sock'
import type { OpenRemoteFileResult } from '../../shared/types'
import { isCompressedPath } from '../../shared/compress'
import {
  downloadPath,
  listDir,
  openRemoteTextFile,
  readFileUtf8,
  realpath,
  renameRemote as sftpRename,
  TransferAbortedError,
  uploadPath,
  type TransferProgressFn,
  writeRemoteTextFile
} from './sftp'
import {
  cleanupSessionViewTemps,
  openCompressedRemoteTextFile,
  startCompressedViewTail
} from './decompress-view'
import { startRemoteTail, type TailHandle } from './tail'
import { appLog } from '../app-log'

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
  private transferAbort = new Map<string, AbortController>()
  private agentInfo: AgentResolveResult | null = null
  /** Interactive shell PTY for Root mode escalate (micro-terminal). */
  private shellStream: ClientChannel | null = null
  private shellStarting: Promise<void> | null = null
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

    this.agentInfo = await ensureSshAuthSock(this.cfg.identityAgent)
    const agentPath = this.agentInfo.socketPath
    const agentOk = Boolean(
      agentPath && !this.agentInfo.disabled && !this.agentInfo.source.includes('missing')
    )
    appLog.info(
      'ssh',
      `${this.sessionId.slice(0, 8)} agent source=${this.agentInfo.source} sock=${agentOk ? 'yes' : 'no'} identityAgent=${this.cfg.identityAgent ? 'set' : 'default'} identitiesOnly=${this.cfg.identitiesOnly ? 'yes' : 'no'} proxyJump=${this.cfg.proxyJump ? 'yes' : 'no'} proxyCommand=${this.cfg.proxyCommand ? 'yes' : 'no'}`
    )
    if (!agentOk && !this.agentInfo.disabled) {
      appLog.warn(
        'ssh',
        `${this.sessionId.slice(0, 8)} SSH_AUTH_SOCK unavailable — ProxyJump/agent auth may hang until timeout (CLI ssh inherits this from Terminal/launchd)`
      )
    }

    const jumpNote = this.cfg.proxyJump
      ? ` (via ProxyJump ${this.cfg.proxyJump})`
      : this.cfg.proxyCommand
        ? ' (via ProxyCommand)'
        : ''
    this.events.onProgress(
      'connecting',
      `Connecting to ${this.cfg.user}@${this.cfg.hostname}:${this.cfg.port}${jumpNote}…`
    )

    try {
      await this.connectClient()
    } catch (err) {
      throw this.enrichConnectError(err)
    }
    this.events.onProgress('connecting', 'Opening SFTP…')
    this.sftp = await this.openSftp()
    this.remoteHome = await this.resolveRemoteHome()
    this.ready = true
    this.events.onProgress('ready', `Connected · home ${this.remoteHome}`)
  }

  private enrichConnectError(err: unknown): Error {
    const base = err instanceof Error ? err : new Error(String(err))
    const msg = base.message || String(err)
    const agentOk = Boolean(
      this.agentInfo?.socketPath &&
        !this.agentInfo.disabled &&
        !this.agentInfo.source.includes('missing')
    )
    const hints: string[] = []

    if (/timed out|timeout|handshake/i.test(msg)) {
      hints.push(
        'handshake timed out — often missing SSH_AUTH_SOCK in GUI apps, or jump/host auth stuck'
      )
      if (!agentOk) {
        hints.push(
          'no usable SSH agent socket (Electron did not inherit Terminal’s agent). Open Termzor from a terminal or ensure ssh-agent is available via launchd'
        )
      }
      if (this.cfg?.proxyJump || this.cfg?.proxyCommand) {
        hints.push(
          'ProxyJump hop uses system OpenSSH; confirm `ssh -W` / CLI `ssh` to this Host still works'
        )
      }
    }

    if (/tunnel exited|ProxyCommand exited|OpenSSH tunnel/i.test(msg)) {
      hints.push(
        'OpenSSH jump/tunnel process exited early — check agent keys for the jump host and known_hosts'
      )
    }

    if (hints.length === 0) return base
    return new Error(`${msg} (${hints.join('; ')})`)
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

      const agentSock =
        this.agentInfo && !this.agentInfo.disabled
          ? this.agentInfo.socketPath
          : undefined

      const base: ConnectConfig = {
        username: this.cfg.user,
        readyTimeout: 60_000,
        tryKeyboard: true,
        agent: agentSock,
        ...this.loadPrivateKeys(Boolean(agentSock))
      }

      const onTunnelStderr = (line: string): void => {
        const trimmed = line.trim()
        if (!trimmed) return
        appLog.warn(
          'ssh',
          `${this.sessionId.slice(0, 8)} openssh-tunnel: ${trimmed.slice(0, 240)}`
        )
        this.events.onProgress(
          'connecting',
          trimmed.length > 160 ? `${trimmed.slice(0, 160)}…` : trimmed
        )
      }

      try {
        if (needsOpenSshTunnel(this.cfg)) {
          // Prefer alias -W so OpenSSH applies ProxyJump/IdentityAgent like CLI.
          // Fall back to expanded ProxyCommand if -W cannot be used.
          const useAliasTunnel = Boolean(this.cfg.proxyJump) || !this.cfg.proxyCommand
          appLog.info(
            'ssh',
            `${this.sessionId.slice(0, 8)} transport=${useAliasTunnel ? 'ssh -W alias' : 'proxycommand'} agentSock=${agentSock ? 'yes' : 'no'}`
          )
          const sock = useAliasTunnel
            ? openSshAliasTunnel(this.cfg, {
                agentSock,
                onStderr: onTunnelStderr
              })
            : openProxySock(this.cfg, {
                agentSock,
                onStderr: onTunnelStderr
              })
          sock.on('error', (err: Error) => done(err))
          this.client.connect({ ...base, sock })
        } else {
          appLog.info(
            'ssh',
            `${this.sessionId.slice(0, 8)} transport=direct agentSock=${agentSock ? 'yes' : 'no'}`
          )
          this.client.connect({
            ...base,
            host: this.cfg.hostname,
            port: this.cfg.port
          })
        }
      } catch (err) {
        done(err instanceof Error ? err : new Error(String(err)))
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

  /**
   * Load IdentityFile private keys for ssh2.
   * When an agent socket is available, skip file keys — GUI/Electron often
   * points at encrypted or PKCS#11 stubs that diverge from CLI agent auth.
   */
  private loadPrivateKeys(
    hasAgent: boolean
  ): Pick<ConnectConfig, 'privateKey'> {
    if (hasAgent) {
      return {}
    }
    for (const file of this.cfg.identityFiles) {
      if (!existsSync(file)) continue
      if (file.endsWith('.pub')) continue
      try {
        const privateKey = readFileSync(file)
        // Skip tiny / empty / clearly non-PEM stubs.
        if (privateKey.length < 32) continue
        const head = privateKey.subarray(0, 40).toString('utf8')
        if (
          !head.includes('PRIVATE KEY') &&
          !head.includes('OPENSSH PRIVATE')
        ) {
          continue
        }
        return { privateKey }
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
    if (this.pendingAuth) {
      if (data === '\r' || data === '\n' || data === '\r\n') {
        const line = this.authBuffer
        this.authBuffer = ''
        this.events.onTerminalData('\r\n')
        this.respondAuth(line)
        return
      }
      if (data === '\u007f' || data === '\b') {
        this.authBuffer = this.authBuffer.slice(0, -1)
        this.events.onTerminalData('\b \b')
        return
      }
      if (data.charCodeAt(0) < 32) return

      this.authBuffer += data
      const echo = this.pendingAuth.prompts[this.pendingAuth.index]?.echo
      this.events.onTerminalData(echo ? data : '*')
      return
    }

    if (this.shellStream) {
      this.shellStream.write(data)
    }
  }

  resizeTerminal(cols: number, rows: number): void {
    if (this.shellStream) {
      try {
        this.shellStream.setWindow(rows, cols, 0, 0)
      } catch {
        // ignore resize failures on closed streams
      }
    }
  }

  /**
   * Open (or reuse) an interactive shell PTY for Root mode.
   * Password / OTP prompts for the escalate command appear in the micro-terminal.
   */
  async ensureShell(): Promise<void> {
    this.assertReady()
    if (this.shellStream) return
    if (this.shellStarting) {
      await this.shellStarting
      return
    }

    this.shellStarting = new Promise<void>((resolve, reject) => {
      this.client.shell(
        {
          term: 'xterm-256color',
          cols: 80,
          rows: 24
        },
        (err, stream) => {
          this.shellStarting = null
          if (err) {
            reject(err)
            return
          }
          this.shellStream = stream
          stream.setEncoding('utf8')
          stream.on('data', (data: string) => {
            this.events.onTerminalData(data)
          })
          stream.stderr?.on('data', (data: Buffer | string) => {
            this.events.onTerminalData(
              typeof data === 'string' ? data : data.toString('utf8')
            )
          })
          stream.on('close', () => {
            this.shellStream = null
            this.events.onTerminalData('\r\n[shell closed]\r\n')
          })
          resolve()
        }
      )
    })

    await this.shellStarting
  }

  /**
   * Ensure shell PTY, then send the configured escalate command (e.g. `sudo su`).
   * Does not embed passwords — user answers prompts in the micro-terminal.
   */
  async startRootEscalate(command: string): Promise<void> {
    const cmd = command.trim()
    if (!cmd) throw new Error('Root escalate command is empty')
    await this.ensureShell()
    this.events.onTerminalData(`\r\n[termzor] root mode → ${cmd}\r\n`)
    this.shellStream?.write(`${cmd}\n`)
  }

  stopShell(): void {
    if (!this.shellStream) return
    try {
      this.shellStream.write('exit\n')
    } catch {
      // ignore
    }
    try {
      this.shellStream.close()
    } catch {
      // ignore
    }
    this.shellStream = null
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
    if (isCompressedPath(remotePath)) {
      return openCompressedRemoteTextFile(
        this.sftp!,
        this.sessionId,
        remotePath
      )
    }
    return openRemoteTextFile(this.sftp!, remotePath)
  }

  async saveRemoteFile(
    remotePath: string,
    content: string
  ): Promise<{ bytesWritten: number }> {
    this.assertReady()
    return writeRemoteTextFile(this.sftp!, remotePath, content)
  }

  async renameRemote(
    fromPath: string,
    toPath: string
  ): Promise<{ fromPath: string; toPath: string }> {
    this.assertReady()
    if (fromPath === toPath) return { fromPath, toPath }
    if (!toPath || toPath === '/') {
      throw new Error('Invalid rename destination')
    }
    await sftpRename(this.sftp!, fromPath, toPath)
    return { fromPath, toPath }
  }

  /**
   * Upload a local file/directory into remoteDir via SFTP (not SCP).
   * Progress callbacks are throttled by the caller; cancel via transferId.
   */
  async upload(
    transferId: string,
    localPath: string,
    remoteDir: string,
    onProgress: TransferProgressFn
  ): Promise<{ remotePath: string }> {
    this.assertReady()
    const ac = new AbortController()
    this.transferAbort.set(transferId, ac)
    try {
      return await uploadPath(
        this.sftp!,
        localPath,
        remoteDir,
        onProgress,
        ac.signal
      )
    } catch (err) {
      if (err instanceof TransferAbortedError || ac.signal.aborted) {
        throw new TransferAbortedError()
      }
      throw err
    } finally {
      this.transferAbort.delete(transferId)
    }
  }

  async download(
    transferId: string,
    remotePath: string,
    localPath: string,
    onProgress: TransferProgressFn
  ): Promise<{ localPath: string }> {
    this.assertReady()
    const ac = new AbortController()
    this.transferAbort.set(transferId, ac)
    try {
      return await downloadPath(
        this.sftp!,
        remotePath,
        localPath,
        onProgress,
        ac.signal
      )
    } catch (err) {
      if (err instanceof TransferAbortedError || ac.signal.aborted) {
        throw new TransferAbortedError()
      }
      throw err
    } finally {
      this.transferAbort.delete(transferId)
    }
  }

  cancelTransfer(transferId: string): boolean {
    const ac = this.transferAbort.get(transferId)
    if (!ac) return false
    ac.abort()
    return true
  }

  startTail(
    remotePath: string,
    onChunk: (tailId: string, data: string) => void,
    onEnded: (
      tailId: string,
      info: { code: number | null; signal: string | null; error?: string }
    ) => void,
    options?: { elevated?: boolean }
  ): string {
    this.assertReady()
    const handlers = {
      onData: (data: string) => onChunk(handle.tailId, data),
      onEnded: (info: {
        code: number | null
        signal: string | null
        error?: string
      }) => {
        this.tails.delete(handle.tailId)
        onEnded(handle.tailId, info)
      }
    }
    // Compressed rotated logs: decompress to a session temp, dump once (no -F).
    const handle: TailHandle = isCompressedPath(remotePath)
      ? startCompressedViewTail(this.sftp!, this.sessionId, remotePath, handlers)
      : startRemoteTail(this.client, remotePath, handlers, {
          elevated: options?.elevated === true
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
    for (const ac of this.transferAbort.values()) {
      ac.abort()
    }
    this.transferAbort.clear()
    this.stopShell()
    this.sftp = null
    this.client.end()
    this.ready = false
    await cleanupSessionViewTemps(this.sessionId)
    this.events.onProgress('disconnected', 'Disconnected')
  }

  private assertReady(): void {
    if (!this.ready || !this.sftp) throw new Error('SSH session is not ready')
  }
}
