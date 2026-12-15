import type { ConnectStatus } from '../../../shared/types'

export interface HostSessionTab {
  id: string
  label: string
  target: string
  status: ConnectStatus
  statusMessage: string
}

interface HostTabStripProps {
  hosts: HostSessionTab[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
}

function statusClass(status: ConnectStatus): string {
  if (status === 'ready') return 'ready'
  if (status === 'error') return 'error'
  if (status === 'connecting' || status === 'auth') return 'busy'
  return 'idle'
}

export default function HostTabStrip({
  hosts,
  activeId,
  onSelect,
  onClose
}: HostTabStripProps): JSX.Element | null {
  if (hosts.length === 0) return null

  return (
    <div className="host-tab-strip" role="tablist" aria-label="SSH sessions">
      {hosts.map((host) => (
        <div
          key={host.id}
          className={`host-tab${host.id === activeId ? ' active' : ''}`}
          role="tab"
          aria-selected={host.id === activeId}
          title={`${host.target}\n${host.statusMessage}`}
          onClick={() => onSelect(host.id)}
        >
          <span
            className={`host-tab-dot ${statusClass(host.status)}`}
            aria-hidden
          />
          <span className="host-tab-label">{host.label}</span>
          <span className="host-tab-status">{host.status}</span>
          <button
            type="button"
            className="host-tab-close"
            aria-label={`Close ${host.label}`}
            onClick={(e) => {
              e.stopPropagation()
              onClose(host.id)
            }}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
