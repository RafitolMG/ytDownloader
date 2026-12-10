import { useEffect, useRef } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api/client'
import type { LibraryItem, PlaylistTrackRow } from '@/shared/api/types'
import { catalogToLibrary } from '@/shared/lib/libraryItem'
import { useT, type TFn } from '@/shared/i18n'
import { offlineIndex } from '@/features/offline/offlineIndex'
import { useOffline } from '@/features/offline/OfflineProvider'
import { collageCovers } from '@/features/playlists/PlaylistArt'
import { libraryQuery } from '@/features/tracks/likes'
import { recentQuery } from '@/features/catalog/queries'
import { usePlayerActions, type PlayerActions } from './AudioPlayerProvider'
import { NativeMedia, type CarItem } from './mediaSession'
import { getNowPlaying } from './nowPlayingStore'
import { setPlayContext, type PlayContext } from './playContext'

/**
 * Android Auto's side of the app: answers its browse requests (playlists, their
 * songs, recently played) and plays what is picked there or asked for by voice.
 * Native only; the service in `media/PlaybackService.java` forwards the
 * requests here.
 *
 * Media ids: `playlists`, `list|<list>` for a browsable list and
 * `track|<list>|<index>|<video_id>` for a song in one, where <list> is `liked`,
 * `recent`, `pl:<id>` or `off:<id>` (a download, when offline).
 */
type Collection = { items: LibraryItem[]; context: PlayContext }
type Offline = ReturnType<typeof useOffline>
type Deps = { qc: QueryClient; t: TFn; offline: Offline; player: PlayerActions }

/** Plenty for a car screen, and keeps the answer well under Binder's limit. */
const MAX_ITEMS = 300

const playlistsQuery = {
  queryKey: ['playlists', 'mine'],
  queryFn: () => api.playlists({ owner: 'me' }),
  staleTime: 60_000,
}

const rowToItem = (r: PlaylistTrackRow): LibraryItem => ({ ...r, source_playlist_title: null })
const coverOf = (t: { video_id: string; thumbnail_url: string | null }) =>
  offlineIndex.getCover(t.video_id) ?? t.thumbnail_url

/** One cover, or four for the collage; same rule as the app. */
function art(urls: readonly string[]): string[] {
  return urls.length >= 4 ? urls.slice(0, 4) : urls.slice(0, 1)
}

async function collection(list: string, { qc, t, offline }: Deps): Promise<Collection> {
  if (list === 'liked') {
    const context = { label: t('playlist.liked'), to: '/playlists/liked', kind: 'liked' }
    try {
      return { items: (await qc.fetchQuery(libraryQuery)).items, context }
    } catch (e) {
      const items = offline.downloadedTracks().map(rowToItem)
      if (!items.length) throw e
      return { items, context }
    }
  }
  if (list === 'recent') {
    const r = await qc.fetchQuery(recentQuery)
    return { items: r.items.map(catalogToLibrary), context: { label: t('home.recent'), to: '/' } }
  }
  if (list.startsWith('pl:')) {
    const id = list.slice(3)
    try {
      const p = await qc.fetchQuery({ queryKey: ['playlist', id], queryFn: () => api.playlist(id), staleTime: 60_000 })
      return {
        items: p.tracks.map(rowToItem),
        context: { label: p.name, to: `/playlists/${encodeURIComponent(id)}`, kind: 'playlist' },
      }
    } catch (e) {
      const rows = offline.offlineTracksFor(id)
      if (!rows.length) throw e
      return {
        items: rows.map(rowToItem),
        context: { label: offline.playlistName(id) ?? '', to: `/playlists/${encodeURIComponent(id)}`, kind: 'playlist' },
      }
    }
  }
  if (list.startsWith('off:')) {
    const id = list.slice(4)
    return {
      items: offline.offlineTracksFor(id).map(rowToItem),
      context: { label: offline.playlistName(id) ?? '', kind: 'playlist' },
    }
  }
  throw new Error(`unknown list ${list}`)
}

const songs = (t: TFn, n: number) => t('common.tracks', { n })

async function children(parentId: string, deps: Deps): Promise<CarItem[]> {
  const { qc, t, offline } = deps
  if (parentId === 'root') {
    return [
      { id: 'playlists', title: t('library.playlists') },
      { id: 'list|recent', title: t('home.recent') },
    ]
  }
  if (parentId === 'playlists') {
    try {
      const [lists, liked] = await Promise.all([
        qc.fetchQuery(playlistsQuery),
        qc.fetchQuery(libraryQuery).catch(() => null),
      ])
      const likedItem: CarItem = {
        id: 'list|liked',
        title: t('playlist.liked'),
        subtitle: songs(t, liked?.items.length ?? lists.liked_count ?? 0),
        art: art(collageCovers(liked?.items ?? [], coverOf)),
      }
      return [
        likedItem,
        ...lists.items
          .filter((p) => p.is_owner)
          .map((p) => ({
            id: `list|pl:${p.id}`,
            title: p.name,
            subtitle: songs(t, p.track_count),
            art: p.cover_url ? [p.cover_url] : art(p.cover_urls ?? []),
          })),
      ]
    } catch (e) {
      // No server: what's downloaded.
      const downloaded = offline.downloadedCollections()
      if (!downloaded.length) throw e
      return downloaded.map((c) => ({
        id: `list|off:${c.id}`,
        title: c.name,
        subtitle: songs(t, c.trackCount),
        art: art(collageCovers(offline.offlineTracksFor(c.id), coverOf)),
      }))
    }
  }
  if (parentId.startsWith('list|')) {
    const list = parentId.slice(5)
    const { items } = await collection(list, deps)
    return items.slice(0, MAX_ITEMS).map((it, i) => {
      const cover = coverOf(it)
      return {
        id: `track|${list}|${i}|${it.video_id}`,
        title: it.title ?? it.video_id,
        subtitle: it.artist ?? undefined,
        art: cover ? [cover] : undefined,
        playable: true,
      }
    })
  }
  return []
}

async function playFromId(mediaId: string, deps: Deps): Promise<void> {
  const [kind, list, index, videoId] = mediaId.split('|')
  if (kind !== 'track' && kind !== 'list') return
  const { items, context } = await collection(list, deps)
  let at = Number(index) || 0
  if (kind === 'track' && items[at]?.video_id !== videoId) {
    at = Math.max(0, items.findIndex((it) => it.video_id === videoId))
  }
  setPlayContext(context)
  deps.player.play(items, at)
}

/** "Play X on ytDownloader": a playlist by name, else matching songs; with no
 *  query, resume or start the liked songs. */
async function playFromSearch(query: string, deps: Deps): Promise<void> {
  const q = query.trim().toLocaleLowerCase()
  if (!q) {
    const np = getNowPlaying()
    if (np.key) {
      if (!np.playing) deps.player.togglePlay()
      return
    }
    return playFromId('list|liked', deps)
  }
  const lists = await deps.qc.fetchQuery(playlistsQuery).catch(() => null)
  const playlist = lists?.items.find((p) => p.name.toLocaleLowerCase().includes(q))
  if (playlist) return playFromId(`list|pl:${playlist.id}`, deps)
  const { items } = await collection('liked', deps)
  const hits = items.filter((it) =>
    [it.title, it.artist, it.album].some((s) => s?.toLocaleLowerCase().includes(q)),
  )
  if (!hits.length) return
  setPlayContext(null)
  deps.player.play(hits, 0)
}

/** Every list the car can open, for the service to answer with while the app is
 *  closed: it has no WebView to ask then. Lists that fail to load are left out,
 *  and the service keeps its previous copy of them. */
async function snapshot(deps: Deps): Promise<Record<string, CarItem[]>> {
  const lists: Record<string, CarItem[]> = {}
  const walk = async (parentId: string) => {
    try {
      lists[parentId] = await children(parentId, deps)
    } catch {
      return
    }
    for (const it of lists[parentId]) if (!it.playable) await walk(it.id)
  }
  await walk('root')
  return lists
}

/** Wait after start-up; going to the background syncs again, but not twice
 *  within a minute (switching apps back and forth). */
const SYNC_DELAY_MS = 8_000
const SYNC_GAP_MS = 60_000

export function AndroidAuto() {
  const qc = useQueryClient()
  const t = useT()
  const offline = useOffline()
  const player = usePlayerActions()
  const deps = useRef<Deps>({ qc, t, offline, player })
  deps.current = { qc, t, offline, player }

  useEffect(() => {
    const subs = [
      NativeMedia.addListener('browse', async ({ requestId, parentId }) => {
        let items: CarItem[] | undefined
        try {
          items = await children(parentId, deps.current)
        } catch {
          // The service answers with what it showed last time.
        }
        void NativeMedia.browseResult({ requestId, items })
      }),
      NativeMedia.addListener('playFromId', ({ mediaId }) => {
        void playFromId(mediaId, deps.current).catch(() => undefined)
      }),
      NativeMedia.addListener('playFromSearch', ({ query }) => {
        void playFromSearch(query, deps.current).catch(() => undefined)
      }),
      NativeMedia.addListener('skipToQueueItem', ({ id }) => deps.current.player.jumpTo(id)),
    ]
    return () => {
      for (const s of subs) void s.then((h) => h.remove())
    }
  }, [])

  // Keep the service's copy current: shortly after start-up and whenever the
  // app goes to the background, which is usually right before the drive.
  useEffect(() => {
    let last = 0
    let running = false
    const sync = async () => {
      if (running || Date.now() - last < SYNC_GAP_MS) return
      running = true
      try {
        const lists = await snapshot(deps.current)
        if (Object.keys(lists).length) {
          await NativeMedia.cacheBrowse({ lists })
          last = Date.now()
        }
      } catch {
        // Next time.
      } finally {
        running = false
      }
    }
    const timer = window.setTimeout(() => void sync(), SYNC_DELAY_MS)
    const onHide = () => {
      if (document.visibilityState === 'hidden') void sync()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [])

  return null
}
