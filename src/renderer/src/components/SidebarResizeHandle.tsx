import { useEffect, useRef, useState } from 'react'
import {
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  clampSidebarWidth,
  saveSidebarWidth
} from '../lib/sidebar-width'

interface SidebarResizeHandleProps {
  width: number
  onWidthChange: (width: number) => void
}

/** Drag handle on the right edge of the file-tree column. */
export default function SidebarResizeHandle({
  width,
  onWidthChange
}: SidebarResizeHandleProps): JSX.Element {
  const [dragging, setDragging] = useState(false)
  const startXRef = useRef(0)
  const startWidthRef = useRef(width)
  const latestWidthRef = useRef(width)

  useEffect(() => {
    if (!dragging) return

    const onMove = (event: MouseEvent): void => {
      const next = clampSidebarWidth(
        startWidthRef.current + (event.clientX - startXRef.current)
      )
      latestWidthRef.current = next
      onWidthChange(next)
    }

    const onUp = (): void => {
      setDragging(false)
      saveSidebarWidth(latestWidthRef.current)
    }

    document.body.classList.add('sidebar-resizing')
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      document.body.classList.remove('sidebar-resizing')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [dragging, onWidthChange])

  return (
    <div
      className={`sidebar-resize-handle${dragging ? ' active' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize file tree"
      aria-valuenow={width}
      aria-valuemin={MIN_SIDEBAR_WIDTH}
      aria-valuemax={MAX_SIDEBAR_WIDTH}
      onMouseDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        startXRef.current = event.clientX
        startWidthRef.current = width
        latestWidthRef.current = width
        setDragging(true)
      }}
    />
  )
}
