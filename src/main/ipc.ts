import { writeFile } from 'node:fs/promises'
import { ipcMain, BrowserWindow, dialog } from 'electron'
import type {
  ConnectProgressEvent,
  SessionInfo,
  TailChunk,
  TailEnded
} from '../shared/types'
import { parseConnectTarget } from './ssh/config'
import { SshSession } from './ssh/session'

const sessions = new Map<string, SshSession>()

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}

export function registerIpc(): void {
  ipcMain.handle('termzor:parseTarget', (_e, raw: string) => {
    return { hostAlias: parseConnectTarget(raw) }
  })

  ipcMain.handle('termzor:connect', async (_e, rawTarget: string) => {
    const session = new SshSession(rawTarget, {
      onProgress: (status, message) => {
        const event: ConnectProgressEvent = {
          sessionId: session.sessionId,
          status: status as ConnectProgressEvent['status'],
          message
        }
        broadcast('termzor:connectProgress', event)
      },
      onAuthPrompt: (prompt, echo) => {
        broadcast('termzor:authPrompt', {
          sessionId: session.sessionId,
          prompt,
          echo
        })
      },
      onTerminalData: (data) => {
        broadcast('termzor:terminalData', {
          sessionId: session.sessionId,
          data
        })
      }
    })

    sessions.set(session.sessionId, session)

    try {
      await session.connect()
    } catch (err) {
      sessions.delete(session.sessionId)
      const message = err instanceof Error ? err.message : String(err)
      broadcast('termzor:connectProgress', {
        sessionId: session.sessionId,
        status: 'error',
        message
      } satisfies ConnectProgressEvent)
      throw err
    }

    const info: SessionInfo = {
      sessionId: session.sessionId,
      target: rawTarget,
      hostAlias: session.hostAlias,
      remoteHome: session.remoteHome,
      username: session.username,
      hostname: session.hostname,
      port: session.port
    }
    return info
  })

  ipcMain.handle('termzor:disconnect', async (_e, sessionId: string) => {
    const session = sessions.get(sessionId)
    if (!session) return
    await session.disconnect()
    sessions.delete(sessionId)
  })

  ipcMain.handle(
    'termzor:listDir',
    async (_e, sessionId: string, remotePath: string) => {
      const session = mustSession(sessionId)
      return session.listDir(remotePath)
    }
  )

  ipcMain.handle(
    'termzor:openFilePreview',
    async (_e, sessionId: string, remotePath: string, maxBytes?: number) => {
      const session = mustSession(sessionId)
      return session.openFilePreview(remotePath, maxBytes)
    }
  )

  ipcMain.handle(
    'termzor:openRemoteFile',
    async (_e, sessionId: string, remotePath: string) => {
      return mustSession(sessionId).openRemoteFile(remotePath)
    }
  )

  ipcMain.handle(
    'termzor:saveRemoteFile',
    async (_e, sessionId: string, remotePath: string, content: string) => {
      return mustSession(sessionId).saveRemoteFile(remotePath, content)
    }
  )

  ipcMain.handle(
    'termzor:saveLocalFile',
    async (event, defaultName: string, content: string) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options: Electron.SaveDialogOptions = {
        title: 'Save log snippet',
        defaultPath: defaultName || 'termzor-snippet.log',
        filters: [
          { name: 'Log / text', extensions: ['log', 'txt'] },
          { name: 'All files', extensions: ['*'] }
        ]
      }
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) {
        return { canceled: true as const }
      }
      await writeFile(result.filePath, content, 'utf8')
      return { canceled: false as const, filePath: result.filePath }
    }
  )

  ipcMain.handle(
    'termzor:startTail',
    async (_e, sessionId: string, remotePath: string) => {
      const session = mustSession(sessionId)
      const tailId = session.startTail(
        remotePath,
        (id, data) => {
          const chunk: TailChunk = {
            sessionId,
            tailId: id,
            path: remotePath,
            data
          }
          broadcast('termzor:tailChunk', chunk)
        },
        (id, info) => {
          const ended: TailEnded = {
            sessionId,
            tailId: id,
            path: remotePath,
            code: info.code,
            signal: info.signal,
            error: info.error
          }
          broadcast('termzor:tailEnded', ended)
        }
      )
      return { tailId }
    }
  )

  ipcMain.handle(
    'termzor:stopTail',
    async (_e, sessionId: string, tailId: string) => {
      const session = sessions.get(sessionId)
      session?.stopTail(tailId)
    }
  )

  ipcMain.handle(
    'termzor:respondAuth',
    async (_e, sessionId: string, response: string) => {
      mustSession(sessionId).respondAuth(response)
    }
  )

  ipcMain.handle(
    'termzor:writeTerminal',
    async (_e, sessionId: string, data: string) => {
      mustSession(sessionId).writeTerminal(data)
    }
  )

  ipcMain.handle(
    'termzor:resizeTerminal',
    async (_e, sessionId: string, cols: number, rows: number) => {
      mustSession(sessionId).resizeTerminal(cols, rows)
    }
  )
}

function mustSession(sessionId: string): SshSession {
  const session = sessions.get(sessionId)
  if (!session) throw new Error(`Unknown session: ${sessionId}`)
  return session
}

export async function disconnectAll(): Promise<void> {
  const all = [...sessions.values()]
  sessions.clear()
  await Promise.all(all.map((s) => s.disconnect().catch(() => undefined)))
}
