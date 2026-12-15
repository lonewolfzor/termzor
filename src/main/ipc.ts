import { writeFile } from 'node:fs/promises'
import { ipcMain, BrowserWindow, dialog } from 'electron'
import type {
  ConnectProgressEvent,
  SessionInfo,
  TailChunk,
  TailEnded
} from '../shared/types'
import {
  appLog,
  exportAppLog,
  logAppStartup,
  openAppLogFolder,
  redactSecrets
} from './app-log'
import { parseConnectTarget } from './ssh/config'
import { SshSession } from './ssh/session'

const sessions = new Map<string, SshSession>()

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}

function shortId(sessionId: string): string {
  return sessionId.slice(0, 8)
}

export function registerIpc(): void {
  logAppStartup()

  ipcMain.handle('termzor:parseTarget', (_e, raw: string) => {
    return { hostAlias: parseConnectTarget(raw) }
  })

  ipcMain.handle('termzor:connect', async (_e, rawTarget: string) => {
    const alias = parseConnectTarget(rawTarget)
    appLog.info('connect', `connect requested host=${alias}`)

    const session = new SshSession(rawTarget, {
      onProgress: (status, message) => {
        const safe = message ? redactSecrets(message) : undefined
        if (status === 'error') {
          appLog.error('connect', `${shortId(session.sessionId)} ${status}${safe ? `: ${safe}` : ''}`)
        } else if (status === 'auth') {
          appLog.info('ssh', `${shortId(session.sessionId)} auth prompt pending`)
        } else {
          appLog.info(
            'connect',
            `${shortId(session.sessionId)} ${status}${safe ? `: ${safe}` : ''}`
          )
        }
        const event: ConnectProgressEvent = {
          sessionId: session.sessionId,
          status: status as ConnectProgressEvent['status'],
          message: safe
        }
        broadcast('termzor:connectProgress', event)
      },
      onAuthPrompt: (prompt, echo) => {
        appLog.info(
          'ssh',
          `${shortId(session.sessionId)} auth prompt echo=${echo} text=${redactSecrets(prompt).slice(0, 80)}`
        )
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
    appLog.info('connect', `session ${shortId(session.sessionId)} created`)

    try {
      await session.connect()
      appLog.info(
        'connect',
        `session ${shortId(session.sessionId)} ready user=${session.username} host=${session.hostname}:${session.port} home=${session.remoteHome} proxyJump=${session.hasProxyJump ? 'yes' : 'no'} proxyCommand=${session.hasProxyCommand ? 'yes' : 'no'}`
      )
    } catch (err) {
      sessions.delete(session.sessionId)
      const message = err instanceof Error ? err.message : String(err)
      appLog.exception('connect', `session ${shortId(session.sessionId)} failed`, err)
      broadcast('termzor:connectProgress', {
        sessionId: session.sessionId,
        status: 'error',
        message: redactSecrets(message)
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
    appLog.info('connect', `disconnect ${shortId(sessionId)}`)
    await session.disconnect()
    sessions.delete(sessionId)
  })

  ipcMain.handle(
    'termzor:listDir',
    async (_e, sessionId: string, remotePath: string) => {
      try {
        const list = await mustSession(sessionId).listDir(remotePath)
        appLog.info(
          'tree',
          `${shortId(sessionId)} listDir ${remotePath} → ${list.length} entries`
        )
        return list
      } catch (err) {
        appLog.exception('tree', `${shortId(sessionId)} listDir ${remotePath}`, err)
        throw err
      }
    }
  )

  ipcMain.handle(
    'termzor:openFilePreview',
    async (_e, sessionId: string, remotePath: string, maxBytes?: number) => {
      try {
        return await mustSession(sessionId).openFilePreview(remotePath, maxBytes)
      } catch (err) {
        appLog.exception('edit', `${shortId(sessionId)} preview ${remotePath}`, err)
        throw err
      }
    }
  )

  ipcMain.handle(
    'termzor:openRemoteFile',
    async (_e, sessionId: string, remotePath: string) => {
      try {
        const result = await mustSession(sessionId).openRemoteFile(remotePath)
        appLog.info(
          'edit',
          `${shortId(sessionId)} open ${remotePath} size=${result.size}`
        )
        return result
      } catch (err) {
        appLog.exception('edit', `${shortId(sessionId)} open ${remotePath}`, err)
        throw err
      }
    }
  )

  ipcMain.handle(
    'termzor:saveRemoteFile',
    async (_e, sessionId: string, remotePath: string, content: string) => {
      try {
        const result = await mustSession(sessionId).saveRemoteFile(
          remotePath,
          content
        )
        appLog.info(
          'save',
          `${shortId(sessionId)} save remote ${remotePath} bytes=${result.bytesWritten}`
        )
        return result
      } catch (err) {
        appLog.exception(
          'save',
          `${shortId(sessionId)} save remote ${remotePath}`,
          err
        )
        throw err
      }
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
      try {
        const result = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) {
          appLog.info('save', 'local save canceled')
          return { canceled: true as const }
        }
        await writeFile(result.filePath, content, 'utf8')
        appLog.info(
          'save',
          `local save ${result.filePath} bytes=${Buffer.byteLength(content, 'utf8')}`
        )
        return { canceled: false as const, filePath: result.filePath }
      } catch (err) {
        appLog.exception('save', 'local save failed', err)
        throw err
      }
    }
  )

  ipcMain.handle(
    'termzor:startTail',
    async (
      _e,
      sessionId: string,
      remotePath: string,
      options?: { elevated?: boolean }
    ) => {
      try {
        const session = mustSession(sessionId)
        const elevated = options?.elevated === true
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
            if (info.error) {
              appLog.error(
                'tail',
                `${shortId(sessionId)} ended ${remotePath} error=${redactSecrets(info.error)}`
              )
            } else {
              appLog.info(
                'tail',
                `${shortId(sessionId)} ended ${remotePath} code=${info.code ?? '—'} signal=${info.signal ?? '—'}`
              )
            }
            const ended: TailEnded = {
              sessionId,
              tailId: id,
              path: remotePath,
              code: info.code,
              signal: info.signal,
              error: info.error ? redactSecrets(info.error) : undefined
            }
            broadcast('termzor:tailEnded', ended)
          },
          { elevated }
        )
        appLog.info(
          'tail',
          `${shortId(sessionId)} start ${remotePath} elevated=${elevated ? 'yes' : 'no'} tailId=${tailId.slice(0, 8)}`
        )
        return { tailId }
      } catch (err) {
        appLog.exception('tail', `${shortId(sessionId)} start ${remotePath}`, err)
        throw err
      }
    }
  )

  ipcMain.handle(
    'termzor:startRootEscalate',
    async (_e, sessionId: string, command: string) => {
      try {
        const safeCmd = String(command ?? '').trim().slice(0, 200)
        appLog.info(
          'root',
          `${shortId(sessionId)} escalate shell command=${safeCmd || '(empty)'}`
        )
        await mustSession(sessionId).startRootEscalate(safeCmd)
        return { ok: true as const }
      } catch (err) {
        appLog.exception('root', `${shortId(sessionId)} escalate failed`, err)
        throw err
      }
    }
  )

  ipcMain.handle('termzor:stopRootShell', async (_e, sessionId: string) => {
    const session = sessions.get(sessionId)
    if (!session) return
    appLog.info('root', `${shortId(sessionId)} stop shell`)
    session.stopShell()
  })

  ipcMain.handle(
    'termzor:stopTail',
    async (_e, sessionId: string, tailId: string) => {
      const session = sessions.get(sessionId)
      session?.stopTail(tailId)
      appLog.info(
        'tail',
        `${shortId(sessionId)} stop tailId=${tailId.slice(0, 8)}`
      )
    }
  )

  ipcMain.handle(
    'termzor:respondAuth',
    async (_e, sessionId: string, response: string) => {
      // Never log the response body (passphrases / passwords).
      appLog.info(
        'ssh',
        `${shortId(sessionId)} auth response submitted bytes=${Buffer.byteLength(response, 'utf8')}`
      )
      mustSession(sessionId).respondAuth(response)
    }
  )

  ipcMain.handle(
    'termzor:writeTerminal',
    async (_e, sessionId: string, data: string) => {
      appLog.info(
        'ssh',
        `${shortId(sessionId)} terminal write bytes=${Buffer.byteLength(data, 'utf8')}`
      )
      mustSession(sessionId).writeTerminal(data)
    }
  )

  ipcMain.handle(
    'termzor:resizeTerminal',
    async (_e, sessionId: string, cols: number, rows: number) => {
      mustSession(sessionId).resizeTerminal(cols, rows)
    }
  )

  ipcMain.handle('termzor:getAppLogText', (_e, maxLines?: number) => {
    return appLog.getText(maxLines ?? 1_000)
  })

  ipcMain.handle('termzor:getAppLogPath', () => {
    return { path: appLog.getPath(), dir: appLog.getDir() }
  })

  ipcMain.handle('termzor:exportAppLog', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return exportAppLog(win)
  })

  ipcMain.handle('termzor:openAppLogFolder', async () => {
    return openAppLogFolder()
  })
}

function mustSession(sessionId: string): SshSession {
  const session = sessions.get(sessionId)
  if (!session) throw new Error(`Unknown session: ${sessionId}`)
  return session
}

export async function disconnectAll(): Promise<void> {
  const all = [...sessions.values()]
  sessions.clear()
  appLog.info('app', `disconnectAll n=${all.length}`)
  await Promise.all(all.map((s) => s.disconnect().catch(() => undefined)))
}
