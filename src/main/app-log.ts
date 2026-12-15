import {
  appendFileSync,
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { app, dialog, shell, type BrowserWindow } from 'electron'

export type AppLogLevel = 'info' | 'warn' | 'error'

export type AppLogScope =
  | 'app'
  | 'connect'
  | 'ssh'
  | 'sftp'
  | 'tree'
  | 'tail'
  | 'edit'
  | 'save'
  | 'ui'
  | 'root'
  | 'update'

export interface AppLogEntry {
  ts: string
  level: AppLogLevel
  scope: AppLogScope
  message: string
}

const RING_MAX = 2_500
const FILE_NAME = 'termzor-app.log'

const ring: AppLogEntry[] = []
let logDir = ''
let logFilePath = ''
let ready = false

/**
 * Strip credentials / key material from strings that may end up in diagnostics.
 * Prefer summarizing ProxyCommand as yes/no at call sites; this is a backstop.
 */
export function redactSecrets(text: string): string {
  let s = text
  s = s.replace(
    /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
    '[PRIVATE KEY REDACTED]'
  )
  s = s.replace(
    /sshpass\s+(-p|--password)\s+\S+/gi,
    'sshpass $1 ***'
  )
  s = s.replace(
    /(password|passwd|passphrase|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi,
    '$1=***'
  )
  s = s.replace(
    /(\b(?:PWD|PASS|PASSWORD|PASSPHRASE|TOKEN|SECRET|API_KEY)=)([^\s"']+)/gi,
    '$1***'
  )
  // Quoted password-ish flags: -o PreferredAuthentications is fine; -pw '…' style
  s = s.replace(/(-pw|-password|--password)\s+(['"])(.*?)\2/gi, '$1 $2***$2')
  return s
}

function formatLine(entry: AppLogEntry): string {
  return `${entry.ts} [${entry.level.toUpperCase()}] [${entry.scope}] ${entry.message}`
}

function ensureReady(): void {
  if (ready) return
  try {
    logDir = join(app.getPath('userData'), 'logs')
    mkdirSync(logDir, { recursive: true })
    logFilePath = join(logDir, FILE_NAME)
    if (!existsSync(logFilePath)) {
      writeFileSync(logFilePath, '', 'utf8')
    }
    ready = true
  } catch {
    // Fall back to ring-only if the filesystem is unavailable.
    logDir = ''
    logFilePath = ''
    ready = true
  }
}

function push(level: AppLogLevel, scope: AppLogScope, message: string): void {
  ensureReady()
  const entry: AppLogEntry = {
    ts: new Date().toISOString(),
    level,
    scope,
    message: redactSecrets(message).replace(/\s+/g, ' ').trim()
  }
  ring.push(entry)
  if (ring.length > RING_MAX) {
    ring.splice(0, ring.length - RING_MAX)
  }
  if (logFilePath) {
    try {
      appendFileSync(logFilePath, `${formatLine(entry)}\n`, 'utf8')
    } catch {
      // ignore disk errors; ring still holds the line
    }
  }
}

export const appLog = {
  info(scope: AppLogScope, message: string): void {
    push('info', scope, message)
  },
  warn(scope: AppLogScope, message: string): void {
    push('warn', scope, message)
  },
  error(scope: AppLogScope, message: string): void {
    push('error', scope, message)
  },
  exception(scope: AppLogScope, message: string, err: unknown): void {
    const detail = err instanceof Error ? err.message : String(err)
    push('error', scope, `${message}: ${detail}`)
  },
  getPath(): string {
    ensureReady()
    return logFilePath
  },
  getDir(): string {
    ensureReady()
    return logDir
  },
  /** Recent ring lines (newest last), plus optional on-disk tail merge. */
  getText(maxLines = 1_000): string {
    ensureReady()
    const fromRing = ring.slice(Math.max(0, ring.length - maxLines)).map(formatLine)
    if (fromRing.length >= maxLines || !logFilePath || !existsSync(logFilePath)) {
      return fromRing.join('\n')
    }
    try {
      const disk = readFileSync(logFilePath, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
      const merged = disk.slice(Math.max(0, disk.length - maxLines))
      return merged.join('\n')
    } catch {
      return fromRing.join('\n')
    }
  }
}

export async function exportAppLog(
  win: BrowserWindow | null
): Promise<{ canceled: boolean; filePath?: string }> {
  ensureReady()
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const options: Electron.SaveDialogOptions = {
    title: 'Export Termzor app logs',
    defaultPath: `termzor-app-${stamp}.log`,
    filters: [
      { name: 'Log', extensions: ['log', 'txt'] },
      { name: 'All files', extensions: ['*'] }
    ]
  }
  const result = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) {
    return { canceled: true }
  }
  const body = appLog.getText(RING_MAX)
  writeFileSync(result.filePath, `${body}\n`, 'utf8')
  appLog.info('app', `exported diagnostics to ${result.filePath}`)
  return { canceled: false, filePath: result.filePath }
}

export async function openAppLogFolder(): Promise<{ ok: boolean; path: string }> {
  ensureReady()
  if (!logDir) return { ok: false, path: '' }
  const err = await shell.openPath(logDir)
  if (err) {
    appLog.warn('app', `open log folder failed: ${err}`)
    return { ok: false, path: logDir }
  }
  return { ok: true, path: logDir }
}

export function logAppStartup(): void {
  ensureReady()
  appLog.info(
    'app',
    `Termzor starting · electron=${process.versions.electron} node=${process.versions.node} platform=${process.platform}/${process.arch} packaged=${app.isPackaged} log=${logFilePath || 'ring-only'}`
  )
}
