import { useEffect, useState } from 'react'
import type { TransferProgressEvent } from '../../../shared/types'

function formatBytes(n: number): string {
  if (!n || n < 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
  if (n < 1024 * 1024 * 1024) {
    return `${(n / (1024 * 1024)).toFixed(1)} MiB`
  }
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

function percent(transferred: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(100, Math.round((transferred / total) * 100))
}

interface TransferProgressProps {
  /** Only show transfers for this session (active host). */
  sessionId: string | null
}

export default function TransferProgress({
  sessionId
}: TransferProgressProps): JSX.Element | null {
  const [items, setItems] = useState<TransferProgressEvent[]>([])

  useEffect(() => {
    return window.termzor.onTransferProgress((event) => {
      setItems((prev) => {
        const idx = prev.findIndex((t) => t.transferId === event.transferId)
        if (idx < 0) return [...prev, event]
        const next = [...prev]
        next[idx] = event
        return next
      })
    })
  }, [])

  // Drop finished rows after a short linger so the user can see done/error.
  useEffect(() => {
    const terminal = items.filter(
      (t) =>
        t.status === 'done' || t.status === 'error' || t.status === 'canceled'
    )
    if (terminal.length === 0) return
    const timers = terminal.map((t) =>
      window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.transferId !== t.transferId))
      }, t.status === 'error' ? 8_000 : 2_500)
    )
    return () => {
      for (const id of timers) window.clearTimeout(id)
    }
  }, [items])

  const visible = sessionId
    ? items.filter((t) => t.sessionId === sessionId)
    : items
  if (visible.length === 0) return null

  return (
    <div className="transfer-panel" aria-live="polite">
      <div className="transfer-panel-header">Transfers</div>
      <ul className="transfer-list">
        {visible.map((t) => {
          const pct = percent(t.bytesTransferred, t.bytesTotal)
          const dirLabel = t.direction === 'upload' ? 'Upload' : 'Download'
          const detail =
            t.status === 'error'
              ? t.error || 'Failed'
              : t.status === 'canceled'
                ? 'Canceled'
                : t.status === 'done'
                  ? 'Done'
                  : t.bytesTotal > 0
                    ? `${formatBytes(t.bytesTransferred)} / ${formatBytes(t.bytesTotal)}`
                    : formatBytes(t.bytesTransferred)
          const multi =
            t.filesTotal > 1
              ? ` · ${t.filesDone}/${t.filesTotal} files`
              : ''
          return (
            <li
              key={t.transferId}
              className={`transfer-item status-${t.status}`}
            >
              <div className="transfer-item-top">
                <span className="transfer-label" title={t.remotePath}>
                  <span className="transfer-dir">{dirLabel}</span> {t.label}
                </span>
                {t.status === 'running' && (
                  <button
                    type="button"
                    className="secondary transfer-cancel"
                    onClick={() => {
                      void window.termzor.cancelTransfer(t.transferId)
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
              <div className="transfer-bar" aria-hidden={t.status !== 'running'}>
                <div
                  className="transfer-bar-fill"
                  style={{
                    width:
                      t.status === 'done'
                        ? '100%'
                        : t.status === 'running'
                          ? `${pct}%`
                          : t.bytesTotal > 0
                            ? `${pct}%`
                            : '0%'
                  }}
                />
              </div>
              <div className="transfer-meta">
                {detail}
                {t.status === 'running' ? multi : ''}
                {t.status === 'running' && t.bytesTotal > 0 ? ` · ${pct}%` : ''}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
