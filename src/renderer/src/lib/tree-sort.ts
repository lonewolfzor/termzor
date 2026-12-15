import type { RemoteDirEntry } from '../../../shared/types'

/** `mtime` = newest first; `mtimeAsc` = oldest first (like `ls -lrt`). */
export type TreeSortMode = 'name' | 'mtime' | 'mtimeAsc' | 'size'

const STORAGE_KEY = 'termzor.treeSort.v1'
export const DEFAULT_TREE_SORT: TreeSortMode = 'name'

export function loadTreeSortMode(): TreeSortMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (
      raw === 'name' ||
      raw === 'mtime' ||
      raw === 'mtimeAsc' ||
      raw === 'size'
    ) {
      return raw
    }
  } catch {
    // ignore
  }
  return DEFAULT_TREE_SORT
}

export function saveTreeSortMode(mode: TreeSortMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // ignore
  }
}

/** Directories first, then apply the chosen key; name is the tie-breaker. */
export function sortRemoteEntries(
  entries: RemoteDirEntry[],
  mode: TreeSortMode
): RemoteDirEntry[] {
  const next = [...entries]
  next.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    if (mode === 'mtime') {
      // Newest first (like `ls -lt`).
      const d = (b.modifyTime || 0) - (a.modifyTime || 0)
      if (d !== 0) return d
    } else if (mode === 'mtimeAsc') {
      // Oldest first (like `ls -lrt` / `ll -tr`).
      const d = (a.modifyTime || 0) - (b.modifyTime || 0)
      if (d !== 0) return d
    } else if (mode === 'size') {
      const d = (b.size || 0) - (a.size || 0)
      if (d !== 0) return d
    }
    return a.name.localeCompare(b.name)
  })
  return next
}
