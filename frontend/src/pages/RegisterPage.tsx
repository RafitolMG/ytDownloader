import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { Link, Navigate, useLocation, useNavigate, type Location } from 'react-router-dom'
import { UserPlus } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { FormAlert, LangSwitch, LoginField, authLinkClass, type AuthLocationState } from '@/features/auth/AuthForm'
import { Logo } from '@/app/shell/Sidebar'
import { Button } from '@/shared/ui/Button'
import { useT, type MsgKey } from '@/shared/i18n'
import { ApiError } from '@/shared/api/client'
import type { RegisterForm } from '@/shared/api/types'

type Field = keyof RegisterForm

/** In form order: after a failed attempt the first flagged one gets the focus. */
const FIELDS: Field[] = ['name', 'surname', 'username', 'email', 'password', 'code']
const EMPTY: RegisterForm = { name: '', surname: '', username: '', email: '', password: '', code: '' }

const LABEL: Record<Field, MsgKey> = {
  name: 'register.name',
  surname: 'register.surname',
  username: 'register.username',
  email: 'register.email',
  password: 'register.password',
  code: 'register.code',
}
const HINT: Partial<Record<Field, MsgKey>> = {
  password: 'register.passwordHint',
  code: 'register.codeHint',
}
const INPUT: Record<Field, InputHTMLAttributes<HTMLInputElement>> = {
  name: { autoComplete: 'given-name', autoCapitalize: 'words', maxLength: 100 },
  surname: { autoComplete: 'family-name', autoCapitalize: 'words', maxLength: 100 },
  username: { autoComplete: 'username', autoCapitalize: 'none', spellCheck: false, maxLength: 50 },
  email: { type: 'email', autoComplete: 'email', autoCapitalize: 'none', spellCheck: false, maxLength: 255 },
  password: { type: 'password', autoComplete: 'new-password', maxLength: 100 },
  // No maxLength: a pasted "246 810" would lose its last digit before the
  // spaces are dropped.
  code: { inputMode: 'numeric', autoComplete: 'one-time-code', spellCheck: false },
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const within = (s: string, min: number, max: number) => s.length >= min && s.length <= max

/** The server's own limits (backend/src/api/auth_routes.py), so the button
 *  only lights up for a form it would take. */
function fieldOk(f: Field, v: string): boolean {
  switch (f) {
    case 'name':
    case 'surname':
      return within(v.trim(), 1, 100)
    case 'username':
      return within(v.trim(), 3, 50)
    case 'email':
      return v.trim().length <= 255 && EMAIL.test(v.trim())
    case 'password':
      return within(v, 8, 100)
    case 'code':
      return /^\d{6}$/.test(v)
  }
}

/** Fields the server flagged, each with its message ('' = just highlight it). */
type Flags = Partial<Record<Field, MsgKey | ''>>

/** Turn a failed sign-up into a message for the form and/or its fields. */
function explain(e: unknown): { alert: MsgKey | null; flags: Flags } {
  const detail = e instanceof ApiError ? e.detail : ''
  if (detail === 'bad_code') return { alert: null, flags: { code: 'register.badCode' } }
  if (detail === 'username_taken') return { alert: null, flags: { username: 'register.usernameTaken' } }
  if (detail === 'email_taken') return { alert: null, flags: { email: 'register.emailTaken' } }
  if (detail.startsWith('invalid:')) {
    const bad = detail.slice('invalid:'.length).split(',')
    const flags: Flags = {}
    for (const f of FIELDS) if (bad.includes(f)) flags[f] = ''
    if (Object.keys(flags).length) return { alert: 'register.invalid', flags }
  }
  if (e instanceof ApiError && e.status === 429) return { alert: 'register.tooMany', flags: {} }
  if (e instanceof ApiError && e.status === 503) return { alert: 'login.unreachable', flags: {} }
  return { alert: 'register.error', flags: {} }
}

export default function RegisterPage() {
  const t = useT()
  const { user, register, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation() as Location & { state: AuthLocationState | null }
  const redirectTo = location.state?.from ?? '/'

  // Hooks stay above the early return below (see LoginPage).
  const [form, setForm] = useState<RegisterForm>(EMPTY)
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({})
  const [flags, setFlags] = useState<Flags>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<MsgKey | null>(null)
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({})
  // Focus once the render with the new aria-invalid/description is in, so a
  // screen reader reads the field together with what's wrong with it.
  const focusNext = useRef<Field | null>(null)
  useEffect(() => {
    if (!focusNext.current) return
    inputs.current[focusNext.current]?.focus()
    focusNext.current = null
  })

  if (!loading && user) return <Navigate to={redirectTo} replace />

  const ready = FIELDS.every((f) => fieldOk(f, form[f]) && flags[f] === undefined)

  const onChange = (f: Field, value: string) => {
    setForm((prev) => ({ ...prev, [f]: f === 'code' ? value.replace(/\D/g, '').slice(0, 6) : value }))
    if (flags[f] !== undefined) {
      setFlags((prev) => {
        const next = { ...prev }
        delete next[f]
        return next
      })
    }
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setErr(null)
    try {
      await register({
        name: form.name.trim(),
        surname: form.surname.trim(),
        username: form.username.trim(),
        email: form.email.trim(),
        password: form.password,
        code: form.code,
      })
      navigate(redirectTo, { replace: true })
    } catch (e) {
      const failure = explain(e)
      setErr(failure.alert)
      setFlags(failure.flags)
      // The code rotates every few minutes: a rejected one is no use again.
      if (failure.flags.code !== undefined) setForm((prev) => ({ ...prev, code: '' }))
      focusNext.current = FIELDS.find((f) => failure.flags[f] !== undefined) ?? null
    } finally {
      setBusy(false)
    }
  }

  const field = (f: Field, extra?: InputHTMLAttributes<HTMLInputElement>) => {
    const flag = flags[f]
    const invalid = flag !== undefined || (Boolean(touched[f]) && form[f] !== '' && !fieldOk(f, form[f]))
    const hint = HINT[f]
    const note = flag ? t(flag) : hint ? t(hint) : null
    const noteId = `register-${f}-note`
    return (
      <LoginField label={t(LABEL[f])} note={note} noteId={noteId} noteIsError={invalid}>
        <input
          ref={(el) => {
            inputs.current[f] = el
          }}
          type="text"
          {...INPUT[f]}
          {...extra}
          value={form[f]}
          onChange={(e) => onChange(f, e.target.value)}
          onBlur={() => setTouched((prev) => (prev[f] ? prev : { ...prev, [f]: true }))}
          aria-invalid={invalid || undefined}
          aria-describedby={note ? noteId : undefined}
          className="login-input"
        />
      </LoginField>
    )
  }

  const backToLogin = (e: React.MouseEvent) => {
    // Opened from the login page: step back to it rather than stacking another.
    if (!location.state?.fromLogin || e.metaKey || e.ctrlKey || e.shiftKey) return
    e.preventDefault()
    navigate(-1)
  }

  return (
    <div className="login-screen">
      <form
        onSubmit={onSubmit}
        noValidate
        className="login-form login-form-wide animate-sheet-in"
        aria-label={t('register.title')}
      >
        <div className="mb-8 flex justify-center">
          <Logo hero />
        </div>
        <h1 className="section-title mb-6 text-center">{t('register.title')}</h1>

        <div className="sm:grid sm:grid-cols-2 sm:gap-x-4">
          {field('name', { autoFocus: true })}
          {field('surname')}
        </div>
        {field('username')}
        {field('email')}
        {field('password')}
        {field('code')}

        {err && <FormAlert>{t(err)}</FormAlert>}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="mt-2 w-full"
          icon={<UserPlus className="size-5" aria-hidden />}
          busy={busy}
          disabled={!ready}
        >
          {busy ? t('register.submitting') : t('register.submit')}
        </Button>

        <Link
          to="/login"
          state={{ from: location.state?.from } satisfies AuthLocationState}
          replace
          onClick={backToLogin}
          className={authLinkClass}
        >
          {t('register.haveAccount')}
        </Link>
      </form>
      <LangSwitch />
    </div>
  )
}
