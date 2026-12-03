import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { api } from '@/shared/api/client'
import type { DailyMix, DailyMixesResponse } from '@/shared/api/types'

export const dailyMixesQuery = (roll: number) => ({
  queryKey: ['daily-mixes', roll] as const,
  queryFn: () => api.dailyMixes({ count: 6, refresh: roll }),
  staleTime: 5 * 60_000,
  placeholderData: keepPreviousData,
})

/** A mix from whichever daily-mixes lineup is cached (the home page fetched
 *  it); a cold deep link refetches today's lineup. */
export function findCachedMix(qc: QueryClient, id: string): DailyMix | undefined {
  for (const [, data] of qc.getQueriesData<DailyMixesResponse>({ queryKey: ['daily-mixes'] })) {
    const hit = data?.mixes.find((m) => m.id === id)
    if (hit) return hit
  }
  return undefined
}

export const recentQuery = { queryKey: ['recent'] as const, queryFn: () => api.recentPlays(20), staleTime: 30_000 }
export const statsQuery = { queryKey: ['my-stats'] as const, queryFn: () => api.myStats(30), staleTime: 60_000 }
export const categoriesQuery = { queryKey: ['categories'] as const, queryFn: () => api.categories(), staleTime: 60 * 60_000 }
export const activityQuery = { queryKey: ['activity'] as const, queryFn: () => api.activity(12), staleTime: 30_000 }
