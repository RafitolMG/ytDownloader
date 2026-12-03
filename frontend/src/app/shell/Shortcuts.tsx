import { useEffect, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { useT, type MsgKey } from '@/shared/i18n'
import { Sheet } from '@/shared/ui/Overlay'

let open = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function openShortcuts() {
  open = true
  emit()
}

const isTyping = (el: Element | null) => {
  const tag = el?.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement | null)?.isContentEditable
}

/** App-level keys that aren't about playback: "/" or Ctrl+K jumps to search,
 *  "?" shows the cheat sheet. Playback keys live in useGlobalPlayerHotkeys. */
export function ShortcutsHost() {
  const t = useT()
  const navigate = useNavigate()
  const isOpen = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => open,
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && k === 'k') {
        e.preventDefault()
        navigate('/search', { state: { focus: true } })
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(document.activeElement)) return
      if (e.key === '/') {
        e.preventDefault()
        navigate('/search', { state: { focus: true } })
      } else if (e.key === '?') {
        openShortcuts()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  if (!isOpen) return null
  const rows: [string, MsgKey][] = [
    ['Space', 'keys.playPause'],
    ['Shift →', 'keys.next'],
    ['Shift ←', 'keys.prev'],
    ['← →', 'keys.seek'],
    ['↑ ↓', 'keys.volume'],
    ['M', 'keys.mute'],
    ['S', 'keys.shuffle'],
    ['R', 'keys.repeat'],
    ['L', 'keys.like'],
    ['/  ·  Ctrl K', 'keys.search'],
    ['?', 'keys.help'],
  ]
  return (
    <Sheet title={t('keys.title')} onClose={() => { open = false; emit() }}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 p-5">
        {rows.map(([keys, label]) => (
          <div key={label} className="contents">
            <dt>
              <kbd className="kbd">{keys}</kbd>
            </dt>
            <dd className="text-sm text-ink-mid self-center">{t(label)}</dd>
          </div>
        ))}
      </dl>
    </Sheet>
  )
}
