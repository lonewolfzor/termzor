import { useEffect, useRef, useState } from 'react'
import { saveRootModeUiEnabled } from '../lib/root-settings'

interface SettingsMenuProps {
  rootModeUiEnabled: boolean
  onRootModeUiEnabledChange: (enabled: boolean) => void
}

export default function SettingsMenu({
  rootModeUiEnabled,
  onRootModeUiEnabledChange
}: SettingsMenuProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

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

  const toggleRootUi = (enabled: boolean): void => {
    saveRootModeUiEnabled(enabled)
    onRootModeUiEnabledChange(enabled)
  }

  return (
    <div className="settings-menu" ref={rootRef}>
      <button
        type="button"
        className={`secondary settings-trigger${open ? ' open' : ''}`}
        aria-expanded={open}
        title="Settings"
        onClick={() => setOpen((v) => !v)}
      >
        Settings
      </button>
      {open && (
        <div className="settings-panel" role="dialog" aria-label="Settings">
          <div className="settings-title">Settings</div>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={rootModeUiEnabled}
              onChange={(e) => toggleRootUi(e.target.checked)}
            />
            <span>
              <span className="settings-toggle-label">Show Root mode</span>
              <span className="settings-toggle-hint">
                Off by default. When on, the sidebar shows the red Root control
                and escalate-command settings.
              </span>
            </span>
          </label>
        </div>
      )}
    </div>
  )
}
