/** Normalize a remote absolute path (collapse //, strip trailing / except root). */
export function normalizeAbsPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return '/'
  let path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  path = path.replace(/\/+/g, '/')
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
  return path || '/'
}

export function isAbsolutePath(path: string): boolean {
  return path.trim().startsWith('/')
}

/** Parent directory, or null when already at `/`. */
export function parentPath(path: string): string | null {
  const normalized = normalizeAbsPath(path)
  if (normalized === '/') return null
  const idx = normalized.lastIndexOf('/')
  if (idx <= 0) return '/'
  return normalized.slice(0, idx) || '/'
}

export function isUnderPath(dirPath: string, targetPath: string): boolean {
  const dir = normalizeAbsPath(dirPath)
  const target = normalizeAbsPath(targetPath)
  if (dir === target) return true
  const prefix = dir.endsWith('/') ? dir : `${dir}/`
  return target.startsWith(prefix)
}

/**
 * Directory to list so `targetPath` is visible in the tree.
 * Files → parent; directories → themselves.
 */
export function listingRootForJump(
  targetPath: string,
  preferDirAsRoot: boolean
): string {
  const normalized = normalizeAbsPath(targetPath)
  if (normalized === '/') return '/'
  if (preferDirAsRoot) return normalized
  return parentPath(normalized) ?? '/'
}

/** Join a remote directory with a child name (POSIX). */
export function joinRemote(dir: string, name: string): string {
  const base = normalizeAbsPath(dir)
  const child = name.replace(/^\/+/, '').replace(/\/+$/, '')
  if (!child) return base
  if (base === '/') return `/${child}`
  return `${base}/${child}`
}

export function basenameRemote(path: string): string {
  const normalized = normalizeAbsPath(path)
  if (normalized === '/') return '/'
  const parts = normalized.split('/').filter(Boolean)
  return parts[parts.length - 1] || normalized
}
