/** Escape regex metacharacters (including `*`). */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Convert a glob-style pattern to a RegExp.
 * Only `*` is a wildcard (→ `.*`); everything else is literal.
 * Does not anchor — callers decide full-string vs substring via `^$` or `.test`.
 */
export function globToRegExpSource(pattern: string): string {
  // Split on * so only wildcards expand; escape each literal chunk.
  return pattern
    .split('*')
    .map((chunk) => escapeRegExp(chunk))
    .join('.*')
}

export function globToRegExp(
  pattern: string,
  opts?: { caseSensitive?: boolean; fullMatch?: boolean }
): RegExp {
  const flags = opts?.caseSensitive ? '' : 'i'
  const body = globToRegExpSource(pattern)
  const source = opts?.fullMatch ? `^${body}$` : body
  return new RegExp(source, flags)
}

/** True when the pattern contains at least one `*` wildcard. */
export function hasGlobWildcard(pattern: string): boolean {
  return pattern.includes('*')
}

/**
 * Match text against a glob-style pattern (`*` only).
 * Plain patterns (no `*`) behave like substring includes.
 * Patterns with `*` use glob semantics anywhere in the string.
 */
export function matchesGlob(
  text: string,
  pattern: string,
  caseSensitive = false
): boolean {
  const trimmed = pattern
  if (!trimmed) return true
  if (!hasGlobWildcard(trimmed)) {
    if (caseSensitive) return text.includes(trimmed)
    return text.toLowerCase().includes(trimmed.toLowerCase())
  }
  try {
    return globToRegExp(trimmed, { caseSensitive }).test(text)
  } catch {
    return false
  }
}
