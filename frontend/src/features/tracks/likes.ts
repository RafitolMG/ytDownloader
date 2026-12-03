import { useCallback, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api/client'
import type { LibraryItem, LibraryResponse } from '@/shared/api/types'
import { t } from '@/shared/i18n'
import { useToast } from '@/shared/ui/ToastProvider'

type Key = { video_id: string; codec: string; bitrate: string }

export const trackId = (k: Key) => `${k.video_id}/${k.codec}/${k.bitrate}`

// One Set per library payload, shared by every row that asks.
const sets = new WeakMap<LibraryResponse, Set<string>>()
function keySet(data: LibraryResponse): Set<string> {
  let s = sets.get(data)
  if (!s) {
    s = new Set(data.items.map(trackId))
    sets.set(data, s)
  }
  return s
}

export const libraryQuery = {
  queryKey: ['library'] as const,
  queryFn: () => api.library(),
  // Every like/unlike patches or invalidates this key; refetching the whole
  // library on each visit bought nothing.
  staleTime: Infinity,
}

export function useLibrary() {
  return useQuery(libraryQuery)
}

/** Liked = in the caller's library ("owned"). `fallback` is the row's own
 *  is_owned flag, used until the library has loaded. */
export function useIsLiked(k: Key, fallback = false): boolean {
  const { data } = useQuery(libraryQuery)
  return data ? keySet(data).has(trackId(k)) : fallback
}

export function useToggleLike() {
  const qc = useQueryClient()
  const toast = useToast()
  const relike = useRef<(track: LibraryItem) => void>(() => {})
  const m = useMutation({
    networkMode: 'always',
    mutationFn: async ({ track, like }: { track: LibraryItem; like: boolean }) => {
      if (like) await api.catalogAdopt(track.video_id, track.codec, track.bitrate)
      else await api.catalogUnown(track.video_id, track.codec, track.bitrate)
    },
    onMutate: async ({ track, like }) => {
      await qc.cancelQueries({ queryKey: ['library'] })
      const prev = qc.getQueryData<LibraryResponse>(['library'])
      if (prev) {
        const id = trackId(track)
        const items = like
          ? [{ ...track, added_at: new Date().toISOString() }, ...prev.items.filter((i) => trackId(i) !== id)]
          : prev.items.filter((i) => trackId(i) !== id)
        qc.setQueryData<LibraryResponse>(['library'], { ...prev, items })
      }
      return { prev }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['library'], ctx.prev)
      toast({ message: t('track.likeFailed'), variant: 'err' })
    },
    onSuccess: (_d, { track, like }) => {
      toast(
        like
          ? { message: t('track.liked'), variant: 'success', durationMs: 1800 }
          : { message: t('track.unliked'), variant: 'success', action: { label: t('playlist.undo'), onClick: () => relike.current(track) } },
      )
      // The patched library is already right; only the views that show
      // owner counts or liked lists need fresh data.
      for (const key of ['catalog', 'discover', 'playlists', 'radio', 'category', 'album', 'my-stats']) {
        void qc.invalidateQueries({ queryKey: [key] })
      }
    },
  })
  const { mutate } = m
  relike.current = (track) => mutate({ track, like: true })
  return useCallback((track: LibraryItem, like: boolean) => mutate({ track, like }), [mutate])
}
