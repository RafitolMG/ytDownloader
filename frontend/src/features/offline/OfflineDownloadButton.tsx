import { ArrowDownToLine, CircleCheck, LoaderCircle } from 'lucide-react'
import type { PlaylistTrackRow } from '@/shared/api/types'
import { useT } from '@/shared/i18n'
import { IconButton } from '@/shared/ui/Button'
import { useToast } from '@/shared/ui/ToastProvider'
import { useOffline } from './OfflineProvider'

/** Save a playlist or album on the device (Android app only). Removing asks
 *  through an undo-style toast rather than a second button. */
export function OfflineDownloadButton({ id, name, tracks }: { id: string; name: string; tracks: PlaylistTrackRow[] }) {
  const t = useT()
  const off = useOffline()
  const toast = useToast()
  if (!off.supported) return null

  const real = tracks.filter((x) => x.codec !== 'preview')
  if (real.length === 0) return null

  const progress = off.progressFor(id)
  if (progress) {
    return (
      <span className="inline-flex h-10 items-center gap-2 px-2 font-pixel text-lg text-cool tabular-nums" aria-live="polite">
        <LoaderCircle className="size-5 animate-spin" />
        {progress.done}/{progress.total}
      </span>
    )
  }

  const done = real.filter((x) => off.isDownloaded(x.video_id, x.codec, x.bitrate)).length
  if (done === real.length) {
    return (
      <IconButton
        label={t('track.removeOffline')}
        variant="active"
        size="lg"
        onClick={() =>
          toast({
            message: t('offline.removeConfirm', { name }),
            variant: 'info',
            durationMs: 6000,
            action: { label: t('common.delete'), onClick: () => void off.removePlaylist(id) },
          })
        }
      >
        <CircleCheck className="size-6" />
      </IconButton>
    )
  }

  return (
    <IconButton
      label={done > 0 ? `${t('track.saveOffline')} (${done}/${real.length})` : t('track.saveOffline')}
      size="lg"
      variant="outline"
      onClick={() =>
        off.downloadPlaylist(id, name, tracks).catch((e) =>
          toast({ message: `${t('offline.failed')}${e instanceof Error ? ` — ${e.message}` : ''}`, variant: 'err' }),
        )
      }
    >
      <ArrowDownToLine className="size-6" />
    </IconButton>
  )
}
