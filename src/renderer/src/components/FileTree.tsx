import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import type { RemoteDirEntry } from '../../../shared/types'
import { isLikelyLogPath } from '../lib/files'
import {
  isUnderPath,
  joinRemote,
  normalizeAbsPath,
  parentPath
} from '../lib/paths'
import { matchesGlob } from '../lib/glob'
import {
  DEFAULT_ROOT_ESCALATE_COMMAND,
  loadRootEscalateCommand,
  resetRootEscalateCommand,
  saveRootEscalateCommand
} from '../lib/root-settings'
import {
  loadTreeSortMode,
  saveTreeSortMode,
  sortRemoteEntries,
  type TreeSortMode
} from '../lib/tree-sort'
import PathBookmarks from './PathBookmarks'

interface TreeNodeProps {
  sessionId: string
  entry: RemoteDirEntry
  depth: number
  selectedPath: string | null
  revealPath: string | null
  nameFilter: string
  sortMode: TreeSortMode
  refreshToken: number
  dropTargetPath: string | null
  renamingPath: string | null
  onSelect: (entry: RemoteDirEntry) => void
  onOpenEdit: (entry: RemoteDirEntry) => void
  onOpenTail: (entry: RemoteDirEntry) => void
  onDropUpload: (remoteDir: string, files: FileList) => void
  onRenameSubmit: (entry: RemoteDirEntry, nextName: string) => Promise<void>
  onRenameCancel: () => void
  contextMenu: ContextMenuState | null
  setContextMenu: (menu: ContextMenuState | null) => void
  setDropTargetPath: (path: string | null) => void
}

interface ContextMenuState {
  x: number
  y: number
  entry: RemoteDirEntry
}

const QUICK_ROOTS = [
  { id: 'home', label: 'Home', path: null as string | null },
  { id: 'slash', label: '/', path: '/' },
  { id: 'etc', label: '/etc', path: '/etc' },
  { id: 'var', label: '/var', path: '/var' },
  { id: 'varlog', label: '/var/log', path: '/var/log' }
]

const REMOTE_DRAG_MIME = 'application/x-termzor-remote'

function nameMatches(filter: string, name: string): boolean {
  if (!filter.trim()) return true
  // Glob-style: `*` is a wildcard (e.g. `*.log`).
  return matchesGlob(name, filter.trim(), false)
}

function filterEntries(
  entries: RemoteDirEntry[],
  filter: string
): RemoteDirEntry[] {
  if (!filter.trim()) return entries
  // Keep directories navigable; only files must match the name filter.
  return entries.filter(
    (entry) =>
      entry.isDirectory ||
      entry.isSymlink ||
      nameMatches(filter, entry.name)
  )
}

function localPathsFromFileList(files: FileList): string[] {
  const paths: string[] = []
  for (let i = 0; i < files.length; i++) {
    const file = files.item(i)
    if (!file) continue
    try {
      const p = window.termzor.getPathForFile(file)
      if (p) paths.push(p)
    } catch {
      // Skip entries Electron cannot resolve to a path.
    }
  }
  return paths
}

function TreeNode({
  sessionId,
  entry,
  depth,
  selectedPath,
  revealPath,
  nameFilter,
  sortMode,
  refreshToken,
  dropTargetPath,
  renamingPath,
  onSelect,
  onOpenEdit,
  onOpenTail,
  onDropUpload,
  onRenameSubmit,
  onRenameCancel,
  contextMenu,
  setContextMenu,
  setDropTargetPath
}: TreeNodeProps): JSX.Element | null {
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<RemoteDirEntry[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState(entry.name)
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const lastRefreshRef = useRef(refreshToken)
  const renaming = renamingPath === entry.path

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

  // Soft-refresh: reload children of expanded dirs without collapsing.
  useEffect(() => {
    if (refreshToken === lastRefreshRef.current) return
    lastRefreshRef.current = refreshToken
    if (!expanded) return
    if (!entry.isDirectory && !entry.isSymlink) return
    void loadChildren()
  }, [refreshToken, expanded, entry.isDirectory, entry.isSymlink, loadChildren])

  useEffect(() => {
    if (selectedPath !== entry.path) return
    rowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedPath, entry.path])

  useEffect(() => {
    if (!renaming) return
    setRenameDraft(entry.name)
    setRenameError(null)
    const id = window.setTimeout(() => {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    }, 0)
    return () => window.clearTimeout(id)
  }, [renaming, entry.name])

  const visibleChildren = useMemo(() => {
    if (!children) return null
    return sortRemoteEntries(filterEntries(children, nameFilter), sortMode)
  }, [children, nameFilter, sortMode])

  const filterActive = nameFilter.trim().length > 0
  // Folders stay visible while filtering so you can open a busy directory and
  // narrow its listing; files must match the name filter.
  if (
    filterActive &&
    !nameMatches(nameFilter, entry.name) &&
    !entry.isDirectory &&
    !entry.isSymlink
  ) {
    return null
  }

  const onDoubleClick = (): void => {
    if (renaming) return
    if (entry.isDirectory || entry.isSymlink) {
      void toggle()
      return
    }
    if (isLikelyLogPath(entry.path)) onOpenTail(entry)
    else onOpenEdit(entry)
  }

  const canDrop = entry.isDirectory || entry.isSymlink
  const dropActive = dropTargetPath === entry.path

  const onDragOverRow = (e: DragEvent): void => {
    if (!canDrop) return
    if (![...e.dataTransfer.types].includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    setDropTargetPath(entry.path)
  }

  const onDropRow = (e: DragEvent): void => {
    if (!canDrop) return
    e.preventDefault()
    e.stopPropagation()
    setDropTargetPath(null)
    if (e.dataTransfer.files?.length) {
      onDropUpload(entry.path, e.dataTransfer.files)
    }
  }

  const commitRename = async (): Promise<void> => {
    if (renameBusy) return
    const next = renameDraft.trim()
    if (!next || next === entry.name) {
      onRenameCancel()
      return
    }
    if (next.includes('/')) {
      setRenameError('Name cannot contain /')
      return
    }
    setRenameBusy(true)
    setRenameError(null)
    try {
      await onRenameSubmit(entry, next)
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err))
      setRenameBusy(false)
      return
    }
    setRenameBusy(false)
  }

  const onRenameKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void commitRename()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onRenameCancel()
    }
  }

  return (
    <div className="tree-node">
      <div
        ref={rowRef}
        className={`tree-row${selectedPath === entry.path ? ' active' : ''}${
          dropActive ? ' drop-target' : ''
        }`}
        style={{ paddingLeft: 8 + depth * 14 }}
        draggable={!renaming}
        onClick={() => onSelect(entry)}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => {
          e.preventDefault()
          onSelect(entry)
          setContextMenu({ x: e.clientX, y: e.clientY, entry })
        }}
        onDragStart={(e) => {
          if (renaming) {
            e.preventDefault()
            return
          }
          e.dataTransfer.setData(
            REMOTE_DRAG_MIME,
            JSON.stringify({
              sessionId,
              path: entry.path,
              name: entry.name,
              isDirectory: entry.isDirectory || entry.isSymlink
            })
          )
          e.dataTransfer.setData('text/plain', entry.path)
          e.dataTransfer.effectAllowed = 'copy'
        }}
        onDragOver={onDragOverRow}
        onDragLeave={(e) => {
          if (!canDrop) return
          if (e.currentTarget.contains(e.relatedTarget as Node)) return
          if (dropTargetPath === entry.path) setDropTargetPath(null)
        }}
        onDrop={onDropRow}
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
        {renaming ? (
          <span className="tree-rename">
            <input
              ref={renameInputRef}
              className="tree-rename-input"
              value={renameDraft}
              disabled={renameBusy}
              spellCheck={false}
              aria-label="Rename"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={onRenameKey}
              onBlur={() => {
                if (!renameBusy) void commitRename()
              }}
            />
            {renameError && (
              <span className="tree-rename-error">{renameError}</span>
            )}
          </span>
        ) : (
          <span className="tree-name" title={entry.path}>
            {entry.name}
          </span>
        )}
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
          {!loading &&
            visibleChildren &&
            visibleChildren.length === 0 &&
            filterActive && (
              <div
                className="tree-row"
                style={{
                  paddingLeft: 24 + depth * 14,
                  color: 'var(--text-dim)'
                }}
              >
                no matches
              </div>
            )}
          {visibleChildren?.map((child) => (
            <TreeNode
              key={child.path}
              sessionId={sessionId}
              entry={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              revealPath={revealPath}
              nameFilter={nameFilter}
              sortMode={sortMode}
              refreshToken={refreshToken}
              dropTargetPath={dropTargetPath}
              renamingPath={renamingPath}
              onSelect={onSelect}
              onOpenEdit={onOpenEdit}
              onOpenTail={onOpenTail}
              onDropUpload={onDropUpload}
              onRenameSubmit={onRenameSubmit}
              onRenameCancel={onRenameCancel}
              contextMenu={contextMenu}
              setContextMenu={setContextMenu}
              setDropTargetPath={setDropTargetPath}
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
  /** Remote $HOME — default tree root after connect. */
  homePath: string
  /** When false (default via Settings), hide Root mode chrome entirely. */
  showRootModeUi: boolean
  rootMode: boolean
  onRootModeChange: (enabled: boolean) => void
  onOpenEdit: (entry: RemoteDirEntry) => void
  onOpenTail: (entry: RemoteDirEntry) => void
}

export default function FileTree({
  sessionId,
  hostKey,
  homePath,
  showRootModeUi,
  rootMode,
  onRootModeChange,
  onOpenEdit,
  onOpenTail
}: FileTreeProps): JSX.Element {
  const [treeRoot, setTreeRoot] = useState(() => normalizeAbsPath(homePath))
  const [pathDraft, setPathDraft] = useState(() => normalizeAbsPath(homePath))
  const [entries, setEntries] = useState<RemoteDirEntry[]>([])
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [revealPath, setRevealPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshToken, setRefreshToken] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [nameFilter, setNameFilter] = useState('')
  const [sortMode, setSortMode] = useState<TreeSortMode>(() => loadTreeSortMode())
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [transferHint, setTransferHint] = useState<string | null>(null)
  const [escalateCommand, setEscalateCommand] = useState(() =>
    loadRootEscalateCommand()
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [rootBusy, setRootBusy] = useState(false)
  const [rootError, setRootError] = useState<string | null>(null)
  const filterInputRef = useRef<HTMLInputElement>(null)
  const initialLoadRef = useRef(true)

  // Reset listing root when the session home changes (new connect).
  useEffect(() => {
    const home = normalizeAbsPath(homePath)
    setTreeRoot(home)
    setPathDraft(home)
    setNameFilter('')
    setRevealPath(null)
    setSelectedPath(null)
    setRootError(null)
    setRenamingPath(null)
    setDropTargetPath(null)
  }, [sessionId, homePath])

  // Hide escalate panel when Root mode chrome is turned off in Settings.
  useEffect(() => {
    if (!showRootModeUi) {
      setSettingsOpen(false)
      setRootError(null)
    }
  }, [showRootModeUi])

  const loadRoot = useCallback(
    async (opts?: { soft?: boolean; path?: string }): Promise<void> => {
      const soft = opts?.soft === true
      const path = opts?.path ?? treeRoot
      if (!soft) setLoading(true)
      else setRefreshing(true)
      setError(null)
      try {
        const list = await window.termzor.listDir(sessionId, path)
        setEntries(list)
        if (!soft) setRevealPath(null)
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err))
        if (!soft) setEntries([])
      } finally {
        setLoading(false)
        setRefreshing(false)
        initialLoadRef.current = false
      }
    },
    [sessionId, treeRoot]
  )

  useEffect(() => {
    initialLoadRef.current = true
    void loadRoot({ soft: false, path: treeRoot })
  }, [sessionId, treeRoot, loadRoot])

  const softRefresh = useCallback((): void => {
    setRefreshToken((n) => n + 1)
    void loadRoot({ soft: true })
  }, [loadRoot])

  // Refresh tree when uploads for this session finish.
  useEffect(() => {
    return window.termzor.onTransferProgress((event) => {
      if (event.sessionId !== sessionId) return
      if (event.status !== 'done') return
      if (event.direction !== 'upload') return
      softRefresh()
    })
  }, [sessionId, softRefresh])

  const setRoot = (nextRaw: string): void => {
    const next = normalizeAbsPath(nextRaw)
    setTreeRoot(next)
    setPathDraft(next)
    setNameFilter('')
  }

  const goUp = (): void => {
    const parent = parentPath(treeRoot)
    if (parent) setRoot(parent)
  }

  const onPathSubmit = (event: FormEvent): void => {
    event.preventDefault()
    const next = normalizeAbsPath(pathDraft)
    setPathDraft(next)
    setRoot(next)
  }

  const onRefresh = (): void => {
    softRefresh()
  }

  useEffect(() => {
    if (!contextMenu) return
    const close = (): void => setContextMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextMenu])

  const jumpToPath = (path: string): void => {
    const target = normalizeAbsPath(path)
    setSelectedPath(target)
    if (!isUnderPath(treeRoot, target) || treeRoot === target) {
      // Outside current listing (or jump is the root itself): list parent so the
      // entry appears as a child, or list the dir when jumping to a folder root.
      const parent = parentPath(target)
      if (treeRoot === target) {
        setRevealPath(null)
      } else if (parent && !isUnderPath(treeRoot, target)) {
        setTreeRoot(parent)
        setPathDraft(parent)
        setRevealPath(target)
      } else {
        setRevealPath(target)
      }
    } else {
      setRevealPath(target)
    }
  }

  const clearFilter = (): void => {
    setNameFilter('')
    filterInputRef.current?.focus()
  }

  const toggleRootMode = async (): Promise<void> => {
    if (rootBusy) return
    setRootError(null)
    if (rootMode) {
      onRootModeChange(false)
      try {
        await window.termzor.stopRootShell(sessionId)
      } catch {
        // UI state already off
      }
      return
    }

    setRootBusy(true)
    try {
      const cmd = escalateCommand.trim() || DEFAULT_ROOT_ESCALATE_COMMAND
      await window.termzor.startRootEscalate(sessionId, cmd)
      onRootModeChange(true)
    } catch (err) {
      setRootError(err instanceof Error ? err.message : String(err))
      onRootModeChange(false)
    } finally {
      setRootBusy(false)
    }
  }

  const saveEscalate = (value: string): void => {
    setEscalateCommand(value)
    saveRootEscalateCommand(value)
  }

  const resetEscalate = (): void => {
    setEscalateCommand(resetRootEscalateCommand())
  }

  const startUpload = async (
    remoteDir: string,
    files: FileList | string[]
  ): Promise<void> => {
    const paths = Array.isArray(files)
      ? files
      : localPathsFromFileList(files)
    if (paths.length === 0) {
      setTransferHint('Could not resolve local path(s) for upload')
      return
    }
    setTransferHint(
      `Uploading ${paths.length} item${paths.length === 1 ? '' : 's'} → ${remoteDir}`
    )
    try {
      await window.termzor.startUpload(sessionId, paths, remoteDir)
    } catch (err) {
      setTransferHint(err instanceof Error ? err.message : String(err))
    }
  }

  const startDownload = async (entry: RemoteDirEntry): Promise<void> => {
    setTransferHint(`Download “${entry.name}”…`)
    try {
      const result = await window.termzor.startDownload(
        sessionId,
        entry.path,
        entry.isDirectory || entry.isSymlink
      )
      if (result.canceled) {
        setTransferHint(null)
        return
      }
      setTransferHint(`Downloading ${entry.name}…`)
    } catch (err) {
      setTransferHint(err instanceof Error ? err.message : String(err))
    }
  }

  const onRenameSubmit = async (
    entry: RemoteDirEntry,
    nextName: string
  ): Promise<void> => {
    const parent = parentPath(entry.path) ?? '/'
    const toPath = joinRemote(parent, nextName)
    await window.termzor.renameRemote(sessionId, entry.path, toPath)
    setRenamingPath(null)
    setSelectedPath(toPath)
    softRefresh()
  }

  // F2 rename when a row is selected.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'F2') return
      if (renamingPath) return
      if (!selectedPath) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      e.preventDefault()
      setRenamingPath(selectedPath)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedPath, renamingPath])

  const filterActive = nameFilter.trim().length > 0
  const shownRoot = useMemo(() => {
    const filtered = !filterActive
      ? entries
      : entries.filter(
          (entry) =>
            entry.isDirectory ||
            entry.isSymlink ||
            nameMatches(nameFilter, entry.name)
        )
    return sortRemoteEntries(filtered, sortMode)
  }, [entries, filterActive, nameFilter, sortMode])

  const onSortChange = (mode: TreeSortMode): void => {
    setSortMode(mode)
    saveTreeSortMode(mode)
  }

  const atFilesystemRoot = treeRoot === '/'
  const atHome = normalizeAbsPath(treeRoot) === normalizeAbsPath(homePath)
  const treeDropActive = dropTargetPath === treeRoot

  return (
    <div
      className={`sidebar${showRootModeUi && rootMode ? ' root-mode' : ''}`}
    >
      <div className="sidebar-header">
        <span title={treeRoot}>Remote</span>
        <div className="sidebar-header-actions">
          <button
            type="button"
            disabled={loading || refreshing}
            title="Reload the remote listing (keeps folders open)"
            onClick={onRefresh}
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {showRootModeUi && (
        <>
          <div className="root-mode-bar">
            <button
              type="button"
              className={`root-mode-btn${rootMode ? ' active' : ''}`}
              disabled={rootBusy}
              title={
                rootMode
                  ? 'Exit root mode (closes escalate shell)'
                  : `Enter root mode — runs “${escalateCommand.trim() || DEFAULT_ROOT_ESCALATE_COMMAND}” in the micro-terminal`
              }
              onClick={() => void toggleRootMode()}
            >
              {rootBusy ? 'Root…' : rootMode ? 'ROOT ON' : 'ROOT MODE'}
            </button>
            <button
              type="button"
              className="root-settings-toggle secondary"
              title="Root escalate command"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((o) => !o)}
            >
              ⚙
            </button>
          </div>
          {settingsOpen && (
            <div className="root-settings">
              <label htmlFor="escalate-cmd">Escalate command</label>
              <div className="root-settings-row">
                <input
                  id="escalate-cmd"
                  value={escalateCommand}
                  spellCheck={false}
                  placeholder={DEFAULT_ROOT_ESCALATE_COMMAND}
                  onChange={(e) => saveEscalate(e.target.value)}
                />
                <button
                  type="button"
                  className="secondary"
                  title={`Reset to default (${DEFAULT_ROOT_ESCALATE_COMMAND})`}
                  onClick={resetEscalate}
                >
                  Reset
                </button>
              </div>
              <p className="root-settings-hint">
                Default <code>{DEFAULT_ROOT_ESCALATE_COMMAND}</code> (editable).
                Enabling Root mode opens a shell PTY and runs this command —
                answer any prompts in the micro-terminal. Tree/SFTP still uses
                your login user; live-tail uses plain <code>sudo -- tail</code>{' '}
                while Root is on (passwordless / cached tickets like CLI). If an
                older install still has <code>sudo -i</code> saved, use{' '}
                <strong>Reset</strong> or edit the field.
              </p>
            </div>
          )}
          {rootError && <div className="root-mode-error">{rootError}</div>}
          {rootMode && (
            <div className="root-mode-banner">
              Root mode — micro-terminal escalate · elevated live-tail
            </div>
          )}
        </>
      )}

      <form className="tree-root-bar" onSubmit={onPathSubmit}>
        <button
          type="button"
          className="secondary"
          disabled={atFilesystemRoot || loading}
          title="List parent directory"
          onClick={goUp}
        >
          Up
        </button>
        <input
          value={pathDraft}
          onChange={(e) => setPathDraft(e.target.value)}
          spellCheck={false}
          aria-label="Tree root path"
          placeholder="/"
          title="Absolute remote path to list as tree root"
        />
        <button type="submit" className="secondary" disabled={loading}>
          Go
        </button>
      </form>
      <div className="tree-root-chips" role="group" aria-label="Quick roots">
        {QUICK_ROOTS.map((chip) => {
          const target = chip.path ?? normalizeAbsPath(homePath)
          const active =
            chip.id === 'home'
              ? atHome
              : normalizeAbsPath(treeRoot) === normalizeAbsPath(target)
          return (
            <button
              key={chip.id}
              type="button"
              className={`tree-root-chip${active ? ' active' : ''}`}
              disabled={loading}
              title={`List ${target}`}
              onClick={() => setRoot(target)}
            >
              {chip.label}
            </button>
          )
        })}
      </div>

      <div className="tree-filter">
        <input
          ref={filterInputRef}
          type="search"
          value={nameFilter}
          placeholder="Filter names… (*=wildcard)"
          spellCheck={false}
          aria-label="Filter remote file names (glob * wildcard)"
          title="Glob-style filter: * matches any characters (e.g. *.log)"
          onChange={(e) => setNameFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && nameFilter) {
              e.preventDefault()
              clearFilter()
            }
          }}
        />
        <label
          className="tree-sort"
          title="Sort listing (directories first). Modified = newest first; Last updated = oldest first (ls -lrt)."
        >
          <span className="tree-sort-label">Sort</span>
          <select
            value={sortMode}
            aria-label="Sort tree entries"
            onChange={(e) => onSortChange(e.target.value as TreeSortMode)}
          >
            <option value="name" title="Alphabetical">
              Name
            </option>
            <option value="mtime" title="Newest first (like ls -lt)">
              Modified
            </option>
            <option
              value="mtimeAsc"
              title="Oldest first (like ls -lrt / ll -tr)"
            >
              Last updated
            </option>
            <option value="size" title="Largest first">
              Size
            </option>
          </select>
        </label>
        {filterActive && (
          <button
            type="button"
            className="secondary"
            title="Clear name filter (Esc)"
            onClick={clearFilter}
          >
            Clear
          </button>
        )}
        <span className={`tree-filter-count${filterActive ? ' active' : ''}`}>
          {filterActive ? 'filtered' : `${entries.length}`}
        </span>
      </div>
      {transferHint && (
        <div className="tree-transfer-hint" title={transferHint}>
          {transferHint}
        </div>
      )}
      <div
        className={`tree${treeDropActive ? ' drop-target' : ''}`}
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDropTargetPath(treeRoot)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return
          if (dropTargetPath === treeRoot) setDropTargetPath(null)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDropTargetPath(null)
          if (e.dataTransfer.files?.length) {
            void startUpload(treeRoot, e.dataTransfer.files)
          }
        }}
      >
        {loading && <div className="tree-empty">Loading tree…</div>}
        {error && (
          <div className="tree-empty" style={{ color: 'var(--danger)' }}>
            {error}
            {/permission|denied|EACCES/i.test(error) && (
              <div className="tree-empty-hint">
                Path may need privileges
                {showRootModeUi
                  ? ' — enable Root mode for an escalate shell'
                  : ' — turn on Show Root mode in Settings for an escalate shell'}
                . SFTP still uses your login user.
              </div>
            )}
          </div>
        )}
        {!loading && !error && entries.length === 0 && (
          <div className="tree-empty">
            Empty directory. Drop local files here to upload.
          </div>
        )}
        {!loading &&
          !error &&
          entries.length > 0 &&
          shownRoot.length === 0 && (
            <div className="tree-empty">
              No names match “{nameFilter.trim()}”.{' '}
              <button type="button" className="secondary" onClick={clearFilter}>
                Clear filter
              </button>
            </div>
          )}
        {shownRoot.map((entry) => (
          <TreeNode
            key={entry.path}
            sessionId={sessionId}
            entry={entry}
            depth={0}
            selectedPath={selectedPath}
            revealPath={revealPath}
            nameFilter={nameFilter}
            sortMode={sortMode}
            refreshToken={refreshToken}
            dropTargetPath={dropTargetPath}
            renamingPath={renamingPath}
            onSelect={(e) => {
              setSelectedPath(e.path)
              setRevealPath(null)
            }}
            onOpenEdit={onOpenEdit}
            onOpenTail={onOpenTail}
            onDropUpload={(dir, files) => {
              void startUpload(dir, files)
            }}
            onRenameSubmit={onRenameSubmit}
            onRenameCancel={() => setRenamingPath(null)}
            contextMenu={contextMenu}
            setContextMenu={setContextMenu}
            setDropTargetPath={setDropTargetPath}
          />
        ))}
      </div>
      <PathBookmarks
        hostKey={hostKey}
        selectedPath={selectedPath}
        rootPath={treeRoot}
        onJump={jumpToPath}
      />
      {contextMenu && (
        <div
          className="tree-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {!(contextMenu.entry.isDirectory || contextMenu.entry.isSymlink) && (
            <>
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
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setRenamingPath(contextMenu.entry.path)
              setContextMenu(null)
            }}
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => {
              void startDownload(contextMenu.entry)
              setContextMenu(null)
            }}
          >
            Download…
          </button>
          {(contextMenu.entry.isDirectory || contextMenu.entry.isSymlink) && (
            <button
              type="button"
              onClick={() => {
                setTransferHint(
                  `Drop files onto “${contextMenu.entry.name}” to upload`
                )
                setContextMenu(null)
              }}
            >
              Upload into… (drop files)
            </button>
          )}
        </div>
      )}
    </div>
  )
}
