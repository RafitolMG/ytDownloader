import { getLang } from '@/shared/i18n'

export const explorePath = (slug: string) => `/explore/${encodeURIComponent(slug)}`

export const ytmPlaylistPath = (id: string) => `/explore/playlists/${encodeURIComponent(id)}`

/** YouTube Music names genres in the region's language; English is the fallback. */
export function exploreTitle(c: { title: string; title_en: string }): string {
  return getLang() === 'en' ? c.title_en || c.title : c.title
}
