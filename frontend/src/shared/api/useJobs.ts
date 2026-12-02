import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import { ACTIVE_STATUSES, type JobRow } from './types'

/** Polls only while something is in flight: live progress arrives over the
 * WebSocket and every job mutation invalidates ['jobs'], so an idle poll only
 * re-downloads the same list (it ran every 4s on nearly every page). */
export function useJobs(opts?: { refetchInterval?: number }) {
  const interval = opts?.refetchInterval ?? 4_000
  return useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.jobs().then((r) => r.jobs),
    refetchInterval: (q) => (countActive(q.state.data) > 0 ? interval : false),
    staleTime: 30_000,
  })
}

export function countActive(jobs: JobRow[] | undefined): number {
  if (!jobs) return 0
  return jobs.filter((j) => ACTIVE_STATUSES.includes(j.status)).length
}
