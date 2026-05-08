import { ClerkLoaded, useSignIn } from '@clerk/react'
import { useEffect, useId, useState } from 'react'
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

function GlassSignInForm() {
  const { signIn } = useSignIn()
  const navigate = useNavigate()
  const formId = useId()

  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem('glass_auth_remember_email') ?? ''
    } catch {
      return ''
    }
  })
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (!remember) {
      try {
        localStorage.removeItem('glass_auth_remember_email')
      } catch {
        /* ignore */
      }
    }
  }, [remember])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setFormError(null)
    if (!signIn) {
      setFormError('Auth is not ready. Try again in a moment.')
      return
    }
    const id = email.trim()
    if (!id || !password) {
      setFormError('Enter email and password.')
      return
    }

    setBusy(true)
    try {
      const { error: createErr } = await signIn.create({
        identifier: id,
        password,
      })
      if (createErr) {
        setFormError(formatClerkError(createErr))
        return
      }
      const { error: finErr } = await signIn.finalize({
        navigate: async (to) => {
          navigate(typeof to === 'string' ? to : String(to))
        },
      })
      if (finErr) {
        setFormError(formatClerkError(finErr))
        return
      }
      if (remember) {
        try {
          localStorage.setItem('glass_auth_remember_email', id)
        } catch {
          /* ignore */
        }
      } else {
        try {
          localStorage.removeItem('glass_auth_remember_email')
        } catch {
          /* ignore */
        }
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
          <form
            id={formId}
            className="glass-auth-form"
            onSubmit={(e) => void handleSubmit(e)}
          >
            <div className="glass-auth-field">
              <span className="glass-auth-field-icon">
                <IconUser />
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
                autoComplete="current-password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
              />
            </div>
            <div className="glass-auth-row">
              <label className="glass-auth-remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  disabled={busy}
                />
                Remember me
              </label>
              <Link className="glass-auth-forgot" to="/sign-in/recover">
                Forgot Password?
              </Link>
            </div>
          </form>
        </div>
        <button
          type="submit"
          form={formId}
          className="glass-auth-submit"
          disabled={busy}
        >
          {busy ? '…' : 'Login'}
        </button>
      </div>
    </>
  )
}

export function GlassSignInPage() {
  return (
    <div className="glass-auth-page">
      <ClerkLoaded>
        <GlassSignInForm />
      </ClerkLoaded>
    </div>
  )
}
