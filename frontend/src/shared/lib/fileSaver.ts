import { Capacitor, registerPlugin } from '@capacitor/core'
import { desktopApp, desktopInvoke, type DesktopSaved } from '@/shared/lib/desktop'

/** Native counterpart in android/.../FileSaverPlugin.java. */
type FileSaverPlugin = {
  downloadUrl(options: { url: string; filename: string }): Promise<{ filename: string }>
  saveText(options: {
    filename: string
    text: string
    mimeType?: string
  }): Promise<{ filename: string }>
}

const FileSaver = registerPlugin<FileSaverPlugin>('FileSaver')

/** Where the APK's saver puts files, for user-facing copy. */
const ANDROID_FOLDER = 'Downloads'

function anchorDownload(url: string, filename: string, revoke = false) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  if (revoke) URL.revokeObjectURL(url)
}

/**
 * Save a server-hosted file to the device. Resolves with the folder it landed
 * in when the app saved it itself, or null when a browser download took over.
 * Rejects with a usable message.
 *
 * A browser download can't work in the apps. In the APK the page origin is
 * https://localhost, so an <a download> pointing at the backend's host is
 * cross-origin and silently ignored. The desktop webview has no download UI
 * of its own, and WebKitGTK drops <a download> outright, so Rust writes it.
 */
export async function saveUrlToDevice(url: string, filename: string): Promise<string | null> {
  if (desktopApp) {
    const saved = await desktopInvoke<DesktopSaved>('save_url', { url: new URL(url, window.location.href).href, filename })
    return saved.folder
  }
  if (!Capacitor.isNativePlatform()) {
    // Programmatic anchor-click is more reliable than `window.location.href`:
    // setting `location.href` is treated as a navigation that the browser may
    // silently cancel (popup blockers, race with React re-renders, reverse
    // proxies that strip Content-Disposition).
    anchorDownload(url, filename)
    return null
  }
  await FileSaver.downloadUrl({ url, filename })
  return ANDROID_FOLDER
}

/** Save text generated in the page (the playlist JSON export) to the device.
 *  Resolves like `saveUrlToDevice`. */
export async function saveTextToDevice(
  filename: string,
  text: string,
  mimeType = 'application/octet-stream',
): Promise<string | null> {
  if (desktopApp) {
    const saved = await desktopInvoke<DesktopSaved>('save_text', { filename, text })
    return saved.folder
  }
  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(new Blob([text], { type: mimeType }))
    anchorDownload(url, filename, true)
    return null
  }
  await FileSaver.saveText({ filename, text, mimeType })
  return ANDROID_FOLDER
}
