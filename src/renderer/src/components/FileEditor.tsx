import { useEffect, useState } from 'react'
import { MAX_EDIT_BYTES } from '../../../shared/file-limits'
import { detectEditorLanguage } from '../lib/editor-language'
import CodeMirrorHost from './CodeMirrorHost'

interface FileEditorProps {
  sessionId: string
  path: string
  active: boolean
  onDirtyChange?: (dirty: boolean) => void
  onLiveTail?: () => void
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${(n / (1024 * 1024)).toFixed(1)} MiB`
}

export default function FileEditor({
  sessionId,
  path,
  active,
  onDirtyChange,
  onLiveTail
}: FileEditorProps): JSX.Element {
  const [content, setContent] = useState('')
  const [baseline, setBaseline] = useState('')
  const [size, setSize] = useState(0)
  const [status, setStatus] = useState('Loading…')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [ready, setReady] = useState(false)
  const dirty = content !== baseline
  const language = detectEditorLanguage(path)

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    let cancelled = false
    setStatus('Loading…')
    setError(null)
    setContent('')
    setBaseline('')
    setReady(false)
    void window.termzor
      .openRemoteFile(sessionId, path)
      .then((file) => {
        if (cancelled) return
        setContent(file.content)
        setBaseline(file.content)
        setSize(file.size)
        setStatus(`Loaded · ${formatBytes(file.size)}`)
        setReady(true)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
        setStatus('Failed to open')
        setReady(false)
      })
    return () => {
      cancelled = true
    }
  }, [sessionId, path])

  const save = async (): Promise<void> => {
    if (!dirty || saving || error) return
    setSaving(true)
    setStatus('Saving…')
    try {
      const result = await window.termzor.saveRemoteFile(
        sessionId,
        path,
        content
      )
      setBaseline(content)
      setSize(result.bytesWritten)
      setStatus(`Saved · ${formatBytes(result.bytesWritten)}`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, dirty, saving, content, error, sessionId, path])

  return (
    <div className="file-editor">
      <div className="log-toolbar">
        <span className="path" title={path}>
          {path}
        </span>
        <span className={dirty ? 'editor-dirty-status' : undefined}>
          {error ? status : dirty ? `Unsaved · ${status}` : status}
        </span>
        <span className="editor-lang" title="Syntax mode">
          {language.label}
        </span>
        <div className="log-toolbar-right">
          <span className="editor-limit" title="Edit size limit">
            max {formatBytes(MAX_EDIT_BYTES)}
          </span>
          {onLiveTail && (
            <button type="button" className="secondary" onClick={onLiveTail}>
              Live tail
            </button>
          )}
          <button
            type="button"
            disabled={!dirty || saving || Boolean(error)}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
      {error ? (
        <div className="editor-error">
          <p>{error}</p>
          {onLiveTail && (
            <button type="button" className="secondary" onClick={onLiveTail}>
              Open as live tail instead
            </button>
          )}
        </div>
      ) : ready ? (
        <CodeMirrorHost path={path} value={content} onChange={setContent} />
      ) : (
        <div className="editor-loading">Loading…</div>
      )}
    </div>
  )
}
