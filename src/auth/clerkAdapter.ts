import type { AuthContextValue, AuthUser } from './types'

export type ClerkAuthBridgeInput = {
  isLoaded: boolean
  isSignedIn: boolean
  getToken: (opts?: { template?: string }) => Promise<string | null>
  signOut: () => void | Promise<void>
  openSignIn?: () => void
  user: {
    id: string
    fullName?: string | null
    primaryEmailAddress?: { emailAddress: string } | null
    imageUrl?: string
    dbId?: number
    username?: string
  } | null
}

function mapClerkUser(user: ClerkAuthBridgeInput['user']): AuthUser | null {
  if (!user) return null
  const email = user.primaryEmailAddress?.emailAddress ?? null
  const displayName =
    user.fullName?.trim() ||
    email?.split('@')[0] ||
    'User'
  return {
    id: user.id,
    displayName,
    email,
    imageUrl: user.imageUrl ?? null,
    dbId: user.dbId,
    username: user.username,
  }
}

export function createClerkAuthValue(input: ClerkAuthBridgeInput): AuthContextValue {
  const { isLoaded, isSignedIn, getToken, signOut, openSignIn, user } = input
  return {
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    user: isSignedIn ? mapClerkUser(user) : null,
    provider: 'clerk',
    getToken: () => getToken(),
    signIn: () => {
      openSignIn?.()
    },
    signOut: () => {
      void signOut()
    },
  }
}
