import { useEffect, useId, useRef, useState } from 'react'
import {
  createRule,
  HIGHLIGHT_COLOR_PALETTE,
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
  const [colorPickerRuleId, setColorPickerRuleId] = useState<string | null>(
    null
  )

  useEffect(() => {
    if (!open) {
      setColorPickerRuleId(null)
      return
    }
    const onDoc = (event: MouseEvent): void => {
      const target = event.target as Node
      if (panelRef.current && !panelRef.current.contains(target)) {
        onOpenChange(false)
      }
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        if (colorPickerRuleId) {
          setColorPickerRuleId(null)
          return
        }
        onOpenChange(false)
      }
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onOpenChange, colorPickerRuleId])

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
                  <th title="Plain word, or glob with *">Keyword</th>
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
                        placeholder="word or ERR*"
                        title="Use * as a wildcard (glob). Plain words keep word-boundary matching."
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
                      <RuleColorPicker
                        rule={rule}
                        open={colorPickerRuleId === rule.id}
                        onOpenChange={(next) =>
                          setColorPickerRuleId(next ? rule.id : null)
                        }
                        onChange={(color) => updateRule(rule.id, { color })}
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
            Word-boundary match. Pick a swatch or any custom color. Changes save
            automatically.
          </p>
        </div>
      )}
    </div>
  )
}

function RuleColorPicker({
  rule,
  open,
  onOpenChange,
  onChange
}: {
  rule: HighlightRule
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (color: string) => void
}): JSX.Element {
  const color = normalizeColor(rule.color)
  const labelId = useId()
  const inPalette = HIGHLIGHT_COLOR_PALETTE.some(
    (c) => c.toLowerCase() === color.toLowerCase()
  )

  return (
    <div className="hl-color-picker">
      <button
        type="button"
        className={`hl-color-swatch-trigger${open ? ' open' : ''}`}
        style={{ backgroundColor: color }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-labelledby={labelId}
        title={`${color} — choose color`}
        onClick={(e) => {
          e.stopPropagation()
          onOpenChange(!open)
        }}
      >
        <span id={labelId} className="sr-only">
          Color for {rule.keyword || 'rule'}
        </span>
      </button>

      {open && (
        <div
          className="hl-color-popover"
          role="dialog"
          aria-label={`Choose color for ${rule.keyword || 'rule'}`}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="hl-color-swatches" role="listbox" aria-label="Presets">
            {HIGHLIGHT_COLOR_PALETTE.map((swatch) => {
              const selected = swatch.toLowerCase() === color.toLowerCase()
              return (
                <button
                  key={swatch}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`hl-color-swatch${selected ? ' selected' : ''}`}
                  style={{ backgroundColor: swatch }}
                  title={swatch}
                  onClick={() => {
                    onChange(swatch)
                    onOpenChange(false)
                  }}
                />
              )
            })}
          </div>
          <div className="hl-color-custom">
            <label>
              <span>Custom</span>
              <input
                type="color"
                className="hl-color"
                value={color}
                onChange={(e) => onChange(e.target.value)}
                aria-label="Custom color"
              />
            </label>
            <code className={!inPalette ? 'custom' : undefined}>{color}</code>
          </div>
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
