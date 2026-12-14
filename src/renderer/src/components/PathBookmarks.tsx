import { useEffect, useState } from 'react'
import {
  createBookmark,
  loadBookmarks,
  saveBookmarks,
  type PathBookmark
} from '../lib/bookmarks'

interface PathBookmarksProps {
  hostKey: string
  selectedPath: string | null
  rootPath: string
  onJump: (path: string) => void
}

export default function PathBookmarks({
  hostKey,
  selectedPath,
  rootPath,
  onJump
}: PathBookmarksProps): JSX.Element {
  const [bookmarks, setBookmarks] = useState<PathBookmark[]>(() =>
    loadBookmarks(hostKey)
  )
  const [draft, setDraft] = useState('')

  useEffect(() => {
    setBookmarks(loadBookmarks(hostKey))
    setDraft('')
  }, [hostKey])

  const persist = (next: PathBookmark[]): void => {
    setBookmarks(next)
    saveBookmarks(hostKey, next)
  }

  const addPath = (path: string): void => {
    const trimmed = path.trim()
    if (!trimmed) return
    const normalized = trimmed.replace(/\/+$/, '') || '/'
    if (bookmarks.some((b) => b.path === normalized)) return
    persist([...bookmarks, createBookmark(normalized)])
    setDraft('')
  }

  const remove = (id: string): void => {
    persist(bookmarks.filter((b) => b.id !== id))
  }

  return (
    <div className="bookmarks">
      <div className="bookmarks-header">
        <span>Shortcuts</span>
        <button
          type="button"
          className="secondary"
          disabled={!selectedPath}
          title={
            selectedPath
              ? `Bookmark ${selectedPath}`
              : 'Select a path in the tree first'
          }
          onClick={() => selectedPath && addPath(selectedPath)}
        >
          + Selected
        </button>
      </div>
      <ul className="bookmarks-list">
        {bookmarks.length === 0 && (
          <li className="bookmarks-empty">
            Bookmark common paths (e.g. logs). Click to jump the tree.
          </li>
        )}
        {bookmarks.map((bm) => (
          <li key={bm.id} className="bookmarks-item">
            <button
              type="button"
              className="bookmarks-jump"
              title={bm.path}
              onClick={() => onJump(bm.path)}
            >
              <span className="bookmarks-label">{bm.label}</span>
              <span className="bookmarks-path">{bm.path}</span>
            </button>
            <button
              type="button"
              className="bookmarks-remove"
              aria-label={`Remove ${bm.label}`}
              title="Remove"
              onClick={() => remove(bm.id)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        className="bookmarks-add"
        onSubmit={(e) => {
          e.preventDefault()
          addPath(draft || rootPath)
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="/path/to/bookmark"
          spellCheck={false}
        />
        <button type="submit" className="secondary" disabled={!draft.trim()}>
          Add
        </button>
      </form>
    </div>
  )
}
