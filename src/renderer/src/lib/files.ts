/** Heuristic: prefer live-tail for common log filenames. */
export function isLikelyLogPath(path: string): boolean {
  const name = path.split('/').pop() || path
  return (
    /\.log(\.|$)/i.test(name) ||
    /\.(out|err)(\.|$)/i.test(name) ||
    /(^|[._-])log(\.|$)/i.test(name)
  )
}
