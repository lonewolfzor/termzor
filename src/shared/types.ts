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
  /** True when remote was compressed and `content` is decompressed text. */
  decompressed?: boolean
  /** Codec used for decompression (gz, bz2, xz, zst, br). */
  compression?: string
  /** Path for syntax detection (compression suffix stripped). */
  languagePath?: string
}

export type TransferDirection = 'upload' | 'download'
export type TransferStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'error'
  | 'canceled'

export interface TransferProgressEvent {
  transferId: string
  sessionId: string
  direction: TransferDirection
  /** Local file or directory path. */
  localPath: string
  /** Remote file or directory path. */
  remotePath: string
  /** Basename shown in the progress UI. */
  label: string
  bytesTransferred: number
  /** 0 when total is unknown (rare). */
  bytesTotal: number
  /** Files completed within a multi-file (directory) transfer. */
  filesDone: number
  /** Total files in this transfer (1 for a single file). */
  filesTotal: number
  status: TransferStatus
  error?: string
}

export interface StartUploadResult {
  transferId: string
  canceled?: boolean
}

export interface StartDownloadResult {
  transferId: string
  canceled?: boolean
  localPath?: string
}

export interface RenameRemoteResult {
  fromPath: string
  toPath: string
}

export type UpdateCheckResult =
  | {
      status: 'current'
      currentVersion: string
      latestVersion: string
    }
  | {
      status: 'available'
      currentVersion: string
      latestVersion: string
      dmgUrl: string
      releaseUrl: string
    }
  | {
      status: 'unavailable'
      currentVersion: string
      reason: string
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
  /** Resolve a dropped File to an absolute local path (Electron webUtils). */
  getPathForFile: (file: File) => string
  /** Upload local path(s) into a remote directory via SFTP. */
  startUpload: (
    sessionId: string,
    localPaths: string[],
    remoteDir: string
  ) => Promise<StartUploadResult[]>
  /**
   * Download a remote file/dir. Files use a save dialog; directories pick a
   * destination folder. Returns canceled when the user dismisses the dialog.
   */
  startDownload: (
    sessionId: string,
    remotePath: string,
    isDirectory: boolean
  ) => Promise<StartDownloadResult>
  cancelTransfer: (transferId: string) => Promise<{ ok: boolean }>
  renameRemote: (
    sessionId: string,
    fromPath: string,
    toPath: string
  ) => Promise<RenameRemoteResult>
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
  checkForUpdates: () => Promise<UpdateCheckResult>
  openUpdate: (url: string) => Promise<{ ok: boolean }>
  onConnectProgress: (cb: (event: ConnectProgressEvent) => void) => () => void
  onAuthPrompt: (cb: (event: AuthPromptEvent) => void) => () => void
  onTerminalData: (
    cb: (event: { sessionId: string; data: string }) => void
  ) => () => void
  onTailChunk: (cb: (event: TailChunk) => void) => () => void
  onTailEnded: (cb: (event: TailEnded) => void) => () => void
  onTransferProgress: (cb: (event: TransferProgressEvent) => void) => () => void
}
