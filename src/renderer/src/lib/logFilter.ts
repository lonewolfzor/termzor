import { globToRegExp, hasGlobWildcard, matchesGlob } from './glob'

export interface LogFilter {
  query: string
  regex: boolean
  caseSensitive: boolean
}

export interface CompiledFilter {
  active: boolean
  error: string | null
  test: (line: string) => boolean
}

export function compileLogFilter(filter: LogFilter): CompiledFilter {
  const query = filter.query
  if (!query.trim()) {
    return { active: false, error: null, test: () => true }
  }

  if (filter.regex) {
    try {
      const flags = filter.caseSensitive ? '' : 'i'
      const re = new RegExp(query, flags)
      return { active: true, error: null, test: (line) => re.test(line) }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid regex'
      return { active: true, error: message, test: () => false }
    }
  }

  // Glob-style: `*` is a wildcard unless Regex mode is on.
  if (hasGlobWildcard(query)) {
    try {
      const re = globToRegExp(query, { caseSensitive: filter.caseSensitive })
      return { active: true, error: null, test: (line) => re.test(line) }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid pattern'
      return { active: true, error: message, test: () => false }
    }
  }

  return {
    active: true,
    error: null,
    test: (line) => matchesGlob(line, query, filter.caseSensitive)
  }
}
