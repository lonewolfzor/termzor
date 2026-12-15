import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'

interface MicroTerminalProps {
  sessionId: string | null
  forceOpen?: boolean
  /** auth = connect prompts; root = escalate shell from Root mode */
  mode?: 'auth' | 'root'
}

export default function MicroTerminal({
  sessionId,
  forceOpen = false,
  mode = 'auth'
}: MicroTerminalProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const [collapsed, setCollapsed] = useState(!forceOpen)

  useEffect(() => {
    if (forceOpen) setCollapsed(false)
  }, [forceOpen])

  useEffect(() => {
    if (!hostRef.current || collapsed) return

    const term = new Terminal({
      convertEol: true,
      fontFamily: 'SF Mono, JetBrains Mono, Fira Code, Menlo, monospace',
      fontSize: 12,
      theme: {
        background: '#0a0e13',
        foreground: '#e8eef6',
        cursor: mode === 'root' ? '#d96868' : '#3d9a6a'
      }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(hostRef.current)
    fit.fit()
    if (mode === 'root') {
      term.writeln(
        'Root mode shell — escalate command prompts appear here. Type password and Enter.'
      )
    } else {
      term.writeln('Auth prompts appear here. Type and press Enter.')
    }
    termRef.current = term
    fitRef.current = fit

    const onData = term.onData((data) => {
      if (sessionId) void window.termzor.writeTerminal(sessionId, data)
    })

    const onResize = (): void => {
      fit.fit()
      if (sessionId) {
        void window.termzor.resizeTerminal(sessionId, term.cols, term.rows)
      }
    }
    window.addEventListener('resize', onResize)

    return () => {
      window.removeEventListener('resize', onResize)
      onData.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [collapsed, sessionId, mode])

  useEffect(() => {
    if (!sessionId) return
    const off = window.termzor.onTerminalData((event) => {
      if (event.sessionId !== sessionId) return
      termRef.current?.write(event.data)
      setCollapsed(false)
    })
    return off
  }, [sessionId])

  const title =
    mode === 'root'
      ? 'Micro-terminal (root escalate)'
      : 'Micro-terminal (auth / shell)'

  return (
    <div
      className={`micro-terminal-dock${collapsed ? ' collapsed' : ''}${mode === 'root' ? ' root' : ''}`}
    >
      <div className="micro-terminal-header">
        <span>{title}</span>
        <button type="button" onClick={() => setCollapsed((c) => !c)}>
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
      </div>
      {!collapsed && <div className="micro-terminal-body" ref={hostRef} />}
    </div>
  )
}
