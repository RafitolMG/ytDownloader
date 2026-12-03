import { useSyncExternalStore } from 'react'
import { getPlaybackTime, subscribePlaybackTime } from './playbackStore'

/** Pause after N minutes, or when the current song ends. */
export type SleepTimer = { kind: 'minutes'; until: number; minutes: number } | { kind: 'end' } | null

let timer: SleepTimer = null
let handle = 0
let unsubEnd: (() => void) | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function clear() {
  window.clearTimeout(handle)
  unsubEnd?.()
  unsubEnd = null
}

export function setSleepTimer(next: { minutes: number } | { end: true } | null, pause: () => void) {
  clear()
  if (!next) timer = null
  else if ('end' in next) {
    timer = { kind: 'end' }
    unsubEnd = subscribePlaybackTime(() => {
      const { position, duration } = getPlaybackTime()
      if (Number.isFinite(duration) && duration > 0 && position >= duration - 0.6) {
        pause()
        clear()
        timer = null
        emit()
      }
    })
  } else {
    timer = { kind: 'minutes', minutes: next.minutes, until: Date.now() + next.minutes * 60_000 }
    handle = window.setTimeout(() => {
      pause()
      timer = null
      emit()
    }, next.minutes * 60_000)
  }
  emit()
}

export function useSleepTimer(): SleepTimer {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => timer,
  )
}
