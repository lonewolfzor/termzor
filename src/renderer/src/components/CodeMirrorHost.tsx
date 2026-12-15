import { useEffect, useRef } from 'react'
import { EditorState, type Extension } from '@codemirror/state'
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab
} from '@codemirror/commands'
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting,
  foldGutter,
  foldKeymap
} from '@codemirror/language'
import { oneDark } from '@codemirror/theme-one-dark'
import { detectEditorLanguage } from '../lib/editor-language'

interface CodeMirrorHostProps {
  path: string
  value: string
  onChange: (value: string) => void
  readOnly?: boolean
}

export default function CodeMirrorHost({
  path,
  value,
  onChange,
  readOnly = false
}: CodeMirrorHostProps): JSX.Element {
  const parentRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  // Create / recreate editor when path (language) or readOnly changes
  useEffect(() => {
    if (!parentRef.current) return

    const lang = detectEditorLanguage(path)
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      history(),
      foldGutter(),
      bracketMatching(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      oneDark,
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        ...foldKeymap,
        indentWithTab
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current(update.state.doc.toString())
        }
      }),
      EditorView.theme({
        '&': {
          height: '100%',
          fontSize: '12px'
        },
        '.cm-scroller': {
          fontFamily:
            "SF Mono, JetBrains Mono, Fira Code, ui-monospace, Menlo, Consolas, monospace",
          lineHeight: '1.45'
        },
        '.cm-content': {
          caretColor: '#e8eef6'
        },
        '&.cm-focused': {
          outline: 'none'
        }
      }),
      EditorState.readOnly.of(readOnly)
    ]

    if (lang.extension) {
      extensions.push(lang.extension)
    }

    const state = EditorState.create({
      doc: value,
      extensions
    })

    const view = new EditorView({
      state,
      parent: parentRef.current
    })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
    // value intentionally omitted — external reloads handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, readOnly])

  // Sync external value (file load / reload) without resetting caret on every keystroke
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value }
    })
  }, [value])

  const lang = detectEditorLanguage(path)

  return (
    <div className="cm-host">
      <div className="cm-host-editor" ref={parentRef} aria-label={`Edit ${path}`} />
      <div className="cm-lang-badge" title="Detected language">
        {lang.label}
      </div>
    </div>
  )
}
