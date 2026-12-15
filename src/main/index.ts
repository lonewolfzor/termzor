import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { disconnectAll, registerIpc } from './ipc'
import { ensureSshAuthSock } from './ssh/agent-env'
import { appLog } from './app-log'

const isDev = !app.isPackaged

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'Termzor',
    backgroundColor: '#0f1419',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('app.termzor.desktop')
  }

  // GUI launches often lack SSH_AUTH_SOCK; pull it from launchd / login shell early.
  void ensureSshAuthSock().then((agent) => {
    appLog.info(
      'ssh',
      `startup agent source=${agent.source} sock=${agent.socketPath && !agent.source.includes('missing') ? 'yes' : 'no'}`
    )
  })

  registerIpc()
  createWindow()

  // Recreate a window only if the process is still alive with zero windows
  // (e.g. Dock click before quit finishes). Closing the last window always quits.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Full quit on close — no macOS dock/tray keep-alive after the window is gone.
app.on('window-all-closed', () => {
  app.quit()
})

app.on('before-quit', () => {
  void disconnectAll()
})
