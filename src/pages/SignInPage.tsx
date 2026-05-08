import { SignIn } from '@clerk/react'
import { Link } from 'react-router-dom'

export function SignInPage() {
  return (
    <div className="auth-page">
      <div className="auth-page-inner">
        <Link className="auth-back" to="/">
          ← Back to app
        </Link>
        <SignIn
          path="/sign-in"
          routing="path"
          signUpUrl="/sign-up"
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
