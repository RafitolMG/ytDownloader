import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, type Location } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, LogIn } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { FormAlert, LangSwitch, LoginField, authLinkClass, type AuthLocationState } from '@/features/auth/AuthForm'
import { Logo } from '@/app/shell/Sidebar'
import { Button } from '@/shared/ui/Button'
import { useT } from '@/shared/i18n'
import { ApiError, api } from '@/shared/api/client'

export default function LoginPage() {
  const t = useT()
  const { user, login, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation() as Location & { state: AuthLocationState | null }
  const redirectTo = location.state?.from ?? '/'

  // All hooks must run unconditionally and in a stable order — keep them above
  // the early return below, or React crashes the whole tree with "rendered
  // fewer hooks than expected" the moment `user` flips truthy (e.g. right after
  // a successful login, or when an authenticated user opens /login).
  const [usernameOrEmail, setUsernameOrEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // Asked again on every visit: an answer kept from before a server update
  // would keep offering the old way to sign up until the app restarts.
  const authConfig = useQuery({
    queryKey: ['auth-config'],
    queryFn: api.authConfig,
    staleTime: 0,
  })
  // Sign up in the app unless the server says it can't take one (a backend
  // from before in-app sign-ups, which only offers HomeAuth's own page).
  const externalRegister = authConfig.data && !authConfig.data.register ? authConfig.data.register_url : null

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

        {err && <FormAlert>{err}</FormAlert>}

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

        {externalRegister ? (
          <a href={externalRegister} target="_blank" rel="noopener noreferrer" className={authLinkClass}>
            {t('login.register')} <ArrowUpRight className="inline-icon" aria-hidden />
          </a>
        ) : (
          <Link to="/register" state={{ from: location.state?.from, fromLogin: true } satisfies AuthLocationState} className={authLinkClass}>
            {t('login.register')}
          </Link>
        )}
      </form>
      <LangSwitch />
    </div>
  )
}
