export interface EditorTab {
  id: string
  title: string
  path: string
  kind: 'log' | 'edit'
  dirty?: boolean
}

interface TabStripProps {
  tabs: EditorTab[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
}

export default function TabStrip({
  tabs,
  activeId,
  onSelect,
  onClose
}: TabStripProps): JSX.Element {
  return (
    <div className="tab-strip" role="tablist">
      {tabs.map((tab) => (
        <div
          key={tab.id}
          className={`tab${tab.id === activeId ? ' active' : ''}`}
          role="tab"
          aria-selected={tab.id === activeId}
          onClick={() => onSelect(tab.id)}
        >
          <span className="tab-title" title={tab.path}>
            {tab.kind === 'log' ? 'tail · ' : ''}
            {tab.dirty ? '• ' : ''}
            {tab.title}
          </span>
          <button
            type="button"
            className="tab-close"
            aria-label={`Close ${tab.title}`}
            onClick={(e) => {
              e.stopPropagation()
              onClose(tab.id)
            }}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
