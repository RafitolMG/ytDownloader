import { useQueryClient } from '@tanstack/react-query'
import type { ExternalCatalogItem } from '@/shared/api/types'
import { startDownload, useDownloadState } from '@/features/tracks/downloads'
import { t } from '@/shared/i18n'

/** Download lifecycle for one YouTube Music result, backed by the app-wide
 *  download store so every place showing this track agrees on its progress. */
export function useExternalDownload(item: ExternalCatalogItem, opts: { own?: boolean } = {}) {
  const qc = useQueryClient()
  const s = useDownloadState(item.video_id)
  const isPending = s?.phase === 'starting' || s?.phase === 'running'
  return {
    start: () => {
      if (!isPending) void startDownload(item, qc, opts)
    },
    isPending,
    isDone: s?.phase === 'done',
    started: s !== undefined,
    pct: s?.pct ?? 0,
    failed: s?.phase === 'error' ? s.error ?? t('track.downloadFailed') : null,
  }
}
