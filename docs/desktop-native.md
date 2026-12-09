# Native desktop app

`desktop/` is YTDL as a native program for Windows, macOS and Linux, written in
Rust with no webview. The goal is to use almost no resources: a webview shell
(Tauri) was built first and measured ~330 MB of RAM at rest; the same window
drawn natively measured ~45 MB.

It talks to the same API as the web (`/api/...`), so the backend serves both.
It does **not** load the web: every screen is rebuilt here, with the same look.

## Choices

| Need | Choice | Why |
|---|---|---|
| UI | [Slint](https://slint.dev) 1.x, `.slint` markup | declarative screens suit porting ~70 React components; full control of the look |
| Renderer | femtovg (OpenGL), software as fallback | measured: GL 45 MB / 3 % CPU scrolling; software 22 MB / 37 % CPU scrolling at 4K |
| HTTP | reqwest + tokio on background threads | cookies for the session, many parallel cover fetches |
| Audio | rodio + symphonia, HTTP range streaming | MP3 (library) and AAC (previews ask the server for m4a) |
| Media keys | souvlaki | MPRIS (Linux), SMTC (Windows), Now Playing (macOS) |
| Live jobs | tungstenite on `/ws` | download progress |
| i18n | the web's own dictionaries, same keys | `scripts/i18n.mjs` turns `es.ts`/`en.ts` into `i18n/*.json` |
| Packaging | cargo-packager (NSIS, DMG, AppImage, deb) + rpm | no webview runtime to ship |

Slint is GPLv3 here, compatible with the repo's AGPL-3.0.

Slint measured on rafa-desktop (RTX 4070 Ti, 4K at 1.6), window of 2000 rows:
software 22 MB idle 0 % · femtovg 43 MB idle 0 %, 3 % while scrolling ·
egui/glow 41–92 MB, 2 % scrolling.

## Look

Same tokens as `frontend/src/index.css`: page `#0d0420`, sunset gradient,
horizon grid, scanlines, magenta `#ff2975` / cyan `#00f0ff`, fonts Monoton (logo),
VT323 (keys and readouts), Inter (content). Rules from the web carry over: deck
keys are rectangular (2 px), lit magenta when active; only the play FAB is
round; no filled pills, no uppercase eyebrows over titles.

## Phases

Each phase ends verified (screenshots on DP-3 without focus, Slint's testing
backend for behaviour) and committed.

0. **Base** — crate, theme tokens, fonts, icons (lucide → SVG), background,
   i18n, window, navigation stack, toasts.
1. **Session** — API client and types, login (HomeAuth via `/api/auth/login`),
   session kept in the OS data dir, logout, offline state.
2. **Shell** — sidebar / rail / bottom bar by window width, header with back,
   profile menu.
3. **Player** — engine (stream, seek, gapless queue), shuffle/repeat, volume,
   player bar, now playing, queue panel, sleep timer, play/listen reporting
   (stats), media keys.
4. **Browse** — home, library (tabs), playlist detail (edit, reorder, cover,
   export), liked, album, artist, mix, radio, track rows and menus, cover cache.
5. **Get music** — search (tabs, suggestions), link panel, downloads (jobs, WS),
   import, explore.
6. **Rest** — stats (charts), settings, admin.
7. **Ship** — packaging, CI matrix, `/app` texts, release `desktop-vX.Y.Z`.

## Parity checklist

Screens of `frontend/src/pages` and the shell; tick when the native one matches.

- [ ] Login
- [ ] Shell (sidebar, rail, bottom bar, profile menu, shortcuts)
- [ ] Player bar, now playing, queue, sleep timer, media keys
- [ ] Home
- [ ] Search + link panel
- [ ] Library
- [ ] Downloads
- [ ] Playlist detail, Liked songs
- [ ] Album, Artist, Mix, Radio
- [ ] Explore, Explore playlist
- [ ] Import
- [ ] Stats
- [ ] Settings
- [ ] Admin
