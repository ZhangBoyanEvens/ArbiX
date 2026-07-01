/** API base for Vite dev proxy (see vite.config.ts). */
export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return normalized
}
