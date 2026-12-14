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
import HighlightRulesMenu from './HighlightRulesMenu'

interface LogViewProps {
  sessionId: string
  path: string
  active: boolean
}

const MAX_LINES = 8_000
const MAX_CHARS = 2_000_000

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
      title={matched ? 'Click to select · use Copy or ⌘/Ctrl+C' : undefined}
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
  active
}: LogViewProps): JSX.Element {
  const [lines, setLines] = useState<string[]>([])
  const [status, setStatus] = useState('starting tail…')
  const [follow, setFollow] = useState(true)
  const [rules, setRules] = useState<HighlightRule[]>(() => loadHighlightRules())
  const [menuOpen, setMenuOpen] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const [copyFlash, setCopyFlash] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const tailIdRef = useRef<string | null>(null)
  const pendingRef = useRef('')
  const rafRef = useRef<number | null>(null)
  const incompleteRef = useRef('')
  const lastClickedRef = useRef<number | null>(null)
  const selectedRef = useRef(selected)
  const linesRef = useRef(lines)
  selectedRef.current = selected
  linesRef.current = lines

  const activeRules = useMemo(
    () => rules.filter((r) => r.enabled && r.keyword.trim()),
    [rules]
  )

  const matchFlags = useMemo(
    () => lines.map((line) => lineMatchesRules(line, activeRules)),
    [lines, activeRules]
  )

  const onRulesChange = (next: HighlightRule[]): void => {
    setRules(next)
    saveHighlightRules(next)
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
    setSelected((prev) => {
      const next = new Set(prev)
      if (event.shiftKey && lastClickedRef.current != null) {
        const from = Math.min(lastClickedRef.current, index)
        const to = Math.max(lastClickedRef.current, index)
        if (!(event.metaKey || event.ctrlKey)) next.clear()
        for (let i = from; i <= to; i++) {
          if (matchFlags[i]) next.add(i)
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
    lastClickedRef.current = null
    incompleteRef.current = ''
    pendingRef.current = ''
    setStatus('starting tail…')

    void window.termzor
      .startTail(sessionId, path)
      .then(({ tailId }) => {
        if (cancelled) {
          void window.termzor.stopTail(sessionId, tailId)
          return
        }
        tailIdRef.current = tailId
        setStatus('following · tail -n 2000 -F')
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setStatus(err instanceof Error ? err.message : String(err))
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
  }, [sessionId, path, active])

  useEffect(() => {
    if (!follow || !bodyRef.current) return
    bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [lines, follow])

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

  const selectedCount = selected.size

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
            disabled={saving || lines.length === 0}
            title={
              selectedCount > 0
                ? `Save ${selectedCount} selected line${selectedCount === 1 ? '' : 's'} to disk`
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
      <div
        className="log-body"
        ref={bodyRef}
        role="log"
        aria-live="polite"
        aria-multiselectable="true"
      >
        {lines.length === 0 ? (
          <div className="log-line log-line-empty"> </div>
        ) : (
          lines.map((line, index) => (
            <LineRow
              key={index}
              index={index}
              line={line}
              rules={activeRules}
              matched={matchFlags[index]}
              selected={selected.has(index)}
              onSelect={onSelectLine}
              onCopy={(i) => void copyIndices([i])}
            />
          ))
        )}
      </div>
    </div>
  )
}
