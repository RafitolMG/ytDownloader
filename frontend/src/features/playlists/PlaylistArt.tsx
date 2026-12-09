import type { ReactNode } from 'react'
import { albumKey } from '@/features/albums/libraryAlbums'
import { Cover, CoverCollage } from '@/shared/ui/Cover'

type CollageTrack = { album?: string | null; thumbnail_url: string | null }

/** Covers of the first four distinct albums, in playlist order. Tracks of one
 *  album each carry their own video thumbnail, so the album title is the key;
 *  a track without one counts as its own album. Same rule as the backend's
 *  `collage_covers`, which fills `cover_urls` on the playlist list. */
export function collageCovers<T extends CollageTrack>(
  tracks: readonly T[],
  coverOf: (t: T) => string | null | undefined = (t) => t.thumbnail_url,
  limit = 4,
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of tracks) {
    const url = t.thumbnail_url
    if (!url) continue
    const album = t.album ? albumKey(t.album) : ''
    const key = album ? `album:${album}` : `url:${url}`
    if (seen.has(key) || seen.has(`url:${url}`)) continue
    seen.add(key).add(`url:${url}`)
    const cover = coverOf(t)
    if (cover) out.push(cover)
    if (out.length === limit) break
  }
  return out
}

/** A playlist's own cover if it has one, else the collage of its tracks, else
 *  `fallback`. */
export function PlaylistArt({
  cover,
  covers,
  size,
  className = '',
  eager = false,
  fallback,
}: {
  cover: string | null | undefined
  covers: readonly string[] | undefined
  size: 'sm' | 'md' | 'lg'
  className?: string
  eager?: boolean
  fallback: ReactNode
}) {
  if (cover) return <Cover src={cover} size={size} className={className} eager={eager} />
  if (covers?.length) return <CoverCollage urls={[...covers]} size={size} className={className} />
  return <>{fallback}</>
}
