/** User-facing message from Clerk `ClerkError` / `ClerkAPIResponseError`. */
export function formatClerkError(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return 'Something went wrong. Please try again.'
  }
  const e = err as {
    errors?: Array<{ longMessage?: string; message: string }>
    longMessage?: string
    message?: string
  }
  const first = e.errors?.[0]
  const msg =
    first?.longMessage ??
    first?.message ??
    e.longMessage ??
    e.message ??
    'Something went wrong. Please try again.'
  return String(msg).trim()
}
