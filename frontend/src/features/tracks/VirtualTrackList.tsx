import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { useWindowVirtualizer } from '@tanstack/react-virtual'
import type { LibraryItem } from '@/shared/api/types'
import { TrackRow } from './TrackRow'

type RowProps = Omit<ComponentProps<typeof TrackRow>, 'track' | 'onPlay' | 'virtual' | 'index'>

/** Window-scrolled track list that only mounts the visible rows; libraries
 *  run to thousands of songs and a full DOM janks scrolling on phones. */
export function VirtualTrackList({
  items,
  onPlay,
  numbered = true,
  rowProps,
}: {
  items: LibraryItem[]
  onPlay: (index: number) => void
  numbered?: boolean
  rowProps?: (item: LibraryItem, index: number) => RowProps
}) {
  const list = useRef<HTMLOListElement>(null)
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const measure = () => {
      if (!list.current) return
      const top = list.current.getBoundingClientRect().top + window.scrollY
      setOffset((prev) => (Math.abs(prev - top) > 1 ? top : prev))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(document.body)
    return () => ro.disconnect()
  }, [])

  const v = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => 60,
    overscan: 10,
    scrollMargin: offset,
    getItemKey: (i) => {
      const it = items[i]
      return `${it.video_id}/${it.codec}/${it.bitrate}`
    },
  })

  return (
    <ol ref={list} className="track-list" style={{ position: 'relative', height: v.getTotalSize() }}>
      {v.getVirtualItems().map((vi) => {
        const it = items[vi.index]
        return (
          <TrackRow
            key={vi.key}
            track={it}
            index={numbered ? vi.index + 1 : undefined}
            onPlay={() => onPlay(vi.index)}
            virtual={{
              ref: v.measureElement,
              index: vi.index,
              style: { position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${vi.start - v.options.scrollMargin}px)` },
            }}
            {...rowProps?.(it, vi.index)}
          />
        )
      })}
    </ol>
  )
}
