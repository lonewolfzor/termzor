import { escapeRegExp, globToRegExpSource, hasGlobWildcard } from './glob'

export interface HighlightRule {
  id: string
  keyword: string
  caseSensitive: boolean
  enabled: boolean
  /** Accent color (hex). Applied as text + translucent background. */
  color: string
}

export const DEFAULT_HIGHLIGHT_RULES: HighlightRule[] = [
  {
    id: 'lvl-error',
    keyword: 'ERROR',
    caseSensitive: false,
    enabled: true,
    color: '#ff6b6b'
  },
  {
    id: 'lvl-warn',
    keyword: 'WARN',
    caseSensitive: false,
    enabled: true,
    color: '#e6b84d'
  },
  {
    id: 'lvl-warning',
    keyword: 'WARNING',
    caseSensitive: false,
    enabled: true,
    color: '#e6b84d'
  },
  {
    id: 'lvl-info',
    keyword: 'INFO',
    caseSensitive: false,
    enabled: true,
    color: '#3d9a6a'
  },
  {
    id: 'lvl-debug',
    keyword: 'DEBUG',
    caseSensitive: false,
    enabled: true,
    color: '#6ea8d8'
  }
]

const STORAGE_KEY = 'termzor.logHighlight.rules.v2'
const LEGACY_CUSTOM_KEY = 'termzor.logHighlight.custom'

/** Preset swatches for the highlight rules color picker. */
export const HIGHLIGHT_COLOR_PALETTE = [
  '#ff6b6b',
  '#e6b84d',
  '#3d9a6a',
  '#6ea8d8',
  '#b07ad6',
  '#e07a5f',
  '#45b7a8',
  '#f2a65a'
] as const

const COLOR_PALETTE: readonly string[] = HIGHLIGHT_COLOR_PALETTE

export function nextRuleColor(existing: HighlightRule[]): string {
  const used = new Set(existing.map((r) => r.color.toLowerCase()))
  return COLOR_PALETTE.find((c) => !used.has(c.toLowerCase())) ?? COLOR_PALETTE[0]
}

export function createRule(
  partial?: Partial<Omit<HighlightRule, 'id'>>,
  existing: HighlightRule[] = []
): HighlightRule {
  return {
    id: `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    keyword: partial?.keyword ?? '',
    caseSensitive: partial?.caseSensitive ?? false,
    enabled: partial?.enabled ?? true,
    color: partial?.color ?? nextRuleColor(existing)
  }
}

function migrateLegacyCustoms(): HighlightRule[] | null {
  try {
    const raw = localStorage.getItem(LEGACY_CUSTOM_KEY)
    if (!raw) return null
    const customs = raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (customs.length === 0) return null
    const rules = [...DEFAULT_HIGHLIGHT_RULES]
    for (const keyword of customs) {
      if (
        rules.some((r) => r.keyword.toLowerCase() === keyword.toLowerCase())
      ) {
        continue
      }
      rules.push(
        createRule({ keyword, color: '#b07ad6' }, rules)
      )
    }
    return rules
  } catch {
    return null
  }
}

export function loadHighlightRules(): HighlightRule[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as HighlightRule[]
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((r) => ({
          id: String(r.id || createRule().id),
          keyword: String(r.keyword ?? ''),
          caseSensitive: Boolean(r.caseSensitive),
          enabled: r.enabled !== false,
          color: String(r.color || '#b07ad6')
        }))
      }
    }
  } catch {
    // fall through
  }
  const migrated = migrateLegacyCustoms()
  if (migrated) {
    saveHighlightRules(migrated)
    try {
      localStorage.removeItem(LEGACY_CUSTOM_KEY)
    } catch {
      // ignore
    }
    return migrated
  }
  return DEFAULT_HIGHLIGHT_RULES.map((r) => ({ ...r }))
}

export function saveHighlightRules(rules: HighlightRule[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rules))
  } catch {
    // ignore quota / private mode
  }
}

export function resetHighlightRules(): HighlightRule[] {
  const next = DEFAULT_HIGHLIGHT_RULES.map((r) => ({ ...r }))
  saveHighlightRules(next)
  return next
}

export interface HighlightSegment {
  text: string
  color?: string
}

/** True when any enabled rule matches the line (word-boundary). */
export function lineMatchesRules(
  line: string,
  rules: HighlightRule[]
): boolean {
  return highlightLine(line, rules).some((seg) => Boolean(seg.color))
}

interface MatchHit {
  start: number
  end: number
  color: string
  keywordLen: number
}

/**
 * Split a log line into plain / highlighted segments using active rules.
 * Longer matches win on overlap; first rule wins ties.
 */
export function highlightLine(
  line: string,
  rules: HighlightRule[]
): HighlightSegment[] {
  if (!line) return [{ text: line }]

  const active = rules.filter((r) => r.enabled && r.keyword.trim())
  if (active.length === 0) return [{ text: line }]

  const hits: MatchHit[] = []
  for (const rule of active) {
    const keyword = rule.keyword
    const flags = (rule.caseSensitive ? 'g' : 'gi') as string
    let re: RegExp
    try {
      // Plain keywords keep word-boundary matching; `*` uses glob-style wildcards.
      if (hasGlobWildcard(keyword)) {
        re = new RegExp(globToRegExpSource(keyword), flags)
      } else {
        re = new RegExp(`\\b${escapeRegExp(keyword)}\\b`, flags)
      }
    } catch {
      continue
    }
    let match: RegExpExecArray | null
    while ((match = re.exec(line)) !== null) {
      hits.push({
        start: match.index,
        end: match.index + match[0].length,
        color: rule.color,
        keywordLen: match[0].length
      })
      if (match[0].length === 0) {
        re.lastIndex += 1
      }
    }
  }

  if (hits.length === 0) return [{ text: line }]

  hits.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start
    return b.keywordLen - a.keywordLen
  })

  const chosen: MatchHit[] = []
  let cursor = 0
  for (const hit of hits) {
    if (hit.start < cursor) continue
    chosen.push(hit)
    cursor = hit.end
  }

  const segments: HighlightSegment[] = []
  let last = 0
  for (const hit of chosen) {
    if (hit.start > last) {
      segments.push({ text: line.slice(last, hit.start) })
    }
    segments.push({
      text: line.slice(hit.start, hit.end),
      color: hit.color
    })
    last = hit.end
  }
  if (last < line.length) {
    segments.push({ text: line.slice(last) })
  }
  return segments.length > 0 ? segments : [{ text: line }]
}

/** Inline style for a highlighted token. */
export function highlightStyle(color: string): {
  color: string
  backgroundColor: string
} {
  return {
    color,
    backgroundColor: hexToRgba(color, 0.22)
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '').trim()
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(176, 122, 214, ${alpha})`
  }
  const r = Number.parseInt(full.slice(0, 2), 16)
  const g = Number.parseInt(full.slice(2, 4), 16)
  const b = Number.parseInt(full.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
