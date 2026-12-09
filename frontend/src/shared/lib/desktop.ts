/** What the desktop app (desktop/, Tauri) puts on every page it shows. */
type DesktopMarker = { version: string; site: string }

type TauriBridge = { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> }

declare global {
  interface Window {
    __YTDL_DESKTOP__?: DesktopMarker
    __TAURI_INTERNALS__?: TauriBridge
  }
}

/** Set when this page runs inside the desktop app rather than a browser tab. */
export const desktopApp: DesktopMarker | null = (typeof window !== 'undefined' && window.__YTDL_DESKTOP__) || null

/** Where the app put a file: its name and the folder (the OS's Downloads). */
export type DesktopSaved = { name: string; folder: string }

/** Calls one of the app's Rust commands (desktop/src-tauri/src/lib.rs). */
export function desktopInvoke<T>(cmd: 'save_url' | 'save_text', args: Record<string, unknown>): Promise<T> {
  const bridge = window.__TAURI_INTERNALS__
  if (!bridge) return Promise.reject(new Error('desktop bridge unavailable'))
  // Rust answers with a bare string on failure; make it a real Error for callers.
  return bridge.invoke<T>(cmd, args).catch((e: unknown) => {
    throw e instanceof Error ? e : new Error(String(e))
  })
}
