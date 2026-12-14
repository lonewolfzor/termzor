import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { ConnectStatus, RemoteDirEntry, SessionInfo } from '../../shared/types'
import FileTree from './components/FileTree'
import LogView from './components/LogView'
import MicroTerminal from './components/MicroTerminal'
import TabStrip, { type EditorTab } from './components/TabStrip'

function basename(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] || path
}

export default function App(): JSX.Element {
  const [target, setTarget] = useState('')
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [status, setStatus] = useState<ConnectStatus>('idle')
  const [statusMessage, setStatusMessage] = useState('Enter a host from ~/.ssh/config')
  const [busy, setBusy] = useState(false)
  const [tabs, setTabs] = useState<EditorTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [authOpen, setAuthOpen] = useState(false)

  useEffect(() => {
    const offProgress = window.termzor.onConnectProgress((event) => {
      setStatus(event.status)
      if (event.message) setStatusMessage(event.message)
      if (event.status === 'auth') setAuthOpen(true)
      if (event.status === 'ready') setAuthOpen(false)
    })
    const offAuth = window.termzor.onAuthPrompt(() => {
      setAuthOpen(true)
    })
    return () => {
      offProgress()
      offAuth()
    }
  }, [])

  const onConnect = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!target.trim() || busy) return
    setBusy(true)
    setStatus('connecting')
    setStatusMessage('Connecting…')
    setTabs([])
    setActiveTabId(null)
    try {
      if (session) {
        await window.termzor.disconnect(session.sessionId)
        setSession(null)
      }
      const info = await window.termzor.connect(target.trim())
      setSession(info)
      setStatus('ready')
      setStatusMessage(
        `${info.username}@${info.hostname}:${info.port} · ${info.remoteHome}`
      )
    } catch (err) {
      setStatus('error')
      setStatusMessage(err instanceof Error ? err.message : String(err))
      setSession(null)
    } finally {
      setBusy(false)
    }
  }

  const onDisconnect = async (): Promise<void> => {
    if (!session) return
    setBusy(true)
    try {
      await window.termzor.disconnect(session.sessionId)
    } finally {
      setSession(null)
      setTabs([])
      setActiveTabId(null)
      setStatus('idle')
      setStatusMessage('Disconnected')
      setBusy(false)
    }
  }

  const openLogTab = (entry: RemoteDirEntry): void => {
    const existing = tabs.find((t) => t.path === entry.path && t.kind === 'log')
    if (existing) {
      setActiveTabId(existing.id)
      return
    }
    const tab: EditorTab = {
      id: `log:${entry.path}:${Date.now()}`,
      title: basename(entry.path),
      path: entry.path,
      kind: 'log'
    }
    setTabs((prev) => [...prev, tab])
    setActiveTabId(tab.id)
  }

  const closeTab = (id: string): void => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id)
      if (activeTabId === id) {
        setActiveTabId(next[next.length - 1]?.id ?? null)
      }
      return next
    })
  }

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId]
  )

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          Term<span>zor</span>
        </div>
        <form className="connect-form" onSubmit={(e) => void onConnect(e)}>
          <label htmlFor="target">Target</label>
          <input
            id="target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="ssh dev02  or  jump-host alias"
            spellCheck={false}
            autoComplete="off"
            disabled={busy}
          />
          <button type="submit" disabled={busy || !target.trim()}>
            {session ? 'Reconnect' : 'Connect'}
          </button>
          {session && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void onDisconnect()}
            >
              Disconnect
            </button>
          )}
        </form>
        <div
          className={`status-pill${status === 'error' ? ' error' : ''}${status === 'ready' ? ' ready' : ''}`}
          title={statusMessage}
        >
          {statusMessage}
        </div>
      </header>

      <div className="workspace">
        {session ? (
          <FileTree
            sessionId={session.sessionId}
            rootPath={session.remoteHome}
            onOpenFile={openLogTab}
          />
        ) : (
          <aside className="sidebar">
            <div className="sidebar-header">
              <span>Remote</span>
            </div>
            <div className="tree-empty">
              Connect with a Host alias from your local <code>~/.ssh/config</code>.
              ProxyJump / ProxyCommand are honored via system OpenSSH.
            </div>
          </aside>
        )}

        <section className="main-pane">
          <TabStrip
            tabs={tabs}
            activeId={activeTabId}
            onSelect={setActiveTabId}
            onClose={closeTab}
          />
          <div className="tab-content">
            {!session && (
              <div className="welcome">
                <h1>Connect to start</h1>
                <p>
                  Type a target like <code>ssh dev02</code> or just{' '}
                  <code>dev02</code>. Termzor uses your existing SSH config,
                  keys, and agent — including jump boxes.
                </p>
                <p>
                  After connect, expand the remote home tree and double-click a
                  log to live-tail with <code>tail -n 2000 -F</code>.
                </p>
              </div>
            )}
            {session && !activeTab && (
              <div className="welcome">
                <h1>{session.hostAlias}</h1>
                <p>
                  Tree root is remote <code>{session.remoteHome}</code>. Open a
                  file to start a live tail tab.
                </p>
              </div>
            )}
            {session &&
              tabs.map((tab) =>
                tab.kind === 'log' ? (
                  <div
                    key={tab.id}
                    style={{
                      display: tab.id === activeTabId ? 'flex' : 'none',
                      flex: 1,
                      minHeight: 0,
                      flexDirection: 'column'
                    }}
                  >
                    <LogView
                      sessionId={session.sessionId}
                      path={tab.path}
                      active={tab.id === activeTabId}
                    />
                  </div>
                ) : null
              )}
          </div>
        </section>
      </div>

      <MicroTerminal sessionId={session?.sessionId ?? null} forceOpen={authOpen} />
    </div>
  )
}
