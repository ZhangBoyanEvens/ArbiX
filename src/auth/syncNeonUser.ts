import { apiUrl } from '../lib/apiBase'

export type NeonUserProfile = {
  id: number
  username: string
  clerk_id: string | null
  email: string | null
}

/** Upsert Clerk user into Neon via GET /auth/me (Bearer = Clerk session JWT). */
export async function syncNeonUser(
  getToken: () => Promise<string | null>,
): Promise<NeonUserProfile | null> {
  const token = await getToken()
  if (!token) return null

  const res = await fetch(apiUrl('/auth/me'), {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) return null
  return (await res.json()) as NeonUserProfile
}
