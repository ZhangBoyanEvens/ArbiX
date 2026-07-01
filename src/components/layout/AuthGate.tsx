import { Spin } from 'antd'
import type { ReactNode } from 'react'
import { useAppAuth } from '../../auth'

type AuthGateProps = {
  children: ReactNode
  signedOut: ReactNode
}

/** Wait for Clerk before rendering signed-in data views. */
export function AuthGate({ children, signedOut }: AuthGateProps) {
  const { isLoaded, isSignedIn } = useAppAuth()

  if (!isLoaded) {
    return (
      <div className="auth-gate">
        <Spin size="large" />
      </div>
    )
  }

  if (!isSignedIn) return <>{signedOut}</>

  return <>{children}</>
}
