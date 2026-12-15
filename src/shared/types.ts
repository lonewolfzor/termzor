export type ConnectStatus =
  | 'idle'
  | 'connecting'
  | 'auth'
  | 'ready'
  | 'error'
  | 'disconnected'

export interface RemoteDirEntry {
  name: string
  path: string
  type: 'd' | '-' | 'l' | unknown
  size: number
  modifyTime: number
  accessTime: number
  isDirectory: boolean
  isFile: boolean
  isSymlink: boolean
}

export interface SessionInfo {
  sessionId: string
  target: string
  hostAlias: string
  remoteHome: string
  username: string
  hostname: string
  port: number
}

export interface TailChunk {
  sessionId: string
  tailId: string
  path: string
  data: string
}

export interface TailEnded {
  sessionId: string
  tailId: string
  path: string
  code: number | null
  signal: string | null
  error?: string
}

export interface AuthPromptEvent {
  sessionId: string
  prompt: string
  echo: boolean
}

export interface ConnectProgressEvent {
  sessionId: string
  status: ConnectStatus
  message?: string
}

export interface OpenRemoteFileResult {
  path: string
  content: string
  size: number
  mtimeMs: number
}

export interface TermzorApi {
  parseTarget: (raw: string) => Promise<{ hostAlias: string }>
  connect: (rawTarget: string) => Promise<SessionInfo>
  disconnect: (sessionId: string) => Promise<void>
  listDir: (sessionId: string, remotePath: string) => Promise<RemoteDirEntry[]>
  openFilePreview: (
    sessionId: string,
    remotePath: string,
    maxBytes?: number
  ) => Promise<string>
  openRemoteFile: (
    sessionId: string,
    remotePath: string
  ) => Promise<OpenRemoteFileResult>
  saveRemoteFile: (
    sessionId: string,
    remotePath: string,
    content: string
  ) => Promise<{ bytesWritten: number }>
  saveLocalFile: (
    defaultName: string,
    content: string
  ) => Promise<{ canceled: boolean; filePath?: string }>
  startTail: (
    sessionId: string,
    remotePath: string,
    options?: { elevated?: boolean }
  ) => Promise<{ tailId: string }>
  stopTail: (sessionId: string, tailId: string) => Promise<void>
  startRootEscalate: (
    sessionId: string,
    command: string
  ) => Promise<{ ok: true }>
  stopRootShell: (sessionId: string) => Promise<void>
  respondAuth: (sessionId: string, response: string) => Promise<void>
  writeTerminal: (sessionId: string, data: string) => Promise<void>
  resizeTerminal: (
    sessionId: string,
    cols: number,
    rows: number
  ) => Promise<void>
  getAppLogText: (maxLines?: number) => Promise<string>
  getAppLogPath: () => Promise<{ path: string; dir: string }>
  exportAppLog: () => Promise<{ canceled: boolean; filePath?: string }>
  openAppLogFolder: () => Promise<{ ok: boolean; path: string }>
  onConnectProgress: (cb: (event: ConnectProgressEvent) => void) => () => void
  onAuthPrompt: (cb: (event: AuthPromptEvent) => void) => () => void
  onTerminalData: (
    cb: (event: { sessionId: string; data: string }) => void
  ) => () => void
  onTailChunk: (cb: (event: TailChunk) => void) => () => void
  onTailEnded: (cb: (event: TailEnded) => void) => () => void
}
