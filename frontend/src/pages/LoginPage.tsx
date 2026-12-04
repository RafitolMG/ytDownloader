import { useState } from 'react'
import { Navigate, useLocation, useNavigate, type Location } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { Logo } from '@/app/shell/Sidebar'
import { Button } from '@/shared/ui/Button'
import { setLangPref, useLang, useT } from '@/shared/i18n'
import { ApiError, api } from '@/shared/api/client'

type LocationState = { from?: string }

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

  const authConfig = useQuery({
    queryKey: ['auth-config'],
    queryFn: api.authConfig,
    staleTime: Infinity,
  })

  // Already authenticated? Skip the form.
  if (!loading && user) return <Navigate to={redirectTo} replace />

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!usernameOrEmail.trim() || !password) return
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
      <form onSubmit={onSubmit} className="login-card animate-sheet-in" aria-labelledby="login-title">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo />
          <p className="mt-3 text-sm text-ink-mid">{t('login.tagline')}</p>
        </div>
        <h1 id="login-title" className="mb-5 text-xl font-bold text-ink-hi">
          {t('login.title')}
        </h1>

        <label className="mb-4 flex flex-col gap-1.5">
          <span className="field-label">{t('login.user')}</span>
          <input
            type="text"
            value={usernameOrEmail}
            onChange={(e) => setUsernameOrEmail(e.target.value)}
            autoComplete="username"
            autoFocus
            spellCheck={false}
            autoCapitalize="none"
            className="input"
          />
        </label>
        <label className="mb-6 flex flex-col gap-1.5">
          <span className="field-label">{t('login.password')}</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="input" />
        </label>

        {err && (
          <p role="alert" className="mb-4 rounded-sm border border-crit/50 bg-crit/10 px-3 py-2 text-sm text-ink-hi">
            {err}
          </p>
        )}

        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy} disabled={!usernameOrEmail.trim() || !password}>
          {busy ? t('login.submitting') : t('login.submit')}
        </Button>

        {authConfig.data?.register_url && (
          <a
            href={authConfig.data.register_url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 block text-center text-sm font-semibold text-cool hover:underline"
          >
            {t('login.register')} <ArrowUpRight className="inline-icon" aria-hidden />
          </a>
        )}
      </form>
      <LangSwitch />
    </div>
  )
}

/** The gate is the first screen a new device sees: let it switch language
 *  before signing in. */
function LangSwitch() {
  const lang = useLang()
  return (
    <div className="mt-6 flex gap-2">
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
