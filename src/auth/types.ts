/** App auth surface — swap stub for Clerk without changing nav UI. */

export type AuthUser = {
  id: string
  displayName: string
  email?: string | null
  imageUrl?: string | null
  /** Neon `u.i` after /auth/me sync */
  dbId?: number
  username?: string
}

export type AuthContextValue = {
  /** True once the auth provider has finished its first load. */
  isLoaded: boolean
  isSignedIn: boolean
  user: AuthUser | null
  /** Clerk session JWT for `Authorization: Bearer` on API calls. */
  getToken: () => Promise<string | null>
  signIn: () => void
  signOut: () => void
  /** `clerk` when wired; `stub` until Clerk is integrated. */
  provider: 'stub' | 'clerk'
}
