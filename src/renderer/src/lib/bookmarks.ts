export interface PathBookmark {
  id: string
  path: string
  label: string
}

const STORAGE_KEY = 'termzor.bookmarks.v1'

type BookmarkStore = Record<string, PathBookmark[]>

function readStore(): BookmarkStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as BookmarkStore
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeStore(store: BookmarkStore): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // ignore
  }
}

export function loadBookmarks(hostKey: string): PathBookmark[] {
  const store = readStore()
  const list = store[hostKey]
  return Array.isArray(list) ? list : []
}

export function saveBookmarks(hostKey: string, bookmarks: PathBookmark[]): void {
  const store = readStore()
  store[hostKey] = bookmarks
  writeStore(store)
}

export function createBookmark(path: string, label?: string): PathBookmark {
  const trimmed = path.trim().replace(/\/+$/, '') || '/'
  const base = trimmed.split('/').filter(Boolean).pop() || trimmed
  return {
    id: `bm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    path: trimmed,
    label: (label || base).trim() || trimmed
  }
}
