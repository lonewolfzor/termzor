import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type {
  ConnectStatus,
  RemoteDirEntry,
  SessionInfo
} from '../../shared/types'
import { loadRootModeUiEnabled } from './lib/root-settings'
import { loadSidebarWidth } from './lib/sidebar-width'
import DiagnosticsMenu from './components/DiagnosticsMenu'
import FileEditor from './components/FileEditor'
import FileTree from './components/FileTree'
import HostTabStrip from './components/HostTabStrip'
import LogView from './components/LogView'
import MicroTerminal from './components/MicroTerminal'
import SettingsMenu from './components/SettingsMenu'
import SidebarResizeHandle from './components/SidebarResizeHandle'
import TabStrip, { type EditorTab } from './components/TabStrip'
import TransferProgress from './components/TransferProgress'

function basename(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] || path
}

function baseHostLabel(info: SessionInfo | null, target: string): string {
  if (info?.hostAlias) return info.hostAlias
  const trimmed = target.trim().replace(/^ssh\s+/i, '')
  return trimmed.split(/\s+/)[0] || target || 'host'
}

function hostLabels(hosts: HostSession[]): Map<string, string> {
  const counts = new Map<string, number>()
  const seen = new Map<string, number>()
  for (const h of hosts) {
    const base = baseHostLabel(h.info, h.target)
    counts.set(base, (counts.get(base) ?? 0) + 1)
  }
  const labels = new Map<string, string>()
  for (const h of hosts) {
    const base = baseHostLabel(h.info, h.target)
    const total = counts.get(base) ?? 1
    if (total === 1) {
      labels.set(h.id, base)
      continue
    }
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    labels.set(h.id, `${base} #${n}`)
  }
  return labels
}

interface HostSession {
  /** Stable UI id (equals backend sessionId once connected). */
  id: string
  target: string
  info: SessionInfo | null
  status: ConnectStatus
  statusMessage: string
  editorTabs: EditorTab[]
  activeEditorTabId: string | null
  /** Per-host Root mode (elevate shell + sudo live-tail). */
  rootMode: boolean
}

let pendingIdCounter = 0
function nextPendingId(): string {
  pendingIdCounter += 1
  return `pending-${Date.now()}-${pendingIdCounter}`
}

export default function App(): JSX.Element {
  const [target, setTarget] = useState('')
  const [hosts, setHosts] = useState<HostSession[]>([])
  const [activeHostId, setActiveHostId] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [authSessionId, setAuthSessionId] = useState<string | null>(null)
  const [rootModeUiEnabled, setRootModeUiEnabled] = useState(() =>
    loadRootModeUiEnabled()
  )
  const [sidebarWidth, setSidebarWidth] = useState(() => loadSidebarWidth())

  const activeHost = useMemo(
    () => hosts.find((h) => h.id === activeHostId) ?? null,
    [hosts, activeHostId]
  )
  const labelsById = useMemo(() => hostLabels(hosts), [hosts])

  const updateHost = (
    id: string,
    patch: Partial<HostSession> | ((prev: HostSession) => HostSession)
  ): void => {
    setHosts((prev) =>
      prev.map((h) => {
        if (h.id !== id) return h
        return typeof patch === 'function' ? patch(h) : { ...h, ...patch }
      })
    )
  }

  useEffect(() => {
    const offProgress = window.termzor.onConnectProgress((event) => {
      setHosts((prev) => {
        let hostIdx = prev.findIndex((h) => h.id === event.sessionId)
        if (hostIdx < 0) {
          hostIdx = prev.findIndex((h) => h.info?.sessionId === event.sessionId)
        }
        if (hostIdx < 0) {
          // Map early progress onto the newest pending/connecting host.
          for (let i = prev.length - 1; i >= 0; i--) {
            const h = prev[i]
            if (
              h.id.startsWith('pending-') ||
              h.status === 'connecting' ||
              h.status === 'auth'
            ) {
              hostIdx = i
              break
            }
          }
        }
        if (hostIdx < 0) return prev

        const host = prev[hostIdx]
        const next = [...prev]
        const renamedId = host.id.startsWith('pending-')
          ? event.sessionId
          : host.id
        next[hostIdx] = {
          ...host,
          id: renamedId,
          status: event.status,
          statusMessage: event.message ?? host.statusMessage
        }
        return next
      })

      if (event.status === 'auth') {
        setAuthSessionId(event.sessionId)
        setActiveHostId(event.sessionId)
      }
      if (event.status === 'ready' || event.status === 'error') {
        setAuthSessionId((prev) => (prev === event.sessionId ? null : prev))
      }
    })

    const offAuth = window.termzor.onAuthPrompt((event) => {
      setAuthSessionId(event.sessionId)
      setActiveHostId(event.sessionId)
    })

    return () => {
      offProgress()
      offAuth()
    }
  }, [])

  // Keep activeHostId valid after pending→sessionId rename.
  useEffect(() => {
    if (!activeHostId) return
    if (hosts.some((h) => h.id === activeHostId)) return
    const fallback = hosts[hosts.length - 1]
    setActiveHostId(fallback?.id ?? null)
  }, [hosts, activeHostId])

  const connectNew = async (rawTarget: string): Promise<void> => {
    const trimmed = rawTarget.trim()
    if (!trimmed || connecting) return

    const pendingId = nextPendingId()
    const draft: HostSession = {
      id: pendingId,
      target: trimmed,
      info: null,
      status: 'connecting',
      statusMessage: 'Connecting…',
      editorTabs: [],
      activeEditorTabId: null,
      rootMode: false
    }
    setHosts((prev) => [...prev, draft])
    setActiveHostId(pendingId)
    setConnecting(true)

    try {
      const info = await window.termzor.connect(trimmed)
      setHosts((prev) => {
        const withoutPending = prev.filter((h) => h.id !== pendingId)
        // Progress handler may already have inserted/renamed; replace carefully.
        const existingIdx = withoutPending.findIndex(
          (h) => h.id === info.sessionId
        )
        const ready: HostSession = {
          id: info.sessionId,
          target: trimmed,
          info,
          status: 'ready',
          statusMessage: `${info.username}@${info.hostname}:${info.port} · ${info.remoteHome}`,
          editorTabs: [],
          activeEditorTabId: null,
          rootMode: false
        }
        if (existingIdx >= 0) {
          const next = [...withoutPending]
          next[existingIdx] = {
            ...next[existingIdx],
            ...ready,
            editorTabs: next[existingIdx].editorTabs,
            activeEditorTabId: next[existingIdx].activeEditorTabId
          }
          return next
        }
        return [...withoutPending, ready]
      })
      setActiveHostId(info.sessionId)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setHosts((prev) =>
        prev.map((h) =>
          h.id === pendingId || (h.target === trimmed && !h.info)
            ? {
                ...h,
                status: 'error' as const,
                statusMessage: message
              }
            : h
        )
      )
    } finally {
      setConnecting(false)
    }
  }

  const reconnectActive = async (): Promise<void> => {
    if (!activeHost || connecting) return
    const hostId = activeHost.id
    const rawTarget = target.trim() || activeHost.target
    const dirty = activeHost.editorTabs.some((t) => t.dirty)
    if (
      dirty &&
      !window.confirm('You have unsaved edits on this host. Reconnect anyway?')
    ) {
      return
    }

    setConnecting(true)
    updateHost(hostId, {
      status: 'connecting',
      statusMessage: 'Reconnecting…',
      editorTabs: [],
      activeEditorTabId: null
    })

    try {
      if (activeHost.info?.sessionId) {
        await window.termzor.disconnect(activeHost.info.sessionId)
      }
      const info = await window.termzor.connect(rawTarget)
      setHosts((prev) =>
        prev.map((h) => {
          if (h.id !== hostId && h.id !== info.sessionId) return h
          return {
            id: info.sessionId,
            target: rawTarget,
            info,
            status: 'ready',
            statusMessage: `${info.username}@${info.hostname}:${info.port} · ${info.remoteHome}`,
            editorTabs: [],
            activeEditorTabId: null,
            rootMode: false
          }
        })
      )
      setActiveHostId(info.sessionId)
      setTarget(rawTarget)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      updateHost(hostId, { status: 'error', statusMessage: message, info: null })
    } finally {
      setConnecting(false)
    }
  }

  const onConnectSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!target.trim()) return
    // Always open as a new host session (multi-host). Use Reconnect for refresh.
    await connectNew(target)
  }

  const closeHost = async (id: string): Promise<void> => {
    const host = hosts.find((h) => h.id === id)
    if (!host) return
    if (
      host.editorTabs.some((t) => t.dirty) &&
      !window.confirm(
        `Discard unsaved edits on ${labelsById.get(host.id) ?? baseHostLabel(host.info, host.target)}?`
      )
    ) {
      return
    }
    if (host.info?.sessionId) {
      try {
        await window.termzor.disconnect(host.info.sessionId)
      } catch {
        // still remove UI tab
      }
    }
    setHosts((prev) => {
      const next = prev.filter((h) => h.id !== id)
      if (activeHostId === id) {
        setActiveHostId(next[next.length - 1]?.id ?? null)
      }
      return next
    })
    if (authSessionId === host.info?.sessionId || authSessionId === id) {
      setAuthSessionId(null)
    }
  }

  const selectHost = (id: string): void => {
    setActiveHostId(id)
    const host = hosts.find((h) => h.id === id)
    if (host) setTarget(host.target)
  }

  const openEditTab = (entry: RemoteDirEntry): void => {
    if (!activeHostId) return
    updateHost(activeHostId, (host) => {
      const existing = host.editorTabs.find(
        (t) => t.path === entry.path && t.kind === 'edit'
      )
      if (existing) {
        return { ...host, activeEditorTabId: existing.id }
      }
      const tab: EditorTab = {
        id: `edit:${entry.path}:${Date.now()}`,
        title: basename(entry.path),
        path: entry.path,
        kind: 'edit',
        dirty: false
      }
      return {
        ...host,
        editorTabs: [...host.editorTabs, tab],
        activeEditorTabId: tab.id
      }
    })
  }

  const openLogTab = (entry: RemoteDirEntry): void => {
    if (!activeHostId) return
    updateHost(activeHostId, (host) => {
      const existing = host.editorTabs.find(
        (t) => t.path === entry.path && t.kind === 'log'
      )
      if (existing) {
        return { ...host, activeEditorTabId: existing.id }
      }
      const tab: EditorTab = {
        id: `log:${entry.path}:${Date.now()}`,
        title: basename(entry.path),
        path: entry.path,
        kind: 'log'
      }
      return {
        ...host,
        editorTabs: [...host.editorTabs, tab],
        activeEditorTabId: tab.id
      }
    })
  }

  const setTabDirty = (tabId: string, dirty: boolean): void => {
    if (!activeHostId) return
    updateHost(activeHostId, (host) => ({
      ...host,
      editorTabs: host.editorTabs.map((t) =>
        t.id === tabId && t.dirty !== dirty ? { ...t, dirty } : t
      )
    }))
  }

  const closeEditorTab = (tabId: string): void => {
    if (!activeHostId) return
    const host = hosts.find((h) => h.id === activeHostId)
    const tab = host?.editorTabs.find((t) => t.id === tabId)
    if (
      tab?.dirty &&
      !window.confirm(`Discard unsaved changes to ${tab.title}?`)
    ) {
      return
    }
    updateHost(activeHostId, (h) => {
      const editorTabs = h.editorTabs.filter((t) => t.id !== tabId)
      const activeEditorTabId =
        h.activeEditorTabId === tabId
          ? editorTabs[editorTabs.length - 1]?.id ?? null
          : h.activeEditorTabId
      return { ...h, editorTabs, activeEditorTabId }
    })
  }

  const session = activeHost?.info ?? null
  const status = activeHost?.status ?? 'idle'
  const statusMessage =
    activeHost?.statusMessage ?? 'Enter a host from ~/.ssh/config'
  const editorTabs = activeHost?.editorTabs ?? []
  const activeEditorTabId = activeHost?.activeEditorTabId ?? null

  const microSessionId =
    authSessionId ??
    session?.sessionId ??
    (activeHost?.status === 'auth' || activeHost?.status === 'connecting'
      ? activeHost.id
      : null)

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          Term<span>zor</span>
        </div>
        <form className="connect-form" onSubmit={(e) => void onConnectSubmit(e)}>
          <label htmlFor="target">Target</label>
          <input
            id="target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="ssh dev02  or  jump-host alias"
            spellCheck={false}
            autoComplete="off"
            disabled={connecting}
          />
          <button type="submit" disabled={connecting || !target.trim()}>
            Connect
          </button>
          {activeHost && (
            <button
              type="button"
              className="secondary"
              disabled={connecting}
              title="Reconnect this host session"
              onClick={() => void reconnectActive()}
            >
              Reconnect
            </button>
          )}
        </form>
        <div
          className={`status-pill${status === 'error' ? ' error' : ''}${status === 'ready' ? ' ready' : ''}`}
          title={statusMessage}
        >
          {statusMessage}
        </div>
        <SettingsMenu
          rootModeUiEnabled={rootModeUiEnabled}
          onRootModeUiEnabledChange={(enabled) => {
            setRootModeUiEnabled(enabled)
            if (!enabled) {
              // Tear down any active escalate shells when chrome is hidden.
              setHosts((prev) => {
                for (const h of prev) {
                  if (h.rootMode && h.info?.sessionId) {
                    void window.termzor.stopRootShell(h.info.sessionId)
                  }
                }
                return prev.map((h) =>
                  h.rootMode ? { ...h, rootMode: false } : h
                )
              })
            }
          }}
        />
        <DiagnosticsMenu />
      </header>

      <HostTabStrip
        hosts={hosts.map((h) => ({
          id: h.id,
          label: labelsById.get(h.id) ?? baseHostLabel(h.info, h.target),
          target: h.target,
          status: h.status,
          statusMessage: h.statusMessage
        }))}
        activeId={activeHostId}
        onSelect={selectHost}
        onClose={(id) => void closeHost(id)}
      />

      <div
        className="workspace"
        style={{ gridTemplateColumns: `${sidebarWidth}px 1fr` }}
      >
        <div className="sidebar-stack">
          {hosts.map((host) => {
            const visible = host.id === activeHostId
            if (host.info && host.status === 'ready') {
              return (
                <div
                  key={host.id}
                  className="sidebar-host"
                  style={{ display: visible ? 'flex' : 'none' }}
                >
                  <FileTree
                    sessionId={host.info.sessionId}
                    hostKey={host.info.hostAlias || host.target}
                    homePath={host.info.remoteHome}
                    showRootModeUi={rootModeUiEnabled}
                    rootMode={host.rootMode}
                    onRootModeChange={(enabled) =>
                      updateHost(host.id, { rootMode: enabled })
                    }
                    onOpenEdit={openEditTab}
                    onOpenTail={openLogTab}
                  />
                </div>
              )
            }
            if (!visible) return null
            return (
              <aside key={host.id} className="sidebar">
                <div className="sidebar-header">
                  <span>Remote</span>
                </div>
                <div className="tree-empty">
                  {host.status === 'connecting' || host.status === 'auth'
                    ? host.statusMessage
                    : host.status === 'error'
                      ? host.statusMessage
                      : 'Connect with a Host alias from your local ~/.ssh/config.'}
                </div>
              </aside>
            )
          })}
          {hosts.length === 0 && (
            <aside className="sidebar">
              <div className="sidebar-header">
                <span>Remote</span>
              </div>
              <div className="tree-empty">
                Connect with a Host alias from your local{' '}
                <code>~/.ssh/config</code>. Open multiple targets as separate
                session tabs.
              </div>
            </aside>
          )}
          <SidebarResizeHandle
            width={sidebarWidth}
            onWidthChange={setSidebarWidth}
          />
        </div>

        <section className="main-pane">
          {activeHost && activeHost.info && (
            <TabStrip
              tabs={editorTabs}
              activeId={activeEditorTabId}
              onSelect={(id) =>
                updateHost(activeHost.id, { activeEditorTabId: id })
              }
              onClose={closeEditorTab}
            />
          )}
          <div className="tab-content">
            {hosts.length === 0 && (
              <div className="welcome">
                <h1>Connect to start</h1>
                <p>
                  Type a target like <code>ssh dev02</code> or just{' '}
                  <code>dev02</code>. Each <strong>Connect</strong> opens another
                  host tab — close one without killing the others.
                </p>
                <p>
                  Double-click a text file to edit (SFTP save). Log-like names
                  open as live-tail; right-click for either.
                </p>
              </div>
            )}
            {activeHost && !activeHost.info && (
              <div className="welcome">
                <h1>
                  {labelsById.get(activeHost.id) ??
                    baseHostLabel(null, activeHost.target)}
                </h1>
                <p>{activeHost.statusMessage}</p>
              </div>
            )}
            {activeHost?.info && editorTabs.length === 0 && (
              <div className="welcome">
                <h1>{activeHost.info.hostAlias}</h1>
                <p>
                  Tree starts at remote <code>{activeHost.info.remoteHome}</code>
                  — use <strong>Up</strong>, path chips, or type an absolute path
                  (e.g. <code>/</code>, <code>/etc</code>).
                  {rootModeUiEnabled
                    ? ' Root mode opens the escalate shell in the micro-terminal.'
                    : null}
                </p>
              </div>
            )}
            {hosts.map((host) => {
              if (!host.info) return null
              const hostActive = host.id === activeHostId
              return host.editorTabs.map((tab) => (
                <div
                  key={`${host.info!.sessionId}:${tab.id}`}
                  style={{
                    display:
                      hostActive && tab.id === host.activeEditorTabId
                        ? 'flex'
                        : 'none',
                    flex: 1,
                    minHeight: 0,
                    flexDirection: 'column'
                  }}
                >
                  {tab.kind === 'log' ? (
                    <LogView
                      sessionId={host.info!.sessionId}
                      path={tab.path}
                      active={
                        hostActive && tab.id === host.activeEditorTabId
                      }
                      elevated={rootModeUiEnabled && host.rootMode}
                    />
                  ) : (
                    <FileEditor
                      sessionId={host.info!.sessionId}
                      path={tab.path}
                      active={
                        hostActive && tab.id === host.activeEditorTabId
                      }
                      onDirtyChange={(dirty) => {
                        if (host.id !== activeHostId) return
                        setTabDirty(tab.id, dirty)
                      }}
                      onLiveTail={() => {
                        if (host.id !== activeHostId) return
                        openLogTab({
                          name: basename(tab.path),
                          path: tab.path,
                          type: '-',
                          size: 0,
                          modifyTime: 0,
                          accessTime: 0,
                          isDirectory: false,
                          isFile: true,
                          isSymlink: false
                        })
                      }}
                    />
                  )}
                </div>
              ))
            })}
          </div>
        </section>
      </div>

      <TransferProgress sessionId={session?.sessionId ?? null} />

      <MicroTerminal
        sessionId={
          typeof microSessionId === 'string' &&
          !microSessionId.startsWith('pending-')
            ? microSessionId
            : session?.sessionId ?? null
        }
        forceOpen={
          Boolean(authSessionId) ||
          Boolean(rootModeUiEnabled && activeHost?.rootMode)
        }
        mode={
          authSessionId
            ? 'auth'
            : rootModeUiEnabled && activeHost?.rootMode
              ? 'root'
              : 'auth'
        }
      />
    </div>
  )
}
