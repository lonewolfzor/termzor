import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'

interface MicroTerminalProps {
  sessionId: string | null
  forceOpen?: boolean
}

export default function MicroTerminal({
  sessionId,
  forceOpen = false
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
        cursor: '#3d9a6a'
      }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(hostRef.current)
    fit.fit()
    term.writeln('Auth prompts appear here. Type and press Enter.')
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
  }, [collapsed, sessionId])

  useEffect(() => {
    if (!sessionId) return
    const off = window.termzor.onTerminalData((event) => {
      if (event.sessionId !== sessionId) return
      termRef.current?.write(event.data)
      setCollapsed(false)
    })
    return off
  }, [sessionId])

  return (
    <div className={`micro-terminal-dock${collapsed ? ' collapsed' : ''}`}>
      <div className="micro-terminal-header">
        <span>Micro-terminal (auth only)</span>
        <button type="button" onClick={() => setCollapsed((c) => !c)}>
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
      </div>
      {!collapsed && <div className="micro-terminal-body" ref={hostRef} />}
    </div>
  )
}
