import { useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/shared/api/client'
import { CollectionActions, CollectionBody } from '@/features/tracks/CollectionBody'
import { catalogToLibrary } from '@/shared/lib/libraryItem'
import { useT } from '@/shared/i18n'
import { CoverCollage } from '@/shared/ui/Cover'
import { EntityHeader } from '@/shared/ui/EntityHeader'
import { Notice, RowSkeletons } from '@/shared/ui/Section'

export default function CategoryPage() {
  const t = useT()
  const { slug = '' } = useParams()
  const feed = useQuery({
    queryKey: ['category', slug],
    queryFn: () => api.category(slug, { limit: 60, external_limit: 20 }),
    staleTime: 10 * 60_000,
  })
  const local = useMemo(() => (feed.data?.db ?? []).map(catalogToLibrary), [feed.data])
  const owned = useMemo(() => new Set((feed.data?.db ?? []).filter((d) => d.is_owned).map((d) => d.video_id)), [feed.data])

  if (feed.isLoading) return <RowSkeletons count={10} />
  if (feed.isError || !feed.data) return <Notice tone="error" title={t('common.loadError')} hint={feed.error?.message} />

  const { category, external } = feed.data
  const ctx = { label: category.title, kind: 'category' }
  return (
    <div>
      <EntityHeader
        accent={category.accent}
        art={<CoverCollage urls={[...local, ...external].slice(0, 4).map((x) => x.thumbnail_url)} size="lg" />}
        kicker={t('entity.category')}
        title={category.title}
        meta={[t('common.tracks', { n: local.length }), external.length ? <span className="text-cool">{t('mix.toDiscover', { n: external.length })}</span> : null]}
        actions={<CollectionActions local={local} external={external} ctx={ctx} />}
      />
      <CollectionBody local={local} external={external} ctx={ctx} owned={(it) => owned.has(it.video_id)} />
    </div>
  )
}
