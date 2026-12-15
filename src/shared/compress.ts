/** Single-stream compression codecs we can decompress for viewing. */
export type CompressionCodec = 'gz' | 'bz2' | 'xz' | 'zst' | 'br'

const CODEC_BY_EXT: Record<string, CompressionCodec> = {
  gz: 'gz',
  gzip: 'gz',
  bz2: 'bz2',
  xz: 'xz',
  zst: 'zst',
  zstd: 'zst',
  br: 'br'
}

function basename(path: string): string {
  return path.split('/').pop() || path
}

/**
 * Detect a single-file compression codec from the path.
 * Multi-file archives (`.tar.gz`, `.tgz`, `.tar.bz2`, …) return null.
 */
export function getCompressionCodec(path: string): CompressionCodec | null {
  const name = basename(path).toLowerCase()
  if (
    name.endsWith('.tar.gz') ||
    name.endsWith('.tar.gzip') ||
    name.endsWith('.tgz') ||
    name.endsWith('.tar.bz2') ||
    name.endsWith('.tbz2') ||
    name.endsWith('.tar.xz') ||
    name.endsWith('.txz') ||
    name.endsWith('.tar.zst') ||
    name.endsWith('.tar.zstd')
  ) {
    return null
  }

  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  return CODEC_BY_EXT[ext] ?? null
}

export function isCompressedPath(path: string): boolean {
  return getCompressionCodec(path) != null
}

/** Strip one known compression suffix (e.g. `app.log.gz` → `app.log`). */
export function stripCompressionExtension(path: string): string {
  if (!getCompressionCodec(path)) return path
  const name = basename(path)
  const lower = name.toLowerCase()
  const suffixes = ['.gzip', '.zstd', '.gz', '.bz2', '.xz', '.zst', '.br']
  for (const suffix of suffixes) {
    if (lower.endsWith(suffix)) {
      const stripped = name.slice(0, name.length - suffix.length)
      const dir = path.slice(0, path.length - name.length)
      return dir + stripped
    }
  }
  return path
}
