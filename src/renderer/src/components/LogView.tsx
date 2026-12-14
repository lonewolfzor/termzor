import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildRules,
  highlightLine,
  loadCustomKeywords,
  saveCustomKeywords,
} from '../lib/highlight'

interface LogViewProps {
  sessionId: string
  path: string
  active: boolean
}

const MAX_LINES = 8_000
const MAX_CHARS = 2_000_000

const LineRow = memo(function LineRow({
  line,
  rules
}: {
  line: string
  rules: ReturnType<typeof buildRules>
}): JSX.Element {
  const segments = highlightLine(line, rules)
  return (
    <div className="log-line">
      {segments.map((seg, i) =>
        seg.kind ? (
          <span key={i} className={`log-hl log-hl-${seg.kind}`}>
            {seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
      {line.length === 0 ? '\n' : null}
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
  const [customInput, setCustomInput] = useState(() =>
    loadCustomKeywords().join(', ')
  )
  const [customKeywords, setCustomKeywords] = useState<string[]>(() =>
    loadCustomKeywords()
  )
  const bodyRef = useRef<HTMLDivElement>(null)
  const tailIdRef = useRef<string | null>(null)
  const pendingRef = useRef('')
  const rafRef = useRef<number | null>(null)
  const incompleteRef = useRef('')

  const rules = useMemo(() => buildRules(customKeywords), [customKeywords])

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
      let next = prev.length === 0 ? parts : prev.concat(parts)
      if (next.length > MAX_LINES) {
        next = next.slice(next.length - MAX_LINES)
      }
      // Soft char cap: drop from the front in chunks if needed
      let chars = 0
      for (let i = next.length - 1; i >= 0; i--) {
        chars += next[i].length + 1
        if (chars > MAX_CHARS) {
          next = next.slice(i + 1)
          break
        }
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
      // Flush any buffered text including a trailing incomplete line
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

  const applyCustom = (): void => {
    const next = customInput
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    setCustomKeywords(next)
    saveCustomKeywords(next)
  }

  return (
    <div className="log-view">
      <div className="log-toolbar">
        <span className="path" title={path}>
          {path}
        </span>
        <span>{status}</span>
        <label className="log-custom">
          <span>Highlight</span>
          <input
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onBlur={applyCustom}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyCustom()
            }}
            placeholder="custom, keywords"
            spellCheck={false}
            title="Comma-separated custom keywords (plus ERROR/WARN/INFO/DEBUG)"
          />
        </label>
        <label className="log-follow">
          <input
            type="checkbox"
            checked={follow}
            onChange={(e) => setFollow(e.target.checked)}
          />
          Follow
        </label>
      </div>
      <div className="log-body" ref={bodyRef} role="log" aria-live="polite">
        {lines.length === 0 ? (
          <div className="log-line log-line-empty"> </div>
        ) : (
          lines.map((line, index) => (
            <LineRow key={index} line={line} rules={rules} />
          ))
        )}
      </div>
      <div className="log-legend" title="Built-in level colors">
        <span className="log-hl log-hl-error">ERROR</span>
        <span className="log-hl log-hl-warn">WARN</span>
        <span className="log-hl log-hl-info">INFO</span>
        <span className="log-hl log-hl-debug">DEBUG</span>
        <span className="log-hl log-hl-custom">custom</span>
      </div>
    </div>
  )
}
