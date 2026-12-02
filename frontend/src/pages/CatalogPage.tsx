import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { AppHeader } from '@/shared/ui/AppHeader'
import { useBackClose } from '@/shared/lib/backStack'
import { api } from '@/shared/api/client'
import { OfflineFallback } from '@/features/offline/OfflineFallback'
import type {
  CatalogItem,
  CatalogSort,
  Category,
  DailyMix,
  ExternalCatalogItem,
} from '@/shared/api/types'
import { countActive, useJobs } from '@/shared/api/useJobs'
import { useDebouncedValue } from '@/shared/lib/useDebouncedValue'
import { catalogToLibrary as toLibraryItem } from '@/shared/lib/libraryItem'
import { SectionHeader } from '@/shared/ui/SectionHeader'
import { RefreshButton } from '@/shared/ui/RefreshButton'
import { usePlayerActions } from '@/features/player/AudioPlayerProvider'
import { RadioCtx } from '@/features/catalog/RadioContext'
import { CatalogRow, ExternalRow } from '@/features/catalog/rows'
import { SuggestionCard, SuggestionSkeleton } from '@/features/catalog/cards'
import { BrowseHome } from '@/features/catalog/BrowseHome'
import { CategoryView, MixView, RadioView } from '@/features/catalog/views'

const SORT_LABELS: Record<CatalogSort, string> = {
  newest: 'newest',
  popular: '♥ most saved',
  title: 'title a→z',
  artist: 'artist a→z',
}

export default function CatalogPage() {
  const player = usePlayerActions()
  const jobsQuery = useJobs()
  const activeCount = countActive(jobsQuery.data)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<CatalogSort>('newest')
  // The full catalog is a long list and lives at the bottom of the browse
  // home; collapse it by default so its sort controls sit with the list (not
  // stranded at the top of the page) and don't bury the curated sections.
  const [catalogOpen, setCatalogOpen] = useState(false)
  // The catalog is pure discovery now — your saved tracks ("favourites") live
  // in Playlists → Liked Songs, not here.
  const isMine = false

  const trimmed = query.trim()
  // Library hits are answered from server memory, so they can follow the
  // typing closely; the YouTube Music round-trip waits for a pause.
  const localQuery = useDebouncedValue(trimmed, 150)
  const debouncedQuery = useDebouncedValue(trimmed, 400)
  const isSearching = localQuery.length > 0

  // The catalog query (no q) drives the idle browse + sort buttons. While
  // searching, library hits and YouTube Music results are separate requests so
  // the library renders without waiting on the upstream round-trip.
  const catalogQuery = useQuery({
    queryKey: ['catalog', { sort }],
    queryFn: () => api.catalog({ sort, limit: 300 }),
    enabled: !isSearching,
    staleTime: 10_000,
    // Keep the previous sort's rows on screen while the new one loads; without
    // it the section unmounts and the sort buttons vanish under the finger.
    placeholderData: (prev) => prev,
  })
  const discoverQuery = useQuery({
    queryKey: ['discover', 'local', localQuery],
    queryFn: () => api.discover({ q: localQuery, limit: 60, scope: 'local' }),
    enabled: isSearching,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
  const externalSearchQuery = useQuery({
    queryKey: ['discover', 'external', debouncedQuery],
    queryFn: () =>
      api.discover({ q: debouncedQuery, external_limit: 12, scope: 'external' }),
    enabled: isSearching && debouncedQuery.length > 0,
    staleTime: 5 * 60_000,
  })
  // At-rest discovery: YouTube Mix tracks related to the catalog's popular
  // songs that aren't downloaded yet. Only fetched while browsing (no query);
  // the seeding + mix fetch is slow, so cache it generously.
  // Suggestions are a discovery aid — only relevant when browsing the full
  // catalog ('all'), not while viewing your own library or searching.
  // suggestRoll re-rolls the server-side seed sample; keepPreviousData avoids
  // flashing skeletons on each ↻.
  const [suggestRoll, setSuggestRoll] = useState(0)
  const suggestionsQuery = useQuery({
    queryKey: ['catalog-suggestions', suggestRoll],
    queryFn: () => api.suggestions({ limit: 18, refresh: suggestRoll }),
    enabled: !isSearching && !isMine,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  })
  const suggestRefreshing = suggestionsQuery.isFetching

  // Browse "home" (Spotify-style): only when idle, scope=all, nothing drilled
  // into (no category or mix preview open).
  const [activeCategory, setActiveCategory] = useState<Category | null>(null)
  const [activeMix, setActiveMix] = useState<DailyMix | null>(null)
  const [activeRadio, setActiveRadio] = useState<CatalogItem | null>(null)
  // Reset on each new seed so a fresh radio starts from its top matches.
  const [radioRoll, setRadioRoll] = useState(0)
  const browseHome =
    !isSearching &&
    !isMine &&
    activeCategory === null &&
    activeMix === null &&
    activeRadio === null

  // Opening a radio is exclusive with the other drill-downs.
  const openRadio = (item: CatalogItem) => {
    setActiveCategory(null)
    setActiveMix(null)
    setRadioRoll(0)
    setActiveRadio(item)
  }

  // Drill-downs are local state, not routes, so wire the Android/browser back
  // gesture to pop them back to browse-home first (instead of leaving the page).
  const inDrillDown =
    activeCategory !== null || activeMix !== null || activeRadio !== null
  const closeDrillDown = useCallback(() => {
    setActiveCategory(null)
    setActiveMix(null)
    setActiveRadio(null)
  }, [])
  useBackClose(inDrillDown, closeDrillDown)

  const recentQuery = useQuery({
    queryKey: ['recent'],
    queryFn: () => api.recentPlays(20),
    enabled: browseHome,
    staleTime: 30_000,
  })
  // dailyRoll re-rolls the whole lineup server-side; keepPreviousData avoids
  // flashing skeletons on each ↻ (same pattern as suggestions/radio).
  const [dailyRoll, setDailyRoll] = useState(0)
  const dailyMixesQuery = useQuery({
    queryKey: ['daily-mixes', dailyRoll],
    queryFn: () => api.dailyMixes({ count: 6, refresh: dailyRoll }),
    enabled: browseHome,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  })
  const dailyRefreshing = dailyMixesQuery.isFetching
  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.categories(),
    enabled: browseHome,
    staleTime: 60 * 60_000,
  })
  const categoryFeedQuery = useQuery({
    queryKey: ['category', activeCategory?.slug],
    queryFn: () => api.category(activeCategory!.slug, { external_limit: 18 }),
    enabled: activeCategory !== null,
    staleTime: 60_000,
  })
  const radioQuery = useQuery({
    queryKey: ['radio', activeRadio?.video_id, radioRoll],
    queryFn: () =>
      api.radio(activeRadio!.video_id, { external_limit: 18, refresh: radioRoll }),
    enabled: activeRadio !== null,
    staleTime: 60_000,
    // Keep picks through a same-seed ↻; on a seed change show loading instead,
    // so the previous radio's tracks don't flash under the new header.
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey[1] === activeRadio?.video_id ? prev : undefined,
  })
  const statsQuery = useQuery({
    queryKey: ['my-stats'],
    queryFn: () => api.myStats(30),
    enabled: browseHome,
    staleTime: 60_000,
  })
  const activityQuery = useQuery({
    queryKey: ['activity'],
    queryFn: () => api.activity(12),
    enabled: browseHome,
    staleTime: 30_000,
  })

  const recent = browseHome ? recentQuery.data?.items ?? [] : []
  const dailyMixes = browseHome ? dailyMixesQuery.data?.mixes ?? [] : []
  const categories = browseHome ? categoriesQuery.data?.categories ?? [] : []
  const topTracks = browseHome ? statsQuery.data?.top_tracks ?? [] : []
  const topArtists = browseHome ? statsQuery.data?.top_artists ?? [] : []
  const activity = browseHome ? activityQuery.data?.items ?? [] : []

  const dbItems: CatalogItem[] = useMemo(() => {
    if (!isSearching) return catalogQuery.data?.items ?? []
    const local = discoverQuery.data?.db ?? []
    // Upstream hits that are already on the server but didn't match the text.
    const seen = new Set(local.map((it) => it.video_id))
    const known = (externalSearchQuery.data?.db ?? []).filter((it) => !seen.has(it.video_id))
    return [...local, ...known]
  }, [isSearching, catalogQuery.data, discoverQuery.data, externalSearchQuery.data])
  // The two scopes refetch independently, so a result downloaded a moment ago
  // can still be listed as upstream-only: the library side wins.
  const externals: ExternalCatalogItem[] = useMemo(() => {
    if (!isSearching) return []
    const inLibrary = new Set(dbItems.map((it) => it.video_id))
    return (externalSearchQuery.data?.external ?? []).filter((it) => !inLibrary.has(it.video_id))
  }, [isSearching, dbItems, externalSearchQuery.data])
  const suggestions: ExternalCatalogItem[] =
    isSearching || isMine ? [] : suggestionsQuery.data?.external ?? []

  const activeQuery = isSearching ? discoverQuery : catalogQuery
  const showEmpty =
    activeQuery.data !== undefined &&
    (!isSearching || !externalSearchQuery.isFetching) &&
    dbItems.length === 0 &&
    externals.length === 0

  return (
    <RadioCtx.Provider value={openRadio}>
    <div className="relative z-10 min-h-full">
      <main className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-8 pb-bottombars">
        <AppHeader queueCount={activeCount} />

        <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
          <div className="font-pixel text-xs text-ink-lo uppercase tracking-[0.2em]">
            ░▒▓ shared catalog ▓▒░
          </div>
        </div>

        {browseHome &&
          (dailyMixesQuery.isError || recentQuery.isError || categoriesQuery.isError) && (
            <div className="font-pixel text-sm text-crit mb-4">
              ⚠ some of your home feeds couldn't load — check your connection.
            </div>
          )}

        <div className="card-vapor rounded-sm p-3 mb-6 flex items-center gap-3 font-pixel">
          <span className="text-cool text-xl">⌕</span>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="search the catalog and youtube music..."
            aria-label="search the catalog and youtube music"
            spellCheck={false}
            autoComplete="off"
            className="flex-1 bg-transparent border-none outline-none text-ink-hi placeholder:text-ink-lo text-lg caret-cool"
          />
          {trimmed && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-sm uppercase tracking-widest px-2 py-1 border border-ink-lo/50 text-ink-lo hover:text-crit hover:border-crit/60 transition rounded-xs"
              aria-label="clear search"
              title="clear search"
            >
              ✕
            </button>
          )}
        </div>

        {activeRadio ? (
          <RadioView
            seed={activeRadio}
            feed={radioQuery.data}
            isLoading={radioQuery.isLoading}
            isError={radioQuery.isError}
            onRetry={() => radioQuery.refetch()}
            isRefreshing={radioQuery.isFetching}
            onRefresh={() => setRadioRoll((r) => r + 1)}
            onBack={() => setActiveRadio(null)}
          />
        ) : activeCategory ? (
          <CategoryView
            category={activeCategory}
            feed={categoryFeedQuery.data}
            isLoading={categoryFeedQuery.isLoading}
            isError={categoryFeedQuery.isError}
            onRetry={() => categoryFeedQuery.refetch()}
            onBack={() => setActiveCategory(null)}
          />
        ) : activeMix ? (
          <MixView mix={activeMix} onBack={() => setActiveMix(null)} />
        ) : (
          <>
            {/* Spotify-style browse home: recently played, daily mixes and the
                category grid — only when idle on the full catalog. */}
            {browseHome && (
              <BrowseHome
                recent={recent}
                topTracks={topTracks}
                topArtists={topArtists}
                activity={activity}
                mixes={dailyMixes}
                mixesLoading={dailyMixesQuery.isLoading}
                mixesRefreshing={dailyRefreshing}
                onRefreshMixes={() => setDailyRoll((r) => r + 1)}
                personalized={dailyMixesQuery.data?.personalized ?? false}
                categories={categories}
                onOpenCategory={setActiveCategory}
                onOpenMix={setActiveMix}
              />
            )}

            {/* Suggestions carousel — discovery up top, not buried. Header +
                skeletons stay put while the Mixes load (~4s). */}
            {!isSearching && !isMine && (suggestionsQuery.isLoading || suggestions.length > 0) && (
              <section className="mb-8">
                <SectionHeader
                  title="✦ suggestions for you"
                  note="related to the catalog · not downloaded yet"
                  action={
                    <RefreshButton
                      onClick={() => setSuggestRoll((r) => r + 1)}
                      busy={suggestRefreshing}
                      title="show a different set of suggestions"
                    />
                  }
                />
                <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1 snap-x">
                  {suggestionsQuery.isLoading && suggestions.length === 0
                    ? Array.from({ length: 8 }).map((_, i) => (
                        <SuggestionSkeleton key={i} />
                      ))
                    : suggestions.map((ext) => (
                        <SuggestionCard key={ext.video_id} item={ext} />
                      ))}
                </div>
              </section>
            )}

            {activeQuery.isLoading && (
              <div className="font-pixel text-ink-mid">··· loading catalog ···</div>
            )}
            {activeQuery.isError && (
              <div className="font-pixel text-crit flex items-center gap-3 flex-wrap">
                <span>
                  failed to load:{' '}
                  {activeQuery.error instanceof Error
                    ? activeQuery.error.message
                    : 'unknown'}
                </span>
                <button
                  type="button"
                  onClick={() => activeQuery.refetch()}
                  className="uppercase tracking-widest text-xs px-2 py-1 border border-cool/60 text-cool hover:bg-cool/10 transition rounded-xs"
                >
                  ↻ retry
                </button>
              </div>
            )}
            {activeQuery.isError && <OfflineFallback />}
            {showEmpty && (
              <div className="card-vapor rounded-sm p-8 text-center">
                <div className="font-pixel text-lg text-ink-mid mb-2">
                  ⊹ nothing found ⊹
                </div>
                <div className="font-pixel text-sm text-ink-lo">
                  {isSearching
                    ? `nothing in the catalog or on youtube music matches "${debouncedQuery}"`
                    : isMine
                      ? 'your library is empty — tap ♡ on any catalog track to save it here.'
                      : 'no tracks have been downloaded yet.'}
                </div>
              </div>
            )}

            {dbItems.length > 0 && browseHome && (
              <section>
                {/* Collapsible "full catalog" submenu: the toggle, sort filters
                    and play-all all live right above the list they drive. */}
                <button
                  type="button"
                  onClick={() => setCatalogOpen((o) => !o)}
                  aria-expanded={catalogOpen}
                  className={`w-full mb-3 flex items-center justify-between gap-3 card-vapor rounded-sm px-4 py-3 font-pixel uppercase tracking-[0.2em] border transition ${
                    catalogOpen
                      ? 'border-cool/60 text-cool shadow-[var(--shadow-glow-cool)]'
                      : 'border-border text-cool hover:text-ink-hi hover:border-cool/60'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm whitespace-nowrap">
                    <span className="text-lg leading-none">▤</span>
                    the full catalog
                  </span>
                  <span className="flex items-center gap-2 normal-case tracking-normal">
                    <span className="text-ink-lo text-xs tabular-nums">
                      {dbItems.length} tracks
                    </span>
                    <span className="text-cool text-base leading-none">
                      {catalogOpen ? '▾ hide' : '▸ show all'}
                    </span>
                  </span>
                </button>

                {catalogOpen && (
                  <>
                    <div className="mb-3 flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => player.play(dbItems.map(toLibraryItem), 0)}
                        className="font-pixel text-xs uppercase tracking-widest px-3 py-1 border border-hot bg-hot/15 text-ink-hi shadow-[var(--shadow-glow-hot)] hover:bg-hot/25 transition rounded-xs"
                      >
                        ▶ play all
                      </button>
                      {(Object.keys(SORT_LABELS) as CatalogSort[]).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setSort(s)}
                          className={`font-pixel text-xs uppercase tracking-widest px-2 py-1 border rounded-xs transition ${
                            sort === s
                              ? 'border-cool text-cool bg-cool/10 shadow-[var(--shadow-glow-cool)]'
                              : 'border-border text-ink-lo hover:text-cool hover:border-cool/70'
                          }`}
                        >
                          {SORT_LABELS[s]}
                        </button>
                      ))}
                    </div>
                    <ul className="card-vapor rounded-sm divide-y divide-border">
                      {dbItems.map((it, idx) => (
                        <CatalogRow
                          key={`${it.video_id}/${it.codec}/${it.bitrate}`}
                          item={it}
                          position={idx + 1}
                          allItems={dbItems}
                        />
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}

            {/* Search results (discover db hits) — no collapse, no sort: the
                query already ranks them and the list is short. */}
            {dbItems.length > 0 && !browseHome && (
              <section>
                <ul className="card-vapor rounded-sm divide-y divide-border">
                  {dbItems.map((it, idx) => (
                    <CatalogRow
                      key={`${it.video_id}/${it.codec}/${it.bitrate}`}
                      item={it}
                      position={idx + 1}
                      allItems={dbItems}
                    />
                  ))}
                </ul>
              </section>
            )}

            {isSearching && externalSearchQuery.isFetching && externals.length === 0 && (
              <div className="mt-6 font-pixel text-sm text-ink-mid">
                ··· searching youtube music ···
              </div>
            )}
            {isSearching && externalSearchQuery.isError && (
              <div className="mt-6 font-pixel text-sm text-crit">
                ⚠ youtube music search failed — showing your library only.
              </div>
            )}
            {externals.length > 0 && (
              <>
                <div className="mt-6 mb-3 flex items-center gap-3 font-pixel text-xs text-ink-lo uppercase tracking-[0.2em]">
                  <span className="flex-1 border-t border-border" />
                  <span>↓ found on youtube music · not yet downloaded</span>
                  <span className="flex-1 border-t border-border" />
                </div>
                <ul className="card-vapor rounded-sm divide-y divide-border">
                  {externals.map((ext, idx) => (
                    <ExternalRow
                      key={ext.video_id}
                      item={ext}
                      position={dbItems.length + idx + 1}
                    />
                  ))}
                </ul>
              </>
            )}
          </>
        )}

      </main>
    </div>
    </RadioCtx.Provider>
  )
}
