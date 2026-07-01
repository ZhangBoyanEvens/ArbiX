import { useAuth, useClerk, useUser } from '@clerk/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createClerkAuthValue } from './clerkAdapter'
import { AuthContext } from './authContext'
import { syncNeonUser } from './syncNeonUser'
import { clearCachedToken } from './tokenCache'

type ClerkAuthBridgeProps = {
  children: ReactNode
}

/** Maps Clerk hooks into `useAppAuth()` for API calls and shared app state. */
export function ClerkAuthBridge({ children }: ClerkAuthBridgeProps) {
  const { isLoaded, isSignedIn, getToken, signOut } = useAuth()
  const { user } = useUser()
  const clerk = useClerk()
  const [neonProfile, setNeonProfile] = useState<{
    dbId: number
    username: string
  } | null>(null)

  const getTokenRef = useRef(getToken)
  getTokenRef.current = getToken
  const signOutRef = useRef(signOut)
  signOutRef.current = signOut
  const clerkRef = useRef(clerk)
  clerkRef.current = clerk

  const stableGetToken = useCallback(
    () => getTokenRef.current(),
    [],
  )
  const stableSignOut = useCallback(() => {
    clearCachedToken()
    void signOutRef.current()
  }, [])
  const stableSignIn = useCallback(() => {
    clerkRef.current.openSignIn({})
  }, [])

  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      clearCachedToken()
      setNeonProfile(null)
      return
    }
    let cancelled = false
    void syncNeonUser(stableGetToken).then((profile) => {
      if (cancelled || !profile) return
      setNeonProfile({ dbId: profile.id, username: profile.username })
    })
    return () => {
      cancelled = true
    }
  }, [isLoaded, isSignedIn, stableGetToken, user?.id])

  const userEmail = user?.primaryEmailAddress?.emailAddress ?? null

  const userPayload = useMemo(
    () =>
      user
        ? {
            id: user.id,
            fullName: user.fullName,
            primaryEmailAddress: user.primaryEmailAddress,
            imageUrl: user.imageUrl,
            dbId: neonProfile?.dbId,
            username: neonProfile?.username,
          }
        : null,
    [
      user?.id,
      user?.fullName,
      user?.imageUrl,
      userEmail,
      neonProfile?.dbId,
      neonProfile?.username,
    ],
  )

  const value = useMemo(
    () =>
      createClerkAuthValue({
        isLoaded,
        isSignedIn: Boolean(isSignedIn),
        getToken: stableGetToken,
        signOut: stableSignOut,
        openSignIn: stableSignIn,
        user: userPayload,
      }),
    [isLoaded, isSignedIn, stableGetToken, stableSignOut, stableSignIn, userPayload],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
