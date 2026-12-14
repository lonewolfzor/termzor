export type HighlightKind = 'error' | 'warn' | 'info' | 'debug' | 'custom'

export interface HighlightRule {
  /** Display / match token (case-insensitive word match). */
  keyword: string
  kind: HighlightKind
}

/** Built-in log-level tokens. WARNING maps to the same style as WARN. */
export const DEFAULT_LEVEL_RULES: HighlightRule[] = [
  { keyword: 'ERROR', kind: 'error' },
  { keyword: 'WARN', kind: 'warn' },
  { keyword: 'WARNING', kind: 'warn' },
  { keyword: 'INFO', kind: 'info' },
  { keyword: 'DEBUG', kind: 'debug' }
]

const CUSTOM_STORAGE_KEY = 'termzor.logHighlight.custom'

export function loadCustomKeywords(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STORAGE_KEY)
    if (!raw) return []
    return raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

export function saveCustomKeywords(keywords: string[]): void {
  try {
    localStorage.setItem(CUSTOM_STORAGE_KEY, keywords.join(', '))
  } catch {
    // ignore quota / private mode
  }
}

export function buildRules(customKeywords: string[]): HighlightRule[] {
  const customs = customKeywords
    .map((k) => k.trim())
    .filter(Boolean)
    .filter(
      (k) =>
        !DEFAULT_LEVEL_RULES.some(
          (r) => r.keyword.toLowerCase() === k.toLowerCase()
        )
    )
    .map((keyword) => ({ keyword, kind: 'custom' as const }))
  return [...DEFAULT_LEVEL_RULES, ...customs]
}

export interface HighlightSegment {
  text: string
  kind?: HighlightKind
}

/**
 * Split a single log line into plain / highlighted segments.
 * Matching is case-insensitive and prefers longer keywords first.
 */
export function highlightLine(
  line: string,
  rules: HighlightRule[]
): HighlightSegment[] {
  if (!line || rules.length === 0) return [{ text: line }]

  const sorted = [...rules].sort(
    (a, b) => b.keyword.length - a.keyword.length
  )
  const pattern = sorted
    .map((r) => escapeRegExp(r.keyword))
    .join('|')
  if (!pattern) return [{ text: line }]

  const re = new RegExp(`\\b(?:${pattern})\\b`, 'gi')
  const kindByLower = new Map(
    sorted.map((r) => [r.keyword.toLowerCase(), r.kind])
  )

  const segments: HighlightSegment[] = []
  let last = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(line)) !== null) {
    if (match.index > last) {
      segments.push({ text: line.slice(last, match.index) })
    }
    const token = match[0]
    segments.push({
      text: token,
      kind: kindByLower.get(token.toLowerCase())
    })
    last = match.index + token.length
  }
  if (last < line.length) {
    segments.push({ text: line.slice(last) })
  }
  return segments.length > 0 ? segments : [{ text: line }]
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
