import { memo, type SyntheticEvent } from 'react'
import { listThumbnail } from '@/shared/lib/thumbnail'

const YT = /i\.ytimg\.com\/vi\/([^/]+)\//

// A dead thumbnail leaves the cover's own background instead of a broken-image icon.
const hideBroken = (e: SyntheticEvent<HTMLImageElement>) => {
  e.currentTarget.style.visibility = 'hidden'
}

/** Square artwork from whatever thumbnail a track carries. YouTube frames are
 *  16:9: small slots take the bar-free 320×180 frame, big ones the 480×360 one
 *  zoomed past its letterbox bars (`.cover-zoom`). YT Music art is square already. */
function pick(url: string | null | undefined, big: boolean): { src?: string; zoom: boolean } {
  if (!url) return { zoom: false }
  const m = url.match(YT)
  if (!m) return { src: url, zoom: false }
  if (!big) return { src: listThumbnail(url), zoom: false }
  return { src: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`, zoom: true }
}

export const Cover = memo(function Cover({
  src,
  size = 'md',
  shape = 'square',
  className = '',
  alt = '',
  eager = false,
}: {
  src: string | null | undefined
  /** sm ≤ 56px rows · md cards · lg headers */
  size?: 'sm' | 'md' | 'lg'
  shape?: 'square' | 'round' | 'video'
  className?: string
  alt?: string
  eager?: boolean
}) {
  const { src: url, zoom } = shape === 'video' ? { src: listThumbnail(src), zoom: false } : pick(src, size !== 'sm')
  const radius = shape === 'round' ? 'rounded-full' : size === 'sm' ? 'rounded-xs' : 'rounded-sm'
  const aspect = shape === 'video' ? 'aspect-video' : 'aspect-square'
  return (
    <div className={`cover relative ${aspect} overflow-hidden ${radius} bg-page-mid ${className}`}>
      {url ? (
        <img
          key={url}
          src={url}
          alt={alt}
          className={`absolute inset-0 size-full object-cover ${zoom ? 'cover-zoom' : ''}`}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={hideBroken}
        />
      ) : (
        <div className="absolute inset-0 cover-placeholder" />
      )}
    </div>
  )
})

/** 2×2 collage for mixes and playlists without their own art. */
export function CoverCollage({
  urls,
  className = '',
  size = 'md',
}: {
  urls: (string | null | undefined)[]
  className?: string
  size?: 'sm' | 'md' | 'lg'
}) {
  const list = urls.filter(Boolean)
  if (list.length < 4) return <Cover src={list[0]} size={size} className={className} />
  return (
    <div className={`relative aspect-square overflow-hidden rounded-sm grid grid-cols-2 grid-rows-2 bg-page-mid ${className}`}>
      {list.slice(0, 4).map((u, i) => (
        <img
          key={`${i}-${u}`}
          src={listThumbnail(u)}
          alt=""
          className="size-full object-cover"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={hideBroken}
        />
      ))}
    </div>
  )
}
