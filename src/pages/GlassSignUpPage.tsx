import { ClerkLoaded, useSignUp } from '@clerk/react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { formatClerkError } from '../auth/formatClerkError'
import '../auth/glassAuth.css'

function IconUser() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  )
}

function IconLock() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  )
}

function IconMail() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  )
}

function GlassSignUpForm() {
  const { signUp } = useSignUp()
  const navigate = useNavigate()
  const formId = useId()
  const verifyFormId = useId()

  const [phase, setPhase] = useState<'form' | 'verify'>('form')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault()
    setFormError(null)
    if (!signUp) {
      setFormError('Auth is not ready. Try again in a moment.')
      return
    }
    const addr = email.trim()
    if (!addr || !password) {
      setFormError('Enter email and password.')
      return
    }
    if (password !== confirm) {
      setFormError('Passwords do not match.')
      return
    }

    setBusy(true)
    try {
      const { error: createErr } = await signUp.create({
        emailAddress: addr,
        password,
      })
      if (createErr) {
        setFormError(formatClerkError(createErr))
        return
      }

      const { error: finErr } = await signUp.finalize({
        navigate: async (to) => {
          navigate(typeof to === 'string' ? to : String(to))
        },
      })
      if (!finErr) {
        navigate('/')
        return
      }

      const { error: sendErr } = await signUp.verifications.sendEmailCode()
      if (sendErr) {
        setFormError(formatClerkError(sendErr))
        return
      }
      setPhase('verify')
    } catch (err) {
      setFormError(formatClerkError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault()
    setFormError(null)
    if (!signUp) return
    const c = code.trim()
    if (!c) {
      setFormError('Enter the verification code from your email.')
      return
    }

    setBusy(true)
    try {
      const { error: verErr } = await signUp.verifications.verifyEmailCode({ code: c })
      if (verErr) {
        setFormError(formatClerkError(verErr))
        return
      }

      const { error: finErr } = await signUp.finalize({
        navigate: async (to) => {
          navigate(typeof to === 'string' ? to : String(to))
        },
      })
      if (finErr) {
        setFormError(formatClerkError(finErr))
        return
      }
      navigate('/')
    } catch (err) {
      setFormError(formatClerkError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Link className="glass-auth-back" to="/">
        ← Back to app
      </Link>
      <div className="glass-auth-stage">
        <div className="glass-auth-card">
          <div className="glass-auth-avatar-badge" aria-hidden>
            <IconUser />
          </div>
          {formError ? (
            <p className="glass-auth-error" role="alert">
              {formError}
            </p>
          ) : null}

          {phase === 'form' ? (
            <form
              id={formId}
              className="glass-auth-form"
              onSubmit={(e) => void handleRegister(e)}
            >
              <div className="glass-auth-field">
                <span className="glass-auth-field-icon">
                  <IconMail />
                </span>
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="Email ID"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="glass-auth-field">
                <span className="glass-auth-field-icon">
                  <IconLock />
                </span>
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="glass-auth-field">
                <span className="glass-auth-field-icon">
                  <IconLock />
                </span>
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Confirm password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  disabled={busy}
                />
              </div>
              <p className="glass-auth-hint">
                Already have an account?{' '}
                <Link className="glass-auth-link-inline" to="/sign-in">
                  Sign in
                </Link>
              </p>
            </form>
          ) : (
            <>
              <p className="glass-auth-hint" style={{ marginBottom: '0.5rem' }}>
                We sent a code to <strong>{email.trim()}</strong>.
              </p>
              <form
                id={verifyFormId}
                className="glass-auth-form"
                onSubmit={(e) => void handleVerify(e)}
              >
                <div className="glass-auth-field">
                  <span className="glass-auth-field-icon">
                    <IconMail />
                  </span>
                  <input
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="Email code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <button
                  type="button"
                  className="glass-auth-forgot"
                  style={{ alignSelf: 'center', width: '100%', textAlign: 'center' }}
                  disabled={busy}
                  onClick={() => {
                    setPhase('form')
                    setCode('')
                    setFormError(null)
                  }}
                >
                  Use a different email
                </button>
              </form>
            </>
          )}
        </div>
        <button
          type="submit"
          form={phase === 'form' ? formId : verifyFormId}
          className="glass-auth-submit"
          disabled={busy}
        >
          {busy ? '…' : phase === 'form' ? 'Register' : 'Verify'}
        </button>
      </div>
    </>
  )
}

export function GlassSignUpPage() {
  return (
    <div className="glass-auth-page">
      <ClerkLoaded>
        <GlassSignUpForm />
      </ClerkLoaded>
    </div>
  )
}
