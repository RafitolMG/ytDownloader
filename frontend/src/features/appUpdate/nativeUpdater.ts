import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/** Native counterpart in android/.../AppUpdaterPlugin.java. Android only. */
export interface AppUpdaterPlugin {
  /** Downloads the APK into the app's cache (no permission needed). Reuses a finished download
   *  of the same version whose sha256 matches. Rejects on network error or sha256 mismatch. */
  download(opts: { url: string; version: string; sha256?: string | null; size?: number | null }): Promise<void>
  /** Installs the APK downloaded for `version`. 'needs-permission': the user hasn't allowed
   *  this app to install apps; the plugin has already opened that settings screen.
   *  'started': the system installer took over (it may show its confirmation; the app is
   *  killed and replaced when it finishes). */
  install(opts: { version: string }): Promise<{ status: 'started' | 'needs-permission' }>
  addListener(event: 'progress', cb: (e: { received: number; total: number }) => void): Promise<PluginListenerHandle>
  /** Install outcome reported by PackageInstaller when it isn't success (success kills the app). */
  addListener(event: 'installResult', cb: (e: { status: 'failed' | 'aborted'; message?: string }) => void): Promise<PluginListenerHandle>
}

export const AppUpdater = registerPlugin<AppUpdaterPlugin>('AppUpdater')
