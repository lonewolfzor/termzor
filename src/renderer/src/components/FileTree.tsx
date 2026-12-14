import { useCallback, useEffect, useState } from 'react'
import type { RemoteDirEntry } from '../../../shared/types'
import { isLikelyLogPath } from '../lib/files'

interface TreeNodeProps {
  sessionId: string
  entry: RemoteDirEntry
  depth: number
  selectedPath: string | null
  onSelect: (entry: RemoteDirEntry) => void
  onOpenEdit: (entry: RemoteDirEntry) => void
  onOpenTail: (entry: RemoteDirEntry) => void
  contextMenu: ContextMenuState | null
  setContextMenu: (menu: ContextMenuState | null) => void
}

interface ContextMenuState {
  x: number
  y: number
  entry: RemoteDirEntry
}

function TreeNode({
  sessionId,
  entry,
  depth,
  selectedPath,
  onSelect,
  onOpenEdit,
  onOpenTail,
  contextMenu,
  setContextMenu
}: TreeNodeProps): JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<RemoteDirEntry[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadChildren = useCallback(async () => {
    if (!entry.isDirectory && !entry.isSymlink) return
    setLoading(true)
    setError(null)
    try {
      const list = await window.termzor.listDir(sessionId, entry.path)
      setChildren(list)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setChildren([])
    } finally {
      setLoading(false)
    }
  }, [entry.isDirectory, entry.isSymlink, entry.path, sessionId])

  const toggle = async (): Promise<void> => {
    if (!entry.isDirectory && !entry.isSymlink) return
    if (expanded) {
      setExpanded(false)
      return
    }
    setExpanded(true)
    if (children === null) await loadChildren()
  }

  const onDoubleClick = (): void => {
    if (entry.isDirectory || entry.isSymlink) {
      void toggle()
      return
    }
    if (isLikelyLogPath(entry.path)) onOpenTail(entry)
    else onOpenEdit(entry)
  }

  return (
    <div className="tree-node">
      <div
        className={`tree-row${selectedPath === entry.path ? ' active' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => onSelect(entry)}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => {
          if (entry.isDirectory) return
          e.preventDefault()
          onSelect(entry)
          setContextMenu({ x: e.clientX, y: e.clientY, entry })
        }}
      >
        <button
          type="button"
          className="tree-twist"
          onClick={(e) => {
            e.stopPropagation()
            void toggle()
          }}
          aria-label={expanded ? 'Collapse' : 'Expand'}
        >
          {entry.isDirectory || entry.isSymlink ? (expanded ? '▾' : '▸') : ''}
        </button>
        <span className={`tree-icon${entry.isDirectory ? ' dir' : ''}`}>
          {entry.isDirectory ? 'd' : entry.isSymlink ? 'l' : 'f'}
        </span>
        <span className="tree-name" title={entry.path}>
          {entry.name}
        </span>
      </div>
      {expanded && (
        <div>
          {loading && (
            <div
              className="tree-row"
              style={{ paddingLeft: 24 + depth * 14, color: 'var(--text-dim)' }}
            >
              loading…
            </div>
          )}
          {error && (
            <div
              className="tree-row"
              style={{ paddingLeft: 24 + depth * 14, color: 'var(--danger)' }}
            >
              {error}
            </div>
          )}
          {children?.map((child) => (
            <TreeNode
              key={child.path}
              sessionId={sessionId}
              entry={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              onSelect={onSelect}
              onOpenEdit={onOpenEdit}
              onOpenTail={onOpenTail}
              contextMenu={contextMenu}
              setContextMenu={setContextMenu}
            />
          ))}
        </div>
      )}
    </div>
  )
}

interface FileTreeProps {
  sessionId: string
  rootPath: string
  onOpenEdit: (entry: RemoteDirEntry) => void
  onOpenTail: (entry: RemoteDirEntry) => void
}

export default function FileTree({
  sessionId,
  rootPath,
  onOpenEdit,
  onOpenTail
}: FileTreeProps): JSX.Element {
  const [entries, setEntries] = useState<RemoteDirEntry[]>([])
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void window.termzor
      .listDir(sessionId, rootPath)
      .then((list) => {
        if (!cancelled) setEntries(list)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
          setEntries([])
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [sessionId, rootPath, tick])

  useEffect(() => {
    if (!contextMenu) return
    const close = (): void => setContextMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close()
    })
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [contextMenu])

  return (
    <div className="sidebar">
      <div className="sidebar-header">
        <span title={rootPath}>Remote · {rootPath}</span>
        <button
          type="button"
          disabled={loading}
          onClick={() => setTick((n) => n + 1)}
        >
          Refresh
        </button>
      </div>
      <div className="tree">
        {loading && <div className="tree-empty">Loading tree…</div>}
        {error && (
          <div className="tree-empty" style={{ color: 'var(--danger)' }}>
            {error}
          </div>
        )}
        {!loading && !error && entries.length === 0 && (
          <div className="tree-empty">Empty directory.</div>
        )}
        {entries.map((entry) => (
          <TreeNode
            key={`${entry.path}:${tick}`}
            sessionId={sessionId}
            entry={entry}
            depth={0}
            selectedPath={selectedPath}
            onSelect={(e) => setSelectedPath(e.path)}
            onOpenEdit={onOpenEdit}
            onOpenTail={onOpenTail}
            contextMenu={contextMenu}
            setContextMenu={setContextMenu}
          />
        ))}
      </div>
      <div className="tree-hint">
        Double-click: edit text · logs open as live-tail. Right-click for either.
      </div>
      {contextMenu && (
        <div
          className="tree-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              onOpenEdit(contextMenu.entry)
              setContextMenu(null)
            }}
          >
            Open / edit
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenTail(contextMenu.entry)
              setContextMenu(null)
            }}
          >
            Live tail
          </button>
        </div>
      )}
    </div>
  )
}
