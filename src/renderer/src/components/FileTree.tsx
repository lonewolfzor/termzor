import { useCallback, useEffect, useRef, useState } from 'react'
import type { RemoteDirEntry } from '../../../shared/types'
import { isLikelyLogPath } from '../lib/files'
import PathBookmarks from './PathBookmarks'

interface TreeNodeProps {
  sessionId: string
  entry: RemoteDirEntry
  depth: number
  selectedPath: string | null
  revealPath: string | null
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

function isUnderPath(dirPath: string, targetPath: string): boolean {
  if (dirPath === targetPath) return true
  const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`
  return targetPath.startsWith(prefix)
}

function TreeNode({
  sessionId,
  entry,
  depth,
  selectedPath,
  revealPath,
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
  const rowRef = useRef<HTMLDivElement>(null)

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

  const expand = useCallback(async (): Promise<void> => {
    if (!entry.isDirectory && !entry.isSymlink) return
    setExpanded(true)
    if (children === null) await loadChildren()
  }, [children, entry.isDirectory, entry.isSymlink, loadChildren])

  const toggle = async (): Promise<void> => {
    if (!entry.isDirectory && !entry.isSymlink) return
    if (expanded) {
      setExpanded(false)
      return
    }
    await expand()
  }

  // Expand ancestors when revealing a bookmark path.
  useEffect(() => {
    if (!revealPath) return
    if (!entry.isDirectory && !entry.isSymlink) return
    if (!isUnderPath(entry.path, revealPath)) return
    if (entry.path === revealPath) return
    void expand()
  }, [revealPath, entry.isDirectory, entry.isSymlink, entry.path, expand])

  useEffect(() => {
    if (selectedPath !== entry.path) return
    rowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedPath, entry.path])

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
        ref={rowRef}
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
              revealPath={revealPath}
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
  hostKey: string
  rootPath: string
  onOpenEdit: (entry: RemoteDirEntry) => void
  onOpenTail: (entry: RemoteDirEntry) => void
}

export default function FileTree({
  sessionId,
  hostKey,
  rootPath,
  onOpenEdit,
  onOpenTail
}: FileTreeProps): JSX.Element {
  const [entries, setEntries] = useState<RemoteDirEntry[]>([])
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [revealPath, setRevealPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setRevealPath(null)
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

  const jumpToPath = (path: string): void => {
    setSelectedPath(path)
    setRevealPath(path)
  }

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
            revealPath={revealPath}
            onSelect={(e) => {
              setSelectedPath(e.path)
              setRevealPath(null)
            }}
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
      <PathBookmarks
        hostKey={hostKey}
        selectedPath={selectedPath}
        rootPath={rootPath}
        onJump={jumpToPath}
      />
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
