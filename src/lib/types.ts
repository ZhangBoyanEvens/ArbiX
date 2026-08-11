export type NavId =
  | 'home'
  | 'tasks'
  | 'results'
  | 'history'
  | 'analytics'
  | 'settings'
  | 'arbixdbd'

export type TaskResult = {
  status: 'pending' | 'error' | 'ok'
  message?: string
  listings?: ListingRow[]
  listing_count?: number | null
}

export type TaskRow = {
  id: string
  task_name: string
  item: string
  description: string
  scrape_mode: 'basic' | 'advanced' | 'browser'
  quantity: number
  ai_insight: 'on' | 'off'
  enabled: boolean
  price_min: number | null
  price_max: number | null
  scrape_interval: string | null
  created_at: number
  result: TaskResult
  last_job_id: string | null
}

export type ListingRow = {
  price?: string
  condition?: string
  url?: string
  image_url?: string
  ai_match_score?: number | null
  brand?: string | null
}

export type HealthResponse = { ok: boolean }

export type IntegrationStatus = {
  configured?: boolean
  reachable?: boolean
  issuer?: string | null
  neon_linked?: boolean
  api_base?: string
  default_model?: string
}

export type RunTaskResponse = {
  task: TaskRow
  job_id: string
  status: 'completed' | 'running' | 'failed'
}

export type TaskPatchBody = Partial<
  Pick<
    TaskRow,
    | 'task_name'
    | 'item'
    | 'description'
    | 'scrape_mode'
    | 'quantity'
    | 'ai_insight'
    | 'enabled'
    | 'price_min'
    | 'price_max'
    | 'scrape_interval'
  >
>

export type AnalyticsDashboard = {
  metrics: {
    medianPrice: { value: number | null; delta: number | null }
    averagePrice: { value: number | null; delta: number | null }
  }
  performanceSeries: {
    id: string
    label: string
    data: { x: string; y: number }[]
  }[]
  countries: { id: string; label: string; value: number; delta?: number }[]
}
