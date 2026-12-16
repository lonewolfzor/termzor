import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent
} from 'react'
import {
  highlightLine,
  highlightStyle,
  lineMatchesRules,
  loadHighlightRules,
  saveHighlightRules,
  type HighlightRule
} from '../lib/highlight'
import { compileLogFilter, type LogFilter } from '../lib/logFilter'
import HighlightRulesMenu from './HighlightRulesMenu'
import { isCompressedPath } from '../../../shared/compress'

interface LogViewProps {
  sessionId: string
  path: string
  active: boolean
  /** When true, live-tail uses `sudo -- tail …` (Root mode; CLI-like sudo). */
  elevated?: boolean
}

const MAX_LINES = 8_000
const MAX_CHARS = 2_000_000
/** Distance from bottom (px) that still counts as “locked” follow. */
const STICK_BOTTOM_PX = 40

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

interface LogContextMenuState {
  x: number
  y: number
  /** Captured at open so clicking the menu cannot clear a text selection. */
  nativeText: string
  /** Highlighted-row indices at open (same copy model as ⌘/Ctrl+C). */
  selectedIndices: number[]
  /** Line under the cursor when the menu opened (fallback if nothing else). */
  lineIndex: number | null
}

const LineRow = memo(function LineRow({
  line,
  index,
  rules,
  matched,
  selected,
  onSelect,
  onCopy
}: {
  line: string
  index: number
  rules: HighlightRule[]
  matched: boolean
  selected: boolean
  onSelect: (index: number, event: ReactMouseEvent) => void
  onCopy: (index: number) => void
}): JSX.Element {
  const segments = highlightLine(line, rules)
  return (
    <div
      className={`log-line${matched ? ' matched' : ''}${selected ? ' selected' : ''}`}
      data-line-index={index}
      onClick={(e) => {
        if (!matched) return
        onSelect(index, e)
      }}
      role={matched ? 'option' : undefined}
      aria-selected={matched ? selected : undefined}
      title={
        matched
          ? 'Click to select · Copy, right-click, or ⌘/Ctrl+C'
          : 'Select text or right-click to copy'
      }
    >
      <div className="log-line-text">
        {segments.map((seg, i) =>
          seg.color ? (
            <span key={i} className="log-hl" style={highlightStyle(seg.color)}>
              {seg.text}
            </span>
          ) : (
            <span key={i}>{seg.text}</span>
          )
        )}
        {line.length === 0 ? '\n' : null}
      </div>
      {matched && (
        <button
          type="button"
          className="log-line-copy"
          title="Copy this line"
          onClick={(e) => {
            e.stopPropagation()
            onCopy(index)
          }}
        >
          Copy
        </button>
      )}
    </div>
  )
})

export default function LogView({
  sessionId,
  path,
  active,
  elevated = false
}: LogViewProps): JSX.Element {
  const [lines, setLines] = useState<string[]>([])
  const [status, setStatus] = useState('starting tail…')
  const [follow, setFollow] = useState(true)
  const [rules, setRules] = useState<HighlightRule[]>(() => loadHighlightRules())
  const [menuOpen, setMenuOpen] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const [copyFlash, setCopyFlash] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<LogContextMenuState | null>(
    null
  )
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState<LogFilter>({
    query: '',
    regex: false,
    caseSensitive: false
  })
  const bodyRef = useRef<HTMLDivElement>(null)
  const filterInputRef = useRef<HTMLInputElement>(null)
  const tailIdRef = useRef<string | null>(null)
  const pendingRef = useRef('')
  const rafRef = useRef<number | null>(null)
  const incompleteRef = useRef('')
  const lastClickedRef = useRef<number | null>(null)
  const selectedRef = useRef(selected)
  const linesRef = useRef(lines)
  const followRef = useRef(follow)
  /** Skip stick-to-bottom updates while we programmatically scroll. */
  const ignoreScrollRef = useRef(false)
  selectedRef.current = selected
  linesRef.current = lines
  followRef.current = follow

  const isNearBottom = (el: HTMLElement): boolean =>
    el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_BOTTOM_PX

  const syncFollowFromScroll = (): void => {
    if (ignoreScrollRef.current) return
    const el = bodyRef.current
    if (!el) return
    const near = isNearBottom(el)
    if (near !== followRef.current) setFollow(near)
  }

  const activeRules = useMemo(
    () => rules.filter((r) => r.enabled && r.keyword.trim()),
    [rules]
  )

  const matchFlags = useMemo(
    () => lines.map((line) => lineMatchesRules(line, activeRules)),
    [lines, activeRules]
  )

  const compiledFilter = useMemo(() => compileLogFilter(filter), [filter])

  const visibleIndices = useMemo(() => {
    if (!compiledFilter.active) {
      return lines.map((_, index) => index)
    }
    return lines.reduce<number[]>((acc, line, index) => {
      if (compiledFilter.test(line)) acc.push(index)
      return acc
    }, [])
  }, [lines, compiledFilter])

  const filterActive = compiledFilter.active
  const visibleCount = visibleIndices.length

  const onRulesChange = (next: HighlightRule[]): void => {
    setRules(next)
    saveHighlightRules(next)
  }

  const clearFilter = (): void => {
    setFilter({ query: '', regex: false, caseSensitive: false })
    filterInputRef.current?.focus()
  }

  const flash = (message: string): void => {
    setCopyFlash(message)
    window.setTimeout(() => setCopyFlash(null), 1200)
  }

  const copyIndices = async (indices: number[]): Promise<void> => {
    const unique = [...new Set(indices)].sort((a, b) => a - b)
    const text = unique
      .map((i) => linesRef.current[i])
      .filter((line): line is string => typeof line === 'string')
      .join('\n')
    if (!text) return
    const ok = await writeClipboard(text)
    flash(ok ? `Copied ${unique.length} line${unique.length === 1 ? '' : 's'}` : 'Copy failed')
  }

  /** Same priority as ⌘/Ctrl+C: native text selection, else highlighted rows, else line under cursor. */
  const copyFromContext = async (menu: LogContextMenuState): Promise<void> => {
    if (menu.nativeText.length > 0) {
      const ok = await writeClipboard(menu.nativeText)
      flash(ok ? 'Copied selection' : 'Copy failed')
      return
    }
    if (menu.selectedIndices.length > 0) {
      await copyIndices(menu.selectedIndices)
      return
    }
    if (menu.lineIndex != null) {
      await copyIndices([menu.lineIndex])
    }
  }

  const openLogContextMenu = (event: ReactMouseEvent): void => {
    event.preventDefault()
    const row = (event.target as HTMLElement | null)?.closest?.(
      '[data-line-index]'
    )
    const raw = row?.getAttribute('data-line-index')
    const parsed = raw != null ? Number(raw) : NaN
    const lineIndex = Number.isFinite(parsed) ? parsed : null
    const nativeText = window.getSelection()?.toString() ?? ''
    const selectedIndices = [...selectedRef.current]
    if (!nativeText && selectedIndices.length === 0 && lineIndex == null) return
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      nativeText,
      selectedIndices,
      lineIndex
    })
  }

  const snippetForSave = (): { text: string; label: string } | null => {
    const sel = selectedRef.current
    if (sel.size > 0) {
      const unique = [...sel].sort((a, b) => a - b)
      const text = unique
        .map((i) => linesRef.current[i])
        .filter((line): line is string => typeof line === 'string')
        .join('\n')
      if (text) {
        return {
          text: text.endsWith('\n') ? text : `${text}\n`,
          label: `${unique.length} selected line${unique.length === 1 ? '' : 's'}`
        }
      }
    }
    const native = window.getSelection()?.toString()
    if (native && native.trim()) {
      return {
        text: native.endsWith('\n') ? native : `${native}\n`,
        label: 'selection'
      }
    }
    // When filtering, export what's on screen (matching lines), not the full buffer.
    if (compiledFilter.active && !compiledFilter.error) {
      const filtered = visibleIndices
        .map((i) => linesRef.current[i])
        .filter((line): line is string => typeof line === 'string')
      if (filtered.length === 0) return null
      const text = filtered.join('\n')
      return {
        text: text.endsWith('\n') ? text : `${text}\n`,
        label: `${filtered.length} filtered line${filtered.length === 1 ? '' : 's'}`
      }
    }
    const all = linesRef.current.join('\n')
    if (!all) return null
    return {
      text: all.endsWith('\n') ? all : `${all}\n`,
      label: `${linesRef.current.length} buffered line${linesRef.current.length === 1 ? '' : 's'}`
    }
  }

  const defaultSaveName = (): string => {
    const base = path.split('/').filter(Boolean).pop() || 'log'
    const safe = base.replace(/[^\w.-]+/g, '_')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    return `${safe}-${stamp}.log`
  }

  const saveToDisk = async (): Promise<void> => {
    const snippet = snippetForSave()
    if (!snippet || saving) return
    setSaving(true)
    try {
      const result = await window.termzor.saveLocalFile(
        defaultSaveName(),
        snippet.text
      )
      if (result.canceled) {
        flash('Save canceled')
      } else {
        flash(`Saved ${snippet.label}`)
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const onSelectLine = (index: number, event: ReactMouseEvent): void => {
    setFollow(false)
    const visible = new Set(visibleIndices)
    setSelected((prev) => {
      const next = new Set(prev)
      if (event.shiftKey && lastClickedRef.current != null) {
        const from = Math.min(lastClickedRef.current, index)
        const to = Math.max(lastClickedRef.current, index)
        if (!(event.metaKey || event.ctrlKey)) next.clear()
        for (let i = from; i <= to; i++) {
          if (matchFlags[i] && visible.has(i)) next.add(i)
        }
      } else if (event.metaKey || event.ctrlKey) {
        if (next.has(index)) next.delete(index)
        else next.add(index)
      } else {
        next.clear()
        next.add(index)
      }
      return next
    })
    lastClickedRef.current = index
  }

  const flushPending = (): void => {
    rafRef.current = null
    const chunk = pendingRef.current
    if (!chunk) return
    pendingRef.current = ''

    const combined = incompleteRef.current + chunk
    const parts = combined.split('\n')
    incompleteRef.current = parts.pop() ?? ''

    if (parts.length === 0) return

    setLines((prev) => {
      const grown = prev.length === 0 ? parts : prev.concat(parts)
      let next = grown
      if (next.length > MAX_LINES) {
        next = next.slice(next.length - MAX_LINES)
      }
      let chars = 0
      for (let i = next.length - 1; i >= 0; i--) {
        chars += next[i].length + 1
        if (chars > MAX_CHARS) {
          next = next.slice(i + 1)
          break
        }
      }
      if (next.length < grown.length) {
        // Buffer trimmed from the front — selection indices are stale.
        queueMicrotask(() => {
          setSelected((sel) => (sel.size === 0 ? sel : new Set()))
          lastClickedRef.current = null
        })
      }
      return next
    })
  }

  const queueChunk = (data: string): void => {
    pendingRef.current += data
    if (rafRef.current == null) {
      rafRef.current = requestAnimationFrame(flushPending)
    }
  }

  useEffect(() => {
    if (!active) return
    let cancelled = false
    setLines([])
    setSelected(new Set())
    setFollow(true)
    lastClickedRef.current = null
    incompleteRef.current = ''
    pendingRef.current = ''
    setStatus('starting tail…')

    void window.termzor
      .startTail(sessionId, path, { elevated })
      .then(({ tailId }) => {
        if (cancelled) {
          void window.termzor.stopTail(sessionId, tailId)
          return
        }
        tailIdRef.current = tailId
        setStatus(
          isCompressedPath(path)
            ? 'decompressed view (static temp) · not following'
            : elevated
              ? 'following · sudo -- tail -n 2000 -F (root mode)'
              : 'following · tail -n 2000 -F'
        )
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err)
          setStatus(
            elevated
              ? `${msg} — if sudo needs a password, finish escalate in the micro-terminal (Root mode), then reopen the tab`
              : msg
          )
        }
      })

    const offChunk = window.termzor.onTailChunk((event) => {
      if (event.sessionId !== sessionId) return
      if (tailIdRef.current && event.tailId !== tailIdRef.current) return
      if (event.path !== path) return
      queueChunk(event.data)
    })

    const offEnded = window.termzor.onTailEnded((event) => {
      if (event.sessionId !== sessionId) return
      if (tailIdRef.current && event.tailId !== tailIdRef.current) return
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current)
        flushPending()
      }
      if (incompleteRef.current) {
        const leftover = incompleteRef.current
        incompleteRef.current = ''
        setLines((prev) => [...prev, leftover])
      }
      setStatus(
        event.error
          ? `ended: ${event.error}`
          : `ended (code ${event.code ?? '—'})`
      )
    })

    return () => {
      cancelled = true
      offChunk()
      offEnded()
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      pendingRef.current = ''
      incompleteRef.current = ''
      if (tailIdRef.current) {
        void window.termzor.stopTail(sessionId, tailIdRef.current)
        tailIdRef.current = null
      }
    }
  }, [sessionId, path, active, elevated])

  useEffect(() => {
    if (!follow || !bodyRef.current) return
    const el = bodyRef.current
    ignoreScrollRef.current = true
    el.scrollTop = el.scrollHeight
    // Let the browser deliver the programmatic scroll event, then resume.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ignoreScrollRef.current = false
      })
    })
  }, [lines, follow, visibleCount])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'c') {
        return
      }
      const sel = selectedRef.current
      if (sel.size === 0) return
      // Prefer our selection over native when highlighted lines are selected
      const native = window.getSelection()?.toString()
      if (native && native.length > 0) return
      event.preventDefault()
      void copyIndices([...sel])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!contextMenu) return
    const close = (): void => setContextMenu(null)
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextMenu])

  const selectedCount = selected.size
  const saveDisabled =
    saving ||
    lines.length === 0 ||
    (filterActive && !compiledFilter.error && visibleCount === 0)

  return (
    <div className="log-view">
      <div className="log-toolbar">
        <span className="path" title={path}>
          {path}
        </span>
        <span>{status}</span>
        <div className="log-toolbar-right">
          {selectedCount > 0 && (
            <button
              type="button"
              className="secondary log-copy-selected"
              onClick={() => void copyIndices([...selected])}
            >
              Copy {selectedCount} selected
            </button>
          )}
          <button
            type="button"
            className="secondary"
            disabled={saveDisabled}
            title={
              selectedCount > 0
                ? `Save ${selectedCount} selected line${selectedCount === 1 ? '' : 's'} to disk`
                : filterActive
                  ? 'Save filtered lines to a local file'
                  : 'Save buffer (or text selection) to a local file'
            }
            onClick={() => void saveToDisk()}
          >
            {saving ? 'Saving…' : 'Save to disk'}
          </button>
          {copyFlash && <span className="log-copy-flash">{copyFlash}</span>}
          <HighlightRulesMenu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            rules={rules}
            onChange={onRulesChange}
          />
          <label className="log-follow">
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => setFollow(e.target.checked)}
            />
            Follow
          </label>
        </div>
      </div>
      <div className="log-filter">
        <label className="log-filter-field">
          <span className="log-filter-label">Filter</span>
          <input
            ref={filterInputRef}
            type="search"
            value={filter.query}
            placeholder={
              filter.regex
                ? 'Regular expression…'
                : 'Show matching lines… (*=wildcard)'
            }
            spellCheck={false}
            title={
              filter.regex
                ? 'JavaScript regular expression'
                : 'Plain text or glob: * matches any characters'
            }
            aria-invalid={compiledFilter.error ? true : undefined}
            onChange={(e) =>
              setFilter((prev) => ({ ...prev, query: e.target.value }))
            }
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                clearFilter()
              }
            }}
          />
        </label>
        <label className="log-filter-toggle" title="Treat filter as a regular expression">
          <input
            type="checkbox"
            checked={filter.regex}
            onChange={(e) =>
              setFilter((prev) => ({ ...prev, regex: e.target.checked }))
            }
          />
          Regex
        </label>
        <label className="log-filter-toggle" title="Match exact letter case">
          <input
            type="checkbox"
            checked={filter.caseSensitive}
            onChange={(e) =>
              setFilter((prev) => ({
                ...prev,
                caseSensitive: e.target.checked
              }))
            }
          />
          Aa
        </label>
        <button
          type="button"
          className="secondary"
          disabled={!filter.query && !filter.regex && !filter.caseSensitive}
          title="Clear filter (Esc)"
          onClick={clearFilter}
        >
          Clear
        </button>
        <span
          className={`log-filter-count${compiledFilter.error ? ' error' : ''}${filterActive && !compiledFilter.error ? ' active' : ''}`}
          title={compiledFilter.error ?? undefined}
        >
          {compiledFilter.error
            ? 'Invalid regex'
            : filterActive
              ? `${visibleCount} / ${lines.length}`
              : `${lines.length} lines`}
        </span>
      </div>
      <div
        className="log-body"
        ref={bodyRef}
        role="log"
        aria-live="polite"
        aria-multiselectable="true"
        onScroll={syncFollowFromScroll}
        onContextMenu={openLogContextMenu}
      >
        {lines.length === 0 ? (
          <div className="log-line log-line-empty"> </div>
        ) : filterActive && visibleCount === 0 ? (
          <div className="log-filter-empty">
            {compiledFilter.error
              ? 'Fix the regex to filter lines.'
              : 'No matching lines.'}{' '}
            <button type="button" className="secondary" onClick={clearFilter}>
              Clear filter
            </button>
          </div>
        ) : (
          visibleIndices.map((index) => (
            <LineRow
              key={index}
              index={index}
              line={lines[index]}
              rules={activeRules}
              matched={matchFlags[index]}
              selected={selected.has(index)}
              onSelect={onSelectLine}
              onCopy={(i) => void copyIndices([i])}
            />
          ))
        )}
      </div>
      {contextMenu && (
        <div
          className="app-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const menu = contextMenu
              setContextMenu(null)
              void copyFromContext(menu)
            }}
          >
            Copy
          </button>
        </div>
      )}
    </div>
  )
}
