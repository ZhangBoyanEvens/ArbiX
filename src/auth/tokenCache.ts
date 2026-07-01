let cached: { token: string; expiresAt: number } | null = null

function jwtExpiresAtMs(token: string): number | null {
  try {
    const segment = token.split('.')[1]
    if (!segment) return null
    const payload = JSON.parse(
      atob(segment.replace(/-/g, '+').replace(/_/g, '/')),
    ) as { exp?: unknown }
    if (typeof payload.exp === 'number') return payload.exp * 1000
  } catch {
    return null
  }
  return null
}

export function readCachedToken(): string | null {
  if (!cached) return null
  if (cached.expiresAt <= Date.now()) {
    cached = null
    return null
  }
  const jwtExp = jwtExpiresAtMs(cached.token)
  if (jwtExp != null && jwtExp <= Date.now() + 5_000) {
    cached = null
    return null
  }
  return cached.token
}

/** Cache Clerk session JWT until shortly before its `exp` claim. */
export function writeCachedToken(token: string): void {
  const jwtExp = jwtExpiresAtMs(token)
  const bufferMs = 10_000
  const ttlFromJwt =
    jwtExp != null ? Math.max(0, jwtExp - Date.now() - bufferMs) : 45_000
  cached = {
    token,
    expiresAt: Date.now() + Math.min(ttlFromJwt, 45_000),
  }
}

export function clearCachedToken(): void {
  cached = null
}
