import { useQueryClient } from '@tanstack/react-query'
import type { ExternalCatalogItem } from '@/shared/api/types'
import { startDownload, useDownloadState } from '@/features/tracks/downloads'
import { t } from '@/shared/i18n'

/** Download lifecycle for one YouTube Music result, backed by the app-wide
 *  download store so every place showing this track agrees on its progress.
 *  With a `playlistId` the track also goes into that playlist, and it only
 *  counts as done once it's there. */
export function useExternalDownload(item: ExternalCatalogItem, opts: { own?: boolean; playlistId?: string } = {}) {
  const qc = useQueryClient()
  const s = useDownloadState(item.video_id)
  const isPending = s?.phase === 'starting' || s?.phase === 'running'
  return {
    start: () => {
      if (!isPending) void startDownload(item, qc, opts)
    },
    isPending,
    isDone: s?.phase === 'done' && (!opts.playlistId || s.playlistId === opts.playlistId),
    pct: s?.pct ?? 0,
    failed: s?.phase === 'error' ? s.error ?? t('track.downloadFailed') : null,
  }
}
