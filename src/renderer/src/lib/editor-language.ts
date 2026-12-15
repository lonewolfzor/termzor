import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import { json } from '@codemirror/lang-json'
import { StreamLanguage } from '@codemirror/language'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { properties } from '@codemirror/legacy-modes/mode/properties'
import { c } from '@codemirror/legacy-modes/mode/clike'
import { spreadsheet } from '@codemirror/legacy-modes/mode/spreadsheet'
import type { Extension } from '@codemirror/state'
import { stripCompressionExtension } from '../../../shared/compress'

export type EditorLanguageId =
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'shell'
  | 'json'
  | 'ini'
  | 'c'
  | 'csv'
  | 'plain'

export interface EditorLanguageInfo {
  id: EditorLanguageId
  label: string
  extension: Extension | null
}

function basename(path: string): string {
  return path.split('/').pop() || path
}

export function detectEditorLanguage(path: string): EditorLanguageInfo {
  // `app.py.gz` → detect from the inner name after stripping compression.
  const name = basename(stripCompressionExtension(path))
  const lower = name.toLowerCase()
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''

  if (
    ext === 'ts' ||
    ext === 'tsx' ||
    ext === 'mts' ||
    ext === 'cts'
  ) {
    return {
      id: 'typescript',
      label: 'TypeScript',
      extension: javascript({ typescript: true, jsx: ext === 'tsx' })
    }
  }

  if (
    ext === 'js' ||
    ext === 'jsx' ||
    ext === 'mjs' ||
    ext === 'cjs'
  ) {
    return {
      id: 'javascript',
      label: 'JavaScript',
      extension: javascript({ jsx: ext === 'jsx' })
    }
  }

  if (ext === 'py' || ext === 'pyw') {
    return { id: 'python', label: 'Python', extension: python() }
  }

  if (
    ext === 'sh' ||
    ext === 'bash' ||
    ext === 'zsh' ||
    ext === 'ksh' ||
    lower === '.bashrc' ||
    lower === '.bash_profile' ||
    lower === '.profile' ||
    lower === '.zshrc'
  ) {
    return {
      id: 'shell',
      label: 'Shell',
      extension: StreamLanguage.define(shell)
    }
  }

  if (ext === 'json' || ext === 'jsonc') {
    return { id: 'json', label: 'JSON', extension: json() }
  }

  if (
    ext === 'env' ||
    ext === 'ini' ||
    ext === 'conf' ||
    ext === 'cfg' ||
    ext === 'properties' ||
    lower.endsWith('.env') ||
    lower.startsWith('.env')
  ) {
    return {
      id: 'ini',
      label: 'Config',
      extension: StreamLanguage.define(properties)
    }
  }

  if (ext === 'c' || ext === 'h') {
    return {
      id: 'c',
      label: 'C',
      extension: StreamLanguage.define(c)
    }
  }

  if (ext === 'csv' || ext === 'tsv') {
    return {
      id: 'csv',
      label: 'CSV',
      extension: StreamLanguage.define(spreadsheet)
    }
  }

  return { id: 'plain', label: 'Plain text', extension: null }
}
