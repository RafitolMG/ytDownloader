import { Keyboard, LogOut } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { useOffline } from '@/features/offline/OfflineProvider'
import { API_BASE } from '@/shared/api/client'
import { setLangPref, useLangPref, useT, type LangPref } from '@/shared/i18n'
import { openShortcuts } from '@/app/shell/Shortcuts'
import { Avatar } from '@/app/shell/ProfileMenu'
import { Button } from '@/shared/ui/Button'
import { useIsDesktop } from '@/shared/ui/Overlay'

export default function SettingsPage() {
  const t = useT()
  const { user, logout } = useAuth()
  const off = useOffline()
  const desktop = useIsDesktop()
  const pref = useLangPref()
  const langs: { value: LangPref; label: string }[] = [
    { value: 'auto', label: t('settings.languageAuto') },
    { value: 'es', label: 'Español' },
    { value: 'en', label: 'English' },
  ]

  return (
    <div className="max-w-2xl">
      <h1 className="page-title mb-6 text-3xl sm:text-4xl">{t('settings.title')}</h1>

      <section className="settings-card">
        <h2 className="settings-heading">{t('settings.account')}</h2>
        <div className="flex items-center gap-4">
          <Avatar name={user?.username ?? '?'} className="size-14 text-2xl" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-lg font-bold text-ink-hi">{user?.username ?? '—'}</div>
            {user?.role === 'ADMIN' && <div className="text-sm font-medium text-hot-ink">{t('account.role.admin')}</div>}
          </div>
          <Button variant="danger" icon={<LogOut className="size-4" />} onClick={() => void logout()}>
            {t('nav.logout')}
          </Button>
        </div>
      </section>

      <section className="settings-card">
        <h2 className="settings-heading">{t('settings.language')}</h2>
        <div role="radiogroup" aria-label={t('settings.language')} className="flex flex-wrap gap-2">
          {langs.map((l) => (
            <label key={l.value} className="chip relative cursor-pointer">
              <input
                type="radio"
                name="lang"
                checked={pref === l.value}
                onChange={() => setLangPref(l.value)}
                className="absolute inset-0 cursor-pointer appearance-none"
              />
              <span>{l.label}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <h2 className="settings-heading">{t('settings.playback')}</h2>
        <p className="text-sm leading-relaxed text-ink-mid">{t('settings.playbackHint')}</p>
        {desktop && (
          <Button className="mt-4" icon={<Keyboard className="size-4" />} onClick={openShortcuts}>
            {t('settings.shortcuts')}
          </Button>
        )}
      </section>

      {off.supported && (
        <section className="settings-card">
          <h2 className="settings-heading">{t('settings.storage')}</h2>
          <Row label={t('library.offline')} value={`${(off.totalBytes / 1024 / 1024).toFixed(0)} MB`} />
        </section>
      )}

      <section className="settings-card">
        <h2 className="settings-heading">{t('settings.app')}</h2>
        <Row label={t('settings.backend')} value={API_BASE || t('settings.sameOrigin')} />
        <Row label={t('settings.version')} value={__APP_VERSION__} />
      </section>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/40 py-2 last:border-0">
      <span className="text-sm text-ink-lo">{label}</span>
      <span className="truncate font-pixel text-lg text-ink-hi">{value}</span>
    </div>
  )
}
