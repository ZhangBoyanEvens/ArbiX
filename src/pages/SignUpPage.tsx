import { SignUp } from '@clerk/react'
import { Link } from 'react-router-dom'

export function SignUpPage() {
  return (
    <div className="auth-page">
      <div className="auth-page-inner">
        <Link className="auth-back" to="/">
          ← Back to app
        </Link>
        <SignUp
          path="/sign-up"
          routing="path"
          signInUrl="/sign-in"
          fallbackRedirectUrl="/"
          appearance={{
            elements: {
              rootBox: 'auth-clerk-root',
              card: 'auth-clerk-card',
            },
          }}
        />
      </div>
    </div>
  )
}
