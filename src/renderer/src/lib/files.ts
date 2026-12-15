import { stripCompressionExtension } from '../../../shared/compress'

/** Heuristic: prefer live-tail for common log filenames (incl. `*.log.gz`). */
export function isLikelyLogPath(path: string): boolean {
  const name =
    stripCompressionExtension(path).split('/').pop() ||
    path.split('/').pop() ||
    path
  return (
    /\.log(\.|$)/i.test(name) ||
    /\.(out|err)(\.|$)/i.test(name) ||
    /(^|[._-])log(\.|$)/i.test(name)
  )
}
