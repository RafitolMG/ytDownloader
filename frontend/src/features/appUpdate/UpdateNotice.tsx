import { App } from '@capacitor/app'
import { useEffect } from 'react'
import { useT } from '@/shared/i18n'
import { useToast } from '@/shared/ui/ToastProvider'
import { applyUpdate, checkForUpdate, onInstallFailed, updatesSupported, useAppUpdate } from './appUpdate'

const NOTIFIED_KEY = 'ytdl.update.notified'
const NOTIFY_AGAIN_MS = 24 * 60 * 60_000

/** Asks the server at start and whenever the app comes back to the front
 *  (fetchReleases keeps that to once every few hours), and says so once a day
 *  per version. The update stays in Settings either way. */
export function UpdateNotice() {
  const t = useT()
  const toast = useToast()
  const update = useAppUpdate()

  useEffect(() => {
    if (!updatesSupported) return
    void checkForUpdate().catch(() => {})
    onInstallFailed(() => toast({ message: t('appUpdate.failed'), variant: 'err' }))
    const sub = App.addListener('resume', () => void checkForUpdate().catch(() => {}))
    return () => void sub.then((h) => h.remove())
  }, [t, toast])

  const offer = update.kind === 'ready' || update.kind === 'available' ? update.release.version : null

  useEffect(() => {
    if (!offer) return
    try {
      const last = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? 'null') as { version: string; at: number } | null
      if (last?.version === offer && Date.now() - last.at < NOTIFY_AGAIN_MS) return
      localStorage.setItem(NOTIFIED_KEY, JSON.stringify({ version: offer, at: Date.now() }))
    } catch {
      // without storage it's said every start, which is fine
    }
    toast({
      message: t('appUpdate.available', { version: offer }),
      durationMs: 12_000,
      action: { label: t('appUpdate.update'), onClick: () => void runUpdate(t, toast) },
    })
  }, [offer, t, toast])

  return null
}

export async function runUpdate(t: ReturnType<typeof useT>, toast: ReturnType<typeof useToast>) {
  const r = await applyUpdate()
  if (r === 'needs-permission') toast({ message: t('appUpdate.allowInstall'), durationMs: 10_000 })
  else if (r === 'failed') toast({ message: t('appUpdate.failed'), variant: 'err' })
}
