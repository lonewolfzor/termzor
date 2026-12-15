import { useEffect, useRef, useState } from 'react'

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      return ok
    } catch {
      return false
    }
  }
}

export default function DiagnosticsMenu(): JSX.Element {
  const [open, setOpen] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const [logPath, setLogPath] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    void window.termzor.getAppLogPath().then((info) => {
      setLogPath(info.path || info.dir || '')
    })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDoc = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const flashMsg = (message: string): void => {
    setFlash(message)
    window.setTimeout(() => setFlash(null), 1600)
  }

  const copyLogs = async (): Promise<void> => {
    const text = await window.termzor.getAppLogText(1500)
    if (!text.trim()) {
      flashMsg('No log lines yet')
      return
    }
    const ok = await writeClipboard(text)
    flashMsg(ok ? 'Copied app logs' : 'Copy failed')
  }

  const exportLogs = async (): Promise<void> => {
    const result = await window.termzor.exportAppLog()
    if (result.canceled) flashMsg('Export canceled')
    else flashMsg('Exported app logs')
  }

  const openFolder = async (): Promise<void> => {
    const result = await window.termzor.openAppLogFolder()
    flashMsg(result.ok ? 'Opened log folder' : 'Could not open folder')
  }

  return (
    <div className="diag-menu" ref={rootRef}>
      <button
        type="button"
        className={`secondary diag-trigger${open ? ' open' : ''}`}
        aria-expanded={open}
        title="App / session diagnostics"
        onClick={() => setOpen((v) => !v)}
      >
        Logs
      </button>
      {open && (
        <div className="diag-panel" role="menu">
          <div className="diag-title">Diagnostics</div>
          <p className="diag-help">
            Session connect, SSH/jump, SFTP, tree, tail, and save errors. Secrets
            are redacted. Share these when reporting a failure.
          </p>
          {logPath && (
            <div className="diag-path" title={logPath}>
              {logPath}
            </div>
          )}
          <button type="button" role="menuitem" onClick={() => void copyLogs()}>
            Copy recent logs
          </button>
          <button type="button" role="menuitem" onClick={() => void exportLogs()}>
            Export logs…
          </button>
          <button type="button" role="menuitem" onClick={() => void openFolder()}>
            Open log folder
          </button>
          {flash && <div className="diag-flash">{flash}</div>}
        </div>
      )}
    </div>
  )
}
