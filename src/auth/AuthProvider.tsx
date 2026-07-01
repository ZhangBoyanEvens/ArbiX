import { useCallback, useContext, useRef } from 'react'
import { AuthContext } from './authContext'
import { clearCachedToken, readCachedToken, writeCachedToken } from './tokenCache'
import type { AuthContextValue } from './types'

export function useAppAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAppAuth must be used within ClerkAuthBridge')
  }
  return ctx
}

const TOKEN_TIMEOUT_MS = 12_000

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out`))
    }, ms)
    promise
      .then((value) => {
        window.clearTimeout(timer)
        resolve(value)
      })
      .catch((err) => {
        window.clearTimeout(timer)
        reject(err)
      })
  })
}

/** Bearer header for fetch() to your FastAPI backend. */
export function useAuthHeaders(): () => Promise<Record<string, string>> {
  const { isLoaded, isSignedIn, getToken } = useAppAuth()
  const getTokenRef = useRef(getToken)
  getTokenRef.current = getToken

  return useCallback(async (): Promise<Record<string, string>> => {
    if (!isLoaded || !isSignedIn) return {}
    const cached = readCachedToken()
    if (cached) return { Authorization: `Bearer ${cached}` }
    try {
      const token = await withTimeout(
        getTokenRef.current(),
        TOKEN_TIMEOUT_MS,
        'Session token',
      )
      if (!token) return {}
      writeCachedToken(token)
      return { Authorization: `Bearer ${token}` }
    } catch {
      clearCachedToken()
      return {}
    }
  }, [isLoaded, isSignedIn])
}