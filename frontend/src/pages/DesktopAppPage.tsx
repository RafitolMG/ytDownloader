import { Download } from 'lucide-react'
import { useT, type MsgKey } from '@/shared/i18n'
import { desktopApp } from '@/shared/lib/desktop'
import { buttonClass } from '@/shared/ui/Button'

type Platform = 'windows' | 'macos' | 'linux'

/** Stable names: the desktop release workflow uploads every build under them,
 *  so `latest/download` always serves the newest one. */
const RELEASES = 'https://github.com/RafitolMG/ytDownloader/releases/latest/download'

const BUILDS: Record<Platform, { name: string; hint: MsgKey; files: { file: string; format: string }[] }> = {
  windows: { name: 'Windows', hint: 'desktopApp.windowsHint', files: [{ file: 'YTDL-windows-x64-setup.exe', format: '.exe' }] },
  macos: { name: 'macOS', hint: 'desktopApp.macosHint', files: [{ file: 'YTDL-macos-universal.dmg', format: '.dmg' }] },
  linux: {
    name: 'Linux',
    hint: 'desktopApp.linuxHint',
    files: [
      { file: 'YTDL-linux-x86_64.AppImage', format: 'AppImage' },
      { file: 'YTDL-linux-amd64.deb', format: '.deb' },
      { file: 'YTDL-linux-x86_64.rpm', format: '.rpm' },
    ],
  },
}

/** The visitor's own system, so its build comes first and lit. Null on phones. */
function detectPlatform(): Platform | null {
  const ua = navigator.userAgent
  if (/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return null
  if (/Windows/.test(ua)) return 'windows'
  if (/Macintosh|Mac OS X/.test(ua)) return 'macos'
  if (/Linux|X11|CrOS/.test(ua)) return 'linux'
  return null
}

export default function DesktopAppPage() {
  const t = useT()
  const mine = detectPlatform()
  const order: Platform[] = ['windows', 'macos', 'linux']
  if (mine) order.sort((a, b) => Number(b === mine) - Number(a === mine))

  return (
    <div className="max-w-2xl">
      <h1 className="page-title mb-3 text-3xl sm:text-4xl">{t('desktopApp.title')}</h1>
      <p className="mb-6 leading-relaxed text-ink-mid">
        {desktopApp ? t('desktopApp.running', { version: desktopApp.version }) : t('desktopApp.lead')}
      </p>
      {!mine && !desktopApp && <p className="-mt-3 mb-6 text-sm leading-relaxed text-ink-lo">{t('desktopApp.fromComputer')}</p>}

      {order.map((p) => {
        const build = BUILDS[p]
        return (
          <section key={p} className="settings-card" aria-labelledby={`desktop-${p}`}>
            <h2 id={`desktop-${p}`} className="settings-heading">{build.name}</h2>
            <div className="flex flex-wrap gap-2">
              {build.files.map(({ file, format }, i) => (
                <a
                  key={file}
                  href={`${RELEASES}/${file}`}
                  className={buttonClass(p === mine && i === 0 ? 'primary' : 'secondary', 'md', 'gap-2')}
                >
                  <Download className="size-4" aria-hidden />
                  {t('desktopApp.download', { format })}
                </a>
              ))}
            </div>
            <p className="mt-4 text-sm leading-relaxed text-ink-lo">{t(build.hint)}</p>
          </section>
        )
      })}
    </div>
  )
}
