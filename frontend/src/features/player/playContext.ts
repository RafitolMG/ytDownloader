import { useSyncExternalStore } from 'react'

/** Where the current queue came from ("Playing from: Late Night Drive"), shown
 *  in the now-playing view with a link back. Kept beside the player rather than
 *  inside it so the player's queue logic stays context-free. */
export type PlayContext = { label: string; to?: string; kind?: string }

const KEY = 'ytdl.player.context'
let ctx: PlayContext | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as PlayContext | null
  } catch {
    return null
  }
})()
const listeners = new Set<() => void>()

export function setPlayContext(next: PlayContext | null) {
  ctx = next
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    /* quota / private mode */
  }
  listeners.forEach((l) => l())
}

export function usePlayContext(): PlayContext | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => ctx,
  )
}
