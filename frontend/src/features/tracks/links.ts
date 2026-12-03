/** Artists come joined ", " from the backend; each gets its own page. */
export function splitArtists(artist: string | null | undefined): string[] {
  if (!artist) return []
  return artist
    .split(/\s*,\s*/)
    .map((a) => a.trim())
    .filter(Boolean)
}

export const artistPath = (name: string) => `/artists/${encodeURIComponent(name)}`

export const albumIdPath = (id: string) => `/albums/${encodeURIComponent(id)}`

/** A library album has no id: the album page resolves it by title + artist. */
export function albumPath(title: string, artist?: string | null): string {
  const qs = new URLSearchParams({ title })
  if (artist) qs.set('artist', artist)
  return `/albums/find?${qs}`
}

export const radioPath = (videoId: string) => `/radio/${encodeURIComponent(videoId)}`

export const playlistPath = (id: string) => `/playlists/${encodeURIComponent(id)}`

export const ytmLink = (videoId: string) => `https://music.youtube.com/watch?v=${videoId}`
