import { useEffect, useRef, useState } from 'react'
import type { UpdateCheckResult } from '../../../shared/types'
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
  const [update, setUpdate] = useState<UpdateCheckResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [openingUpdate, setOpeningUpdate] = useState(false)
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

  useEffect(() => {
    let cancelled = false

    const runCheck = (): void => {
      setChecking(true)
      void window.termzor
        .checkForUpdates()
        .then((result) => {
          if (!cancelled) setUpdate(result)
        })
        .catch(() => {
          // Fail soft: only surface the message once Settings is open.
          if (!cancelled) {
            setUpdate({
              status: 'unavailable',
              currentVersion: '?',
              reason: "Couldn't check for updates"
            })
          }
        })
        .finally(() => {
          if (!cancelled) setChecking(false)
        })
    }

    // Quiet startup check so an Update affordance can appear without opening Settings.
    runCheck()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setChecking(true)
    void window.termzor
      .checkForUpdates()
      .then((result) => {
        if (!cancelled) setUpdate(result)
      })
      .catch(() => {
        if (!cancelled) {
          setUpdate({
            status: 'unavailable',
            currentVersion: '?',
            reason: "Couldn't check for updates"
          })
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  const toggleRootUi = (enabled: boolean): void => {
    saveRootModeUiEnabled(enabled)
    onRootModeUiEnabledChange(enabled)
  }

  const openUpdate = async (): Promise<void> => {
    if (!update || update.status !== 'available' || openingUpdate) return
    setOpeningUpdate(true)
    try {
      await window.termzor.openUpdate(update.dmgUrl)
    } finally {
      setOpeningUpdate(false)
    }
  }

  const versionLabel =
    update?.currentVersion && update.currentVersion !== '?'
      ? update.currentVersion
      : null

  return (
    <div className="settings-menu" ref={rootRef}>
      <button
        type="button"
        className={`secondary settings-trigger${open ? ' open' : ''}${
          update?.status === 'available' ? ' has-update' : ''
        }`}
        aria-expanded={open}
        title={
          update?.status === 'available'
            ? `Update available (v${update.latestVersion})`
            : 'Settings'
        }
        onClick={() => setOpen((v) => !v)}
      >
        Settings
        {update?.status === 'available' ? (
          <span className="settings-update-dot" aria-hidden="true" />
        ) : null}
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

          <div className="settings-section">
            <div className="settings-title">Updates</div>
            <div className="settings-update">
              {versionLabel && (
                <div className="settings-update-meta">
                  Installed v{versionLabel}
                </div>
              )}
              {checking && !update && (
                <div className="settings-update-status">Checking…</div>
              )}
              {update?.status === 'current' && (
                <div className="settings-update-status">
                  Up to date (v{update.latestVersion})
                </div>
              )}
              {update?.status === 'unavailable' && (
                <div className="settings-update-status dim">
                  {update.reason || "Couldn't check"}
                </div>
              )}
              {update?.status === 'available' && (
                <>
                  <div className="settings-update-status">
                    Update available: v{update.latestVersion}
                  </div>
                  <button
                    type="button"
                    className="settings-update-btn"
                    disabled={openingUpdate}
                    onClick={() => void openUpdate()}
                  >
                    {openingUpdate ? 'Opening…' : 'Update'}
                  </button>
                  <div className="settings-update-hint">
                    Downloads the latest macOS DMG from GitHub Releases.
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
