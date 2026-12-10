import { Capacitor } from '@capacitor/core'
import { api } from '@/shared/api/client'
import { offlineIndex } from '@/features/offline/offlineIndex'
import { resolveArtworkUrl } from '@/shared/lib/thumbnail'
import { nativeCoverDataUrl } from './nativeCover'

/** A track's cover: `url` for the app and the web session, `native` (a data:
 *  URL, native only) for the plugin's notification and lock screen. */
export type TrackArt = { url: string | null; native: string | null; local?: boolean }
type Track = { video_id: string; thumbnail_url: string | null }

// Getting there takes a few requests plus a re-encode on the phone, around
// three seconds; the player asks for the next song while this one plays.
const KEEP = 16
const done = new Map<string, TrackArt>()
const pending = new Map<string, Promise<TrackArt>>()

/** Already resolved, so the session can show it together with the title. */
export function knownTrackArt(videoId: string): TrackArt | undefined {
  const hit = done.get(videoId)
  // The download it came from is gone.
  if (hit?.local && !offlineIndex.getCover(videoId)) {
    done.delete(videoId)
    return undefined
  }
  return hit
}

export function trackArt(t: Track): Promise<TrackArt> {
  const vid = t.video_id
  const hit = knownTrackArt(vid)
  if (hit) return Promise.resolve(hit)
  let p = pending.get(vid)
  if (!p) {
    p = resolve(t).finally(() => pending.delete(vid))
    pending.set(vid, p)
  }
  return p
}

async function resolve(t: Track): Promise<TrackArt> {
  const vid = t.video_id
  // A cover saved with an offline download needs no network, and it's the same
  // square art the server would give.
  let url: string | null | undefined = offlineIndex.getCover(vid)
  const local = !!url
  let reached = true
  if (!url) {
    try {
      url = (await api.trackCover(vid)).cover_url
    } catch {
      reached = false
    }
  }
  if (!url) url = await resolveArtworkUrl(t.thumbnail_url)
  const art = { url: url ?? null, native: await nativeCoverDataUrl(vid, url ?? null), local }
  // Without the server it may only be the video frame, and on the phone a
  // failed image fetch leaves the notification bare: ask again next time.
  if (reached && (art.native || !Capacitor.isNativePlatform())) {
    done.set(vid, art)
    if (done.size > KEEP) done.delete(done.keys().next().value!)
  }
  return art
}
