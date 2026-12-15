import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AuthPromptEvent,
  ConnectProgressEvent,
  OpenRemoteFileResult,
  SessionInfo,
  TailChunk,
  TailEnded,
  TermzorApi,
  RemoteDirEntry
} from '../shared/types'

function subscribe<T>(
  channel: string,
  cb: (payload: T) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => {
    cb(payload)
  }
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: TermzorApi = {
  parseTarget: (raw) => ipcRenderer.invoke('termzor:parseTarget', raw),
  connect: (rawTarget) =>
    ipcRenderer.invoke('termzor:connect', rawTarget) as Promise<SessionInfo>,
  disconnect: (sessionId) => ipcRenderer.invoke('termzor:disconnect', sessionId),
  listDir: (sessionId, remotePath) =>
    ipcRenderer.invoke(
      'termzor:listDir',
      sessionId,
      remotePath
    ) as Promise<RemoteDirEntry[]>,
  openFilePreview: (sessionId, remotePath, maxBytes) =>
    ipcRenderer.invoke(
      'termzor:openFilePreview',
      sessionId,
      remotePath,
      maxBytes
    ),
  openRemoteFile: (sessionId, remotePath) =>
    ipcRenderer.invoke(
      'termzor:openRemoteFile',
      sessionId,
      remotePath
    ) as Promise<OpenRemoteFileResult>,
  saveRemoteFile: (sessionId, remotePath, content) =>
    ipcRenderer.invoke(
      'termzor:saveRemoteFile',
      sessionId,
      remotePath,
      content
    ),
  saveLocalFile: (defaultName, content) =>
    ipcRenderer.invoke('termzor:saveLocalFile', defaultName, content),
  startTail: (sessionId, remotePath, options) =>
    ipcRenderer.invoke('termzor:startTail', sessionId, remotePath, options),
  stopTail: (sessionId, tailId) =>
    ipcRenderer.invoke('termzor:stopTail', sessionId, tailId),
  startRootEscalate: (sessionId, command) =>
    ipcRenderer.invoke('termzor:startRootEscalate', sessionId, command),
  stopRootShell: (sessionId) =>
    ipcRenderer.invoke('termzor:stopRootShell', sessionId),
  respondAuth: (sessionId, response) =>
    ipcRenderer.invoke('termzor:respondAuth', sessionId, response),
  writeTerminal: (sessionId, data) =>
    ipcRenderer.invoke('termzor:writeTerminal', sessionId, data),
  resizeTerminal: (sessionId, cols, rows) =>
    ipcRenderer.invoke('termzor:resizeTerminal', sessionId, cols, rows),
  getAppLogText: (maxLines) =>
    ipcRenderer.invoke('termzor:getAppLogText', maxLines),
  getAppLogPath: () => ipcRenderer.invoke('termzor:getAppLogPath'),
  exportAppLog: () => ipcRenderer.invoke('termzor:exportAppLog'),
  openAppLogFolder: () => ipcRenderer.invoke('termzor:openAppLogFolder'),
  onConnectProgress: (cb) => subscribe<ConnectProgressEvent>('termzor:connectProgress', cb),
  onAuthPrompt: (cb) => subscribe<AuthPromptEvent>('termzor:authPrompt', cb),
  onTerminalData: (cb) =>
    subscribe<{ sessionId: string; data: string }>('termzor:terminalData', cb),
  onTailChunk: (cb) => subscribe<TailChunk>('termzor:tailChunk', cb),
  onTailEnded: (cb) => subscribe<TailEnded>('termzor:tailEnded', cb)
}

contextBridge.exposeInMainWorld('termzor', api)
