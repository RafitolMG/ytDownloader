import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChartColumn, Download, FileUp, Keyboard, LogOut, Settings, Shield } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { useT } from '@/shared/i18n'
import { MenuDivider, MenuItem, Popover, Sheet, useIsDesktop } from '@/shared/ui/Overlay'
import { countActive, useJobs } from '@/shared/api/useJobs'
import { openShortcuts } from './Shortcuts'

export function Avatar({ name, className = '' }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={`avatar inline-flex items-center justify-center rounded-full font-display text-page select-none ${className}`}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** Account button: secondary destinations (downloads, stats, import, settings,
 *  admin) and sign-out. A popover on desktop, a bottom sheet on phones. */
export function ProfileButton({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth()
  const t = useT()
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const active = countActive(useJobs().data)
  if (!user) return null
  return (
    <>
      <button
        type="button"
        onClick={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
        aria-label={t('nav.profile')}
        aria-haspopup="menu"
        className={`focus-vis relative flex items-center gap-2.5 rounded-full transition hover:bg-violet/10 ${compact ? 'p-0.5' : 'w-full p-1.5 pr-3'}`}
      >
        <Avatar name={user.username} className="size-8 text-sm" />
        {!compact && <span className="min-w-0 flex-1 truncate text-left font-sans text-sm font-semibold text-ink-hi">{user.username}</span>}
        {active > 0 && (
          <span className="absolute -top-0.5 left-6 size-2.5 rounded-full bg-cool shadow-[var(--shadow-glow-cool)] animate-pulse" />
        )}
      </button>
      {anchor && <ProfileMenu anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function ProfileMenu({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  const { user, logout } = useAuth()
  const t = useT()
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const active = countActive(useJobs().data)
  const go = (to: string) => () => {
    onClose()
    navigate(to)
  }
  const items = (
    <>
      <MenuItem icon={<Download />} onClick={go('/downloads')} hint={active > 0 ? String(active) : undefined}>
        {t('nav.downloads')}
      </MenuItem>
      <MenuItem icon={<ChartColumn />} onClick={go('/stats')}>{t('nav.stats')}</MenuItem>
      <MenuItem icon={<FileUp />} onClick={go('/import')}>{t('nav.import')}</MenuItem>
      <MenuItem icon={<Settings />} onClick={go('/settings')}>{t('nav.settings')}</MenuItem>
      {user?.role === 'ADMIN' && <MenuItem icon={<Shield />} onClick={go('/admin')}>{t('nav.admin')}</MenuItem>}
      {desktop && (
        <MenuItem icon={<Keyboard />} onClick={() => { onClose(); openShortcuts() }} hint="?">
          {t('keys.title')}
        </MenuItem>
      )}
      <MenuDivider />
      <MenuItem icon={<LogOut />} danger onClick={() => { onClose(); void logout() }}>
        {t('nav.logout')}
      </MenuItem>
    </>
  )
  const header = user && (
    <div className="flex items-center gap-3">
      <Avatar name={user.username} className="size-10 text-base" />
      <div className="min-w-0">
        <div className="truncate font-sans font-semibold text-ink-hi">{user.username}</div>
        {user.role === 'ADMIN' && <div className="font-pixel text-sm uppercase tracking-widest text-hot-ink">admin</div>}
      </div>
    </div>
  )
  if (desktop) {
    return (
      <Popover anchor={anchor} onClose={onClose} label={t('nav.profile')} width={240}>
        <div className="px-3 pb-2 pt-1 border-b border-border/60 mb-1.5">{header}</div>
        {items}
      </Popover>
    )
  }
  return (
    <Sheet title={header} label={t('nav.profile')} onClose={onClose}>
      <div className="py-1">{items}</div>
    </Sheet>
  )
}
