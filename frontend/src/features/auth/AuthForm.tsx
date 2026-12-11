import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { setLangPref, useLang } from '@/shared/i18n'

/** Router state of /login and /register: `from` is where to go once signed
 *  in; `fromLogin` marks a sign-up opened from the login, so going back to it
 *  is a step back in history rather than a new entry. */
export type AuthLocationState = { from?: string; fromLogin?: boolean }

/** The link under the form that swaps between signing in and signing up. */
export const authLinkClass =
  'focus-vis mx-auto mt-5 flex w-fit items-center gap-1 rounded-sm text-sm font-semibold text-cool hover:underline'

/** A field dressed like the search bar: the prompt, then what you type.
 *  `note` (a hint, or what's wrong with it) sits under the field, outside the
 *  label so it isn't read as part of its name: point the input's
 *  aria-describedby at `noteId`. An input with aria-invalid lights up red. */
export function LoginField({
  label,
  note,
  noteId,
  noteIsError = false,
  children,
}: {
  label: string
  note?: ReactNode
  noteId?: string
  noteIsError?: boolean
  children: ReactNode
}) {
  return (
    <div className="mb-5">
      <label className="flex flex-col gap-1.5">
        <span className="field-label">{label}</span>
        <span className="login-field">
          <span aria-hidden className="font-pixel text-2xl leading-none text-hot">
            &gt;
          </span>
          {children}
        </span>
      </label>
      {note && (
        <p id={noteId} className={`mt-1.5 text-sm ${noteIsError ? 'font-semibold text-crit' : 'text-ink-lo'}`}>
          {note}
        </p>
      )}
    </div>
  )
}

/** What went wrong with the whole form. */
export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="mb-4 flex items-center gap-3 rounded-sm border border-crit/40 bg-crit/10 px-3 py-2.5">
      <AlertTriangle className="size-5 shrink-0 text-crit" aria-hidden />
      <p className="min-w-0 flex-1 break-words text-sm text-ink-hi">{children}</p>
    </div>
  )
}

/** The gate is the first screen a new device sees: let it switch language
 *  before signing in. */
export function LangSwitch() {
  const lang = useLang()
  return (
    <div className="mt-10 flex gap-2">
      {(['es', 'en'] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLangPref(l)}
          aria-pressed={lang === l}
          className={`focus-vis chip ${lang === l ? 'chip-on' : ''}`}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
