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

  if (filter.caseSensitive) {
    return {
      active: true,
      error: null,
      test: (line) => line.includes(query)
    }
  }

  const needle = query.toLowerCase()
  return {
    active: true,
    error: null,
    test: (line) => line.toLowerCase().includes(needle)
  }
}
