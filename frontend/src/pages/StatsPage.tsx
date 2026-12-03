import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, Search } from 'lucide-react'
import { api } from '@/shared/api/client'
import { ArtistCard } from '@/features/tracks/cards'
import { useCollectionPlayback, usePlayFrom } from '@/features/tracks/play'
import { TrackList, TrackRow } from '@/features/tracks/TrackRow'
import { catalogToLibrary } from '@/shared/lib/libraryItem'
import { fmtNumber, useT } from '@/shared/i18n'
import { ButtonLink, PlayFab } from '@/shared/ui/Button'
import { Chips, Notice, RowSkeletons, Section, Shelf } from '@/shared/ui/Section'
import { usePlayerActions } from '@/features/player/AudioPlayerProvider'

type Window = '7' | '30' | '365' | '0'

/** Listening recap over a window: total plays, top artists and top songs. */
export default function StatsPage() {
  const t = useT()
  const player = usePlayerActions()
  const playFrom = usePlayFrom()
  const [win, setWin] = useState<Window>('30')
  const q = useQuery({
    queryKey: ['my-stats', Number(win)],
    queryFn: () => api.myStats(Number(win)),
    staleTime: 60_000,
    placeholderData: (p) => p,
  })
  const tracks = useMemo(() => (q.data?.top_tracks ?? []).map(catalogToLibrary), [q.data])
  const artists = q.data?.top_artists ?? []
  const art = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const x of tracks) {
      const a = (x.artist ?? '').split(',')[0].trim()
      if (a && !m.has(a)) m.set(a, x.thumbnail_url)
    }
    return m
  }, [tracks])
  const pb = useCollectionPlayback(tracks)
  const ctx = { label: t('stats.topSongs'), kind: 'stats' }
  const total = q.data?.total_plays ?? 0

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="page-title flex-1 text-3xl sm:text-4xl">{t('nav.stats')}</h1>
        <Chips<Window>
          label={t('stats.window')}
          value={win}
          onChange={setWin}
          options={[
            { value: '7', label: t('stats.w7') },
            { value: '30', label: t('stats.w30') },
            { value: '365', label: t('stats.w365') },
            { value: '0', label: t('stats.wAll') },
          ]}
        />
      </div>

      {q.isLoading ? (
        <RowSkeletons count={8} />
      ) : q.isError ? (
        <Notice tone="error" title={t('common.loadError')} />
      ) : total === 0 && tracks.length === 0 ? (
        <Notice icon={<BarChart3 className="size-6" />} title={t('stats.empty')} hint={t('stats.emptyHint')}>
          <ButtonLink to="/search" variant="primary" icon={<Search className="size-4" />}>
            {t('nav.search')}
          </ButtonLink>
        </Notice>
      ) : (
        <>
          <div className="stats-hero mb-9">
            <div>
              <div className="page-kicker">{t('stats.plays')}</div>
              <div className="mt-1 font-pixel text-6xl leading-none tabular-nums text-cool [text-shadow:0_0_14px_currentColor] sm:text-7xl">{fmtNumber(total)}</div>
            </div>
            {artists[0] && (
              <div className="min-w-0">
                <div className="page-kicker">{t('stats.topArtist')}</div>
                <div className="truncate text-2xl font-extrabold text-ink-hi">{artists[0].artist}</div>
              </div>
            )}
            {tracks[0] && (
              <div className="flex min-w-0 items-center gap-3">
                <div className="min-w-0">
                  <div className="page-kicker">{t('stats.topSong')}</div>
                  <div className="truncate text-2xl font-extrabold text-ink-hi">{tracks[0].title}</div>
                </div>
                <PlayFab
                  size="md"
                  label={t('common.play')}
                  playing={pb.isPlaying}
                  onClick={() => (pb.isCurrent ? player.togglePlay() : playFrom(tracks, 0, { ...ctx, to: pb.here }))}
                />
              </div>
            )}
          </div>

          {artists.length > 0 && (
            <Section title={t('home.topArtists')}>
              <Shelf>
                {artists.map((a) => (
                  <ArtistCard key={a.artist} name={a.artist} art={art.get(a.artist)} subtitle={t('common.plays', { n: a.play_count })} />
                ))}
              </Shelf>
            </Section>
          )}

          {tracks.length > 0 && (
            <Section title={t('stats.topSongs')}>
              <TrackList>
                {tracks.map((x, i) => (
                  <TrackRow
                    key={`${x.video_id}/${x.codec}/${x.bitrate}`}
                    track={x}
                    index={i + 1}
                    owned={!!q.data?.top_tracks[i]?.is_owned}
                    onPlay={() => playFrom(tracks, i, { ...ctx, to: pb.here })}
                  />
                ))}
              </TrackList>
            </Section>
          )}
        </>
      )}
    </div>
  )
}
