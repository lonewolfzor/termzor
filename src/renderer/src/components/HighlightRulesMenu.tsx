import { useEffect, useRef } from 'react'
import {
  createRule,
  resetHighlightRules,
  type HighlightRule
} from '../lib/highlight'

interface HighlightRulesMenuProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  rules: HighlightRule[]
  onChange: (rules: HighlightRule[]) => void
}

export default function HighlightRulesMenu({
  open,
  onOpenChange,
  rules,
  onChange
}: HighlightRulesMenuProps): JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (event: MouseEvent): void => {
      const target = event.target as Node
      if (panelRef.current && !panelRef.current.contains(target)) {
        onOpenChange(false)
      }
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onOpenChange])

  const updateRule = (id: string, patch: Partial<HighlightRule>): void => {
    onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const removeRule = (id: string): void => {
    onChange(rules.filter((r) => r.id !== id))
  }

  const addRule = (): void => {
    onChange([...rules, createRule({ keyword: '' }, rules)])
  }

  const enabledCount = rules.filter((r) => r.enabled && r.keyword.trim()).length

  return (
    <div className="hl-menu" ref={panelRef}>
      <button
        type="button"
        className={`hl-menu-trigger${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => onOpenChange(!open)}
      >
        Highlight
        <span className="hl-menu-count">{enabledCount}</span>
        <span className="hl-menu-caret" aria-hidden>
          ▾
        </span>
      </button>

      {open && (
        <div className="hl-menu-panel" role="dialog" aria-label="Highlight rules">
          <div className="hl-menu-header">
            <strong>Highlight rules</strong>
            <div className="hl-menu-header-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => onChange(resetHighlightRules())}
                title="Restore built-in ERROR/WARN/INFO/DEBUG rules"
              >
                Reset
              </button>
              <button type="button" className="secondary" onClick={addRule}>
                Add rule
              </button>
            </div>
          </div>

          <div className="hl-table-wrap">
            <table className="hl-table">
              <thead>
                <tr>
                  <th title="Include in matching">On</th>
                  <th>Keyword</th>
                  <th title="Match exact case">Aa</th>
                  <th>Color</th>
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id} className={rule.enabled ? '' : 'disabled'}>
                    <td>
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) =>
                          updateRule(rule.id, { enabled: e.target.checked })
                        }
                        aria-label={`Enable ${rule.keyword || 'rule'}`}
                      />
                    </td>
                    <td>
                      <input
                        className="hl-keyword"
                        value={rule.keyword}
                        onChange={(e) =>
                          updateRule(rule.id, { keyword: e.target.value })
                        }
                        placeholder="word"
                        spellCheck={false}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={rule.caseSensitive}
                        onChange={(e) =>
                          updateRule(rule.id, {
                            caseSensitive: e.target.checked
                          })
                        }
                        aria-label="Case sensitive"
                        title="Case sensitive"
                      />
                    </td>
                    <td>
                      <input
                        type="color"
                        className="hl-color"
                        value={normalizeColor(rule.color)}
                        onChange={(e) =>
                          updateRule(rule.id, { color: e.target.value })
                        }
                        aria-label="Color"
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="hl-remove"
                        onClick={() => removeRule(rule.id)}
                        aria-label="Remove rule"
                        title="Remove"
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="hl-menu-hint">
            Word-boundary match. Built-ins ship enabled; uncheck or edit freely.
            Changes save automatically.
          </p>
        </div>
      )}
    </div>
  )
}

function normalizeColor(color: string): string {
  const cleaned = color.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned
  if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    return `#${cleaned
      .slice(1)
      .split('')
      .map((c) => c + c)
      .join('')}`
  }
  return '#b07ad6'
}
