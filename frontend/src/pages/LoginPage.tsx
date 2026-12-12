import { useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, type Location } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowUpRight, LogIn } from 'lucide-react'
import { Browser } from '@capacitor/browser'
import { Capacitor } from '@capacitor/core'
import { useAuth } from '@/features/auth/AuthProvider'
import { Logo } from '@/app/shell/Sidebar'
import { Button } from '@/shared/ui/Button'
import { setLangPref, useLang, useT } from '@/shared/i18n'
import { ApiError, api } from '@/shared/api/client'

type LocationState = { from?: string }

/** HomeAuth's own sign-up page. In the phone apps it opens over the app (Custom
 *  Tabs, Safari View) instead of sending the user out to the browser; closing
 *  it leaves them on this form, ready for the new account. HomeAuth won't be
 *  framed (frame-ancestors 'none'), and on the web a new tab is fine. */
function openRegister(e: React.MouseEvent, url: string, back: () => void) {
  if (!Capacitor.isNativePlatform()) return
  e.preventDefault()
  void Browser.removeAllListeners().then(() => Browser.addListener('browserFinished', back))
  void Browser.open({ url, presentationStyle: 'popover', toolbarColor: '#0d0420' })
}

export default function LoginPage() {
  const t = useT()
  const { user, login, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation() as Location & { state: LocationState | null }
  const redirectTo = location.state?.from ?? '/'

  // All hooks must run unconditionally and in a stable order — keep them above
  // the early return below, or React crashes the whole tree with "rendered
  // fewer hooks than expected" the moment `user` flips truthy (e.g. right after
  // a successful login, or when an authenticated user opens /login).
  const [usernameOrEmail, setUsernameOrEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const userInput = useRef<HTMLInputElement>(null)

  const authConfig = useQuery({
    queryKey: ['auth-config'],
    queryFn: api.authConfig,
    staleTime: Infinity,
  })

  // Already authenticated? Skip the form.
  if (!loading && user) return <Navigate to={redirectTo} replace />

  const ready = Boolean(usernameOrEmail.trim() && password)

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setErr(null)
    try {
      await login(usernameOrEmail.trim(), password)
      navigate(redirectTo, { replace: true })
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) setErr(t('login.failed'))
        else if (e.status === 503) setErr(t('login.unreachable'))
        else setErr(e.message || t('login.error'))
      } else {
        setErr(e instanceof Error ? e.message : String(e))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-screen">
      <form onSubmit={onSubmit} className="login-form animate-sheet-in" aria-label={t('login.title')}>
        <h1 className="mb-12 flex justify-center">
          <Logo hero />
        </h1>

        <LoginField label={t('login.user')}>
          <input
            ref={userInput}
            type="text"
            value={usernameOrEmail}
            onChange={(e) => setUsernameOrEmail(e.target.value)}
            autoComplete="username"
            autoFocus
            spellCheck={false}
            autoCapitalize="none"
            className="login-input"
          />
        </LoginField>
        <LoginField label={t('login.password')}>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className="login-input"
          />
        </LoginField>

        {err && (
          <div role="alert" className="mb-4 flex items-center gap-3 rounded-sm border border-crit/40 bg-crit/10 px-3 py-2.5">
            <AlertTriangle className="size-5 shrink-0 text-crit" aria-hidden />
            <p className="min-w-0 flex-1 break-words text-sm text-ink-hi">{err}</p>
          </div>
        )}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="mt-2 w-full"
          icon={<LogIn className="size-5" aria-hidden />}
          busy={busy}
          disabled={!ready}
        >
          {busy ? t('login.submitting') : t('login.submit')}
        </Button>

        {authConfig.data?.register_url && (
          <a
            href={authConfig.data.register_url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => openRegister(e, authConfig.data.register_url, () => userInput.current?.focus())}
            className="focus-vis mx-auto mt-5 flex w-fit items-center gap-1 rounded-sm text-sm font-semibold text-cool hover:underline"
          >
            {t('login.register')} <ArrowUpRight className="inline-icon" aria-hidden />
          </a>
        )}
      </form>
      <LangSwitch />
    </div>
  )
}

/** A field dressed like the search bar: the prompt, then what you type. */
function LoginField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="mb-5 flex flex-col gap-1.5">
      <span className="field-label">{label}</span>
      <span className="login-field">
        <span aria-hidden className="font-pixel text-2xl leading-none text-hot">
          &gt;
        </span>
        {children}
      </span>
    </label>
  )
}

/** The gate is the first screen a new device sees: let it switch language
 *  before signing in. */
function LangSwitch() {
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
