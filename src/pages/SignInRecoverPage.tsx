import { SignIn } from '@clerk/react'
import { Link } from 'react-router-dom'
import '../auth/glassAuth.css'

/** Clerk-hosted reset / MFA steps when the custom glass form cannot complete the flow. */
export function SignInRecoverPage() {
  return (
    <div className="glass-auth-page">
      <Link className="glass-auth-back" to="/sign-in">
        ← Back to login
      </Link>
      <div className="glass-auth-stage" style={{ maxWidth: '26rem' }}>
        <div className="glass-auth-card" style={{ padding: '1.25rem 1.25rem 1.75rem' }}>
          <p className="glass-auth-hint" style={{ marginBottom: '1rem' }}>
            Use the form below for password reset or additional sign-in steps from Clerk.
          </p>
          <SignIn
            path="/sign-in/recover"
            routing="path"
            signUpUrl="/sign-up"
            fallbackRedirectUrl="/"
          />
        </div>
      </div>
    </div>
  )
}
