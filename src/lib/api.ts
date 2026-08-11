import { apiUrl } from './apiBase'
import { clearCachedToken } from '../auth/tokenCache'
import type {
  AnalyticsDashboard,
  HealthResponse,
  IntegrationStatus,
  RunTaskResponse,
  TaskRow,
} from './types'

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

type FetchOpts = RequestInit & {
  authHeaders?: Record<string, string>
  timeoutMs?: number
}

export async function apiFetch<T>(path: string, opts: FetchOpts = {}): Promise<T> {
  const { authHeaders, headers, timeoutMs = 15_000, ...rest } = opts
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(apiUrl(path), {
      ...rest,
      signal: controller.signal,
      headers: {
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...authHeaders,
        ...headers,
      },
    })
    if (!res.ok) {
      let detail = res.statusText
      try {
        const body = (await res.json()) as { detail?: string }
        if (body.detail) detail = body.detail
      } catch {
        /* ignore */
      }
      throw new ApiError(res.status, detail)
    }
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(408, 'Request timed out — is the API running on :8080?')
    }
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

export async function apiFetchWithAuthRetry<T>(
  path: string,
  authHeaders: Record<string, string>,
  refreshAuthHeaders: () => Promise<Record<string, string>>,
  opts: Omit<FetchOpts, 'authHeaders'> = {},
): Promise<T> {
  try {
    return await apiFetch<T>(path, { ...opts, authHeaders })
  } catch (err) {
    if (
      err instanceof ApiError &&
      err.status === 401 &&
      /clerk token/i.test(err.message)
    ) {
      clearCachedToken()
      const fresh = await refreshAuthHeaders()
      if (fresh.Authorization && fresh.Authorization !== authHeaders.Authorization) {
        return apiFetch<T>(path, { ...opts, authHeaders: fresh })
      }
    }
    throw err
  }
}

export function fetchHealth() {
  return apiFetch<HealthResponse>('/health')
}

export function fetchDeepseekStatus() {
  return apiFetch<IntegrationStatus>('/integrations/deepseek')
}

export function fetchClerkStatus() {
  return apiFetch<IntegrationStatus>('/integrations/clerk')
}

export function fetchDatabaseStatus() {
  return apiFetch<IntegrationStatus>('/integrations/database')
}

export type ArbixDbStats = {
  configured?: boolean
  reachable?: boolean
  error?: string
  tables?: string[]
  counts?: {
    users: number
    tasks: number
    tasks_ok: number
    price_snapshots: number
  }
  recent_tasks?: {
    id: string
    task_name: string
    result_status: string
    uid: number
    created_at: number
  }[]
}

export function fetchArbixDbStats() {
  return apiFetch<ArbixDbStats>('/integrations/database/arbix-stats')
}

export function fetchTasks(
  authHeaders: Record<string, string>,
  refreshAuthHeaders?: () => Promise<Record<string, string>>,
) {
  if (refreshAuthHeaders) {
    return apiFetchWithAuthRetry<{ tasks: TaskRow[] }>(
      '/tasks',
      authHeaders,
      refreshAuthHeaders,
    )
  }
  return apiFetch<{ tasks: TaskRow[] }>('/tasks', { authHeaders })
}

export function fetchTask(taskId: string, authHeaders: Record<string, string>) {
  return apiFetch<TaskRow>(`/tasks/${encodeURIComponent(taskId)}`, {
    authHeaders,
    timeoutMs: 60_000,
  })
}

export function createTask(
  authHeaders: Record<string, string>,
  body: Record<string, unknown>,
) {
  return apiFetch<TaskRow>('/tasks', {
    method: 'POST',
    authHeaders,
    body: JSON.stringify(body),
  })
}

export function patchTask(
  taskId: string,
  authHeaders: Record<string, string>,
  body: Record<string, unknown>,
) {
  return apiFetch<TaskRow>(`/tasks/${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    authHeaders,
    body: JSON.stringify(body),
  })
}

export function runTask(taskId: string, authHeaders: Record<string, string>) {
  return apiFetch<RunTaskResponse>(
    `/tasks/${encodeURIComponent(taskId)}/run`,
    {
      method: 'POST',
      authHeaders,
      timeoutMs: 130_000,
    },
  )
}

export function fetchAnalytics(
  params: URLSearchParams,
  authHeaders?: Record<string, string>,
) {
  return apiFetch<AnalyticsDashboard>(`/analytics/dashboard?${params}`, {
    authHeaders,
  })
}
