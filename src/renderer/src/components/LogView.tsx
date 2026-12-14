import { useEffect, useRef, useState } from 'react'

interface LogViewProps {
  sessionId: string
  path: string
  active: boolean
}

export default function LogView({
  sessionId,
  path,
  active
}: LogViewProps): JSX.Element {
  const [text, setText] = useState('')
  const [status, setStatus] = useState('starting tail…')
  const [follow, setFollow] = useState(true)
  const bodyRef = useRef<HTMLPreElement>(null)
  const tailIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    setText('')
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
      setText((prev) => {
        const next = prev + event.data
        // Cap in-memory buffer to keep the renderer responsive
        if (next.length > 2_000_000) return next.slice(next.length - 1_500_000)
        return next
      })
    })

    const offEnded = window.termzor.onTailEnded((event) => {
      if (event.sessionId !== sessionId) return
      if (tailIdRef.current && event.tailId !== tailIdRef.current) return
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
      if (tailIdRef.current) {
        void window.termzor.stopTail(sessionId, tailIdRef.current)
        tailIdRef.current = null
      }
    }
  }, [sessionId, path, active])

  useEffect(() => {
    if (!follow || !bodyRef.current) return
    bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [text, follow])

  return (
    <div className="log-view">
      <div className="log-toolbar">
        <span className="path" title={path}>
          {path}
        </span>
        <span>{status}</span>
        <label style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <input
            type="checkbox"
            checked={follow}
            onChange={(e) => setFollow(e.target.checked)}
          />
          Follow
        </label>
      </div>
      <pre className="log-body" ref={bodyRef}>
        {text || ' '}
      </pre>
    </div>
  )
}
