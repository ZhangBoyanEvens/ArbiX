import { Show, UserButton, useUser } from '@clerk/react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react'
import { Link } from 'react-router-dom'
import './App.css'
import './shell/glassHunterShell.css'
import {
  computePriceStats,
  formatAvgListedDuration,
  formatMoney,
} from './priceStats'

const apiBase =
  (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '') ||
  'http://127.0.0.1:8080'

/** Carousell CDN 在浏览器里易被防盗链拦截；走后端代理更稳。 */
function listingThumbnailSrc(rawUrl: string, base: string): string {
  const u = rawUrl.trim()
  if (!u) return ''
  if (u.includes('/proxy-listing-image')) return u
  const lower = u.toLowerCase()
  if (
    lower.includes('karousell.com') ||
    lower.includes('carousell.sg') ||
    lower.includes('carousell.com')
  ) {
    return `${base}/proxy-listing-image?url=${encodeURIComponent(u)}`
  }
  return u
}

type NavId =
  | 'home'
  | 'task'
  | 'accounts'
  | 'results'
  | 'logs'
  | 'settings'

type ScrapeMode = 'basic' | 'advanced' | 'browser'

type ListingRow = {
  price: string
  condition: string
  url: string
  imageUrl: string
  ai_match_score: number | null
  /** Inferred from listing title when AI scoring runs; null if unknown */
  brand: string | null
}

type ScrapeState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ok'
      listings: ListingRow[]
      /** Mean hours since listing post; null if crawler could not parse times */
      avgListedHours: number | null
    }

/** Per-task run state: pending / running / error / ok */
type TaskResult =
  | { status: 'pending' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ok'; listings: ListingRow[] }

type AiInsightOption = 'on' | 'off'

type TaskRecord = {
  id: string
  /** Display name only; not sent as the search query */
  taskName: string
  item: string
  description: string
  scrapeMode: ScrapeMode
  quantity: number
  aiInsight: AiInsightOption
  /** Scheduler / worker toggle (UI); off disables Start) */
  enabled: boolean
  createdAt: number
  result: TaskResult
}

function clampQuantity(n: number): number {
  if (Number.isNaN(n) || n < 1) return 1
  if (n > 200) return 200
  return Math.floor(n)
}

function buildSearchQuery(item: string, description: string): string {
  const a = item.trim()
  const b = description.trim()
  if (a && b) return `${a} ${b}`
  return a || b
}

function aiCriteriaTag(item: string, description: string): string {
  const base = buildSearchQuery(item, description)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 22)
  return base ? `${base}_criteria…` : 'custom_criteria…'
}

function scrapeModeShort(mode: ScrapeMode): string {
  switch (mode) {
    case 'basic':
      return 'Basic'
    case 'advanced':
      return 'HTTP'
    case 'browser':
      return 'Browser'
    default:
      return 'Auto'
  }
}

function taskRunShortLabel(r: TaskResult): string {
  switch (r.status) {
    case 'pending':
      return 'IDLE'
    case 'loading':
      return 'RUNNING'
    case 'ok':
      return 'DONE'
    case 'error':
      return 'ERROR'
    default:
      return 'IDLE'
  }
}

function newId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return `task-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

const SCRAPE_LABELS: Record<ScrapeMode, string> = {
  basic: 'Basic (urllib + regex)',
  advanced: 'Advanced (HTTP + BeautifulSoup)',
  browser: 'Browser (Playwright)',
}

/** Carousell MOBILE certified catalog keywords (substring match, case/space-insensitive). */
const CERTIFIED_STORE_KEYWORD_FRAGMENTS: readonly string[] = [
  'iphone',
  'ipad',
  'macbook',
  'samsung',
  'galaxywatch',
  'galaxy',
  'pixel',
  'oppo',
  'honor',
  'xiaomi',
  'applewatch',
  'smartwatch',
  'tablet',
  'laptop',
  'smartphone',
]

const CAROUSELL_MOBILE_DIRECT_URL = 'https://www.carousellmobile.com/'

function IconBolt(props: { className?: string }) {
  return (
    <svg
      className={props.className}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
    >
      <path d="M11 21h-1l1-7H7.5c-.58 0-.57-.32-.38-.66.19-.34.05-.08.07-.12C8.48 10.94 10.42 7.54 13 3h1l-1 7h3.5c.49 0 .56.33.47.51l-.07.15C12.96 17.55 11 21 11 21z" />
    </svg>
  )
}

function IconLayout() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="3" y="3" width="7" height="9" rx="1" />
      <rect x="14" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="12" width="7" height="9" rx="1" />
      <rect x="3" y="16" width="7" height="5" rx="1" />
    </svg>
  )
}

function IconTasks() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
  )
}

function IconUsers() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  )
}

function IconChart() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M18 20V10M12 20V4M6 20v-6" />
    </svg>
  )
}

function IconScroll() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />
    </svg>
  )
}

function IconGear() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </svg>
  )
}

function IconPlay() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" width="14" height="14" aria-hidden>
      <path d="M8 5v14l11-7L8 5z" />
    </svg>
  )
}

function IconSearchSm() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16" aria-hidden>
      <circle cx="11" cy="11" r="8" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  )
}

function IconPencil() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18" aria-hidden>
      <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  )
}

function IconTrash() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18" aria-hidden>
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14z" />
    </svg>
  )
}

function IconRefresh() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14" aria-hidden>
      <path d="M23 4v6h-6M1 20v-6h6" />
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
    </svg>
  )
}

function IconClock() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14" aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </svg>
  )
}

function IconBell() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18" aria-hidden>
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  )
}

function IconHelp() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18" aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01" />
    </svg>
  )
}

function IconGlobe() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16" aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  )
}

function textContainsCertifiedProductKeyword(raw: string): boolean {
  const folded = raw.toLowerCase().replace(/\s+/g, '')
  if (!folded) return false
  return CERTIFIED_STORE_KEYWORD_FRAGMENTS.some((kw) => folded.includes(kw))
}

const CERTIFIED_STORE_BLOCK_MESSAGE =
  'Tasks for certified-device categories (e.g. iPhone, iPad, MacBook, Samsung, Pixel, Oppo, Honor, Xiaomi, tablets, laptops, smartwatches) cannot be created or run here. Please use the official direct purchase store:'

const SIDE_NAV: { id: NavId; label: string; Icon: () => ReactElement }[] =
  [
    { id: 'home', label: 'Dashboard', Icon: IconLayout },
    { id: 'task', label: 'Tasks', Icon: IconTasks },
    { id: 'accounts', label: 'Accounts', Icon: IconUsers },
    { id: 'results', label: 'Results', Icon: IconChart },
    { id: 'logs', label: 'Logs', Icon: IconScroll },
    { id: 'settings', label: 'Settings', Icon: IconGear },
  ]

export function MainShell() {
  const { user } = useUser()
  const [nav, setNav] = useState<NavId>('home')
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [scrapeState, setScrapeState] = useState<ScrapeState>({
    status: 'idle',
  })

  const [modalOpen, setModalOpen] = useState(false)
  /** When set, modal is editing an existing task */
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)

  const [formTaskName, setFormTaskName] = useState('')
  const [formItem, setFormItem] = useState('')
  const [formDescription, setFormDescription] = useState('')
  const [formScrapeMode, setFormScrapeMode] = useState<ScrapeMode>('basic')
  const [formQuantity, setFormQuantity] = useState('30')
  const [formAiInsight, setFormAiInsight] = useState<AiInsightOption>('on')
  /** Last successful Products scrape: whether mean uses AI match weights */
  const [productsMeanUseAiWeights, setProductsMeanUseAiWeights] =
    useState(false)
  const [modalApplyError, setModalApplyError] = useState<string | null>(null)
  const [topSearch, setTopSearch] = useState('')
  const topSearchRef = useRef<HTMLInputElement>(null)
  const [langZh, setLangZh] = useState(true)
  /** API 进程是否可达（/health，与是否启动 uvicorn 一致） */
  const [apiOnline, setApiOnline] = useState<boolean | null>(null)
  /** 数据库是否连通（仅当 API 在线时才有意义） */
  const [dbOnline, setDbOnline] = useState<boolean | null>(null)

  useEffect(() => {
    let cancel = false
    const run = async () => {
      try {
        const hr = await fetch(`${apiBase}/health`)
        const up = hr.ok
        if (cancel) return
        setApiOnline(up)
        if (!up) {
          setDbOnline(false)
          return
        }
        const dr = await fetch(`${apiBase}/integrations/database`)
        let dbOk = false
        if (dr.ok) {
          try {
            const d = (await dr.json()) as { reachable?: boolean }
            dbOk = !!d?.reachable
          } catch {
            dbOk = false
          }
        }
        if (!cancel) setDbOnline(dbOk)
      } catch {
        if (!cancel) {
          setApiOnline(false)
          setDbOnline(false)
        }
      }
    }
    void run()
    return () => {
      cancel = true
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || nav !== 'home') return
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return
      e.preventDefault()
      topSearchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [nav])

  const formatTaskStatus = (r: TaskResult): string => {
    switch (r.status) {
      case 'pending':
        return 'Pending'
      case 'loading':
        return 'Running…'
      case 'ok':
        return `Done (${r.listings.length} listings)`
      case 'error':
        return `Failed: ${r.message}`
      default:
        return '—'
    }
  }

  const priceStats = useMemo(() => {
    if (scrapeState.status !== 'ok') return null
    return computePriceStats(scrapeState.listings, {
      useAiMatchWeights: productsMeanUseAiWeights,
    })
  }, [scrapeState, productsMeanUseAiWeights])

  const dashboardTaskPreview = useMemo(() => {
    const q = topSearch.trim().toLowerCase()
    const list = q
      ? tasks.filter(
          (t) =>
            t.taskName.toLowerCase().includes(q) ||
            buildSearchQuery(t.item, t.description)
              .toLowerCase()
              .includes(q),
        )
      : tasks
    return list.slice(0, 8)
  }, [tasks, topSearch])

  const runningCount = useMemo(
    () => tasks.filter((t) => t.result.status === 'loading').length,
    [tasks],
  )

  useEffect(() => {
    if (!modalOpen) return
    const t = window.setTimeout(() => {
      document.getElementById('modal-task-name')?.focus()
    }, 0)
    return () => window.clearTimeout(t)
  }, [modalOpen])

  useEffect(() => {
    if (!modalOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingTaskId(null)
        setModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modalOpen])

  const resetModalForm = () => {
    setFormTaskName('')
    setFormItem('')
    setFormDescription('')
    setFormScrapeMode('basic')
    setFormQuantity('30')
    setFormAiInsight('on')
    setModalApplyError(null)
  }

  const openModal = () => {
    setEditingTaskId(null)
    resetModalForm()
    setModalOpen(true)
  }

  const openModifyModal = (t: TaskRecord) => {
    if (t.result.status === 'loading') return
    setModalApplyError(null)
    setEditingTaskId(t.id)
    setFormTaskName(t.taskName)
    setFormItem(t.item)
    setFormDescription(t.description)
    setFormScrapeMode(t.scrapeMode)
    setFormQuantity(String(t.quantity))
    setFormAiInsight(t.aiInsight)
    setModalOpen(true)
  }

  const closeModal = () => {
    setEditingTaskId(null)
    setModalApplyError(null)
    setModalOpen(false)
  }

  useEffect(() => {
    setModalApplyError(null)
  }, [formTaskName, formItem, formDescription])

  const parseListings = (data: { listings?: unknown }): ListingRow[] => {
    const raw = Array.isArray(data.listings) ? data.listings : []
    return raw.map((row) => {
      const r = row as Record<string, unknown>
      const score = r.ai_match_score
      const img = r.image_url
      const rawBrand = r.brand
      let brand: string | null = null
      if (typeof rawBrand === 'string') {
        const t = rawBrand.trim()
        if (t) brand = t.slice(0, 64)
      }
      return {
        price: typeof r.price === 'string' ? r.price : '—',
        condition: typeof r.condition === 'string' ? r.condition : '—',
        url: typeof r.url === 'string' ? r.url : '',
        imageUrl: typeof img === 'string' ? img : '',
        ai_match_score:
          typeof score === 'number' && Number.isFinite(score)
            ? Math.max(0, Math.min(100, Math.round(score)))
            : null,
        brand,
      }
    })
  }

  const runTaskScrape = async (
    taskId: string,
    query: string,
    mode: ScrapeMode,
    qty: number,
    useAiMatchForMean: boolean,
  ) => {
    const res = await fetch(`${apiBase}/site-payloads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        scrape_mode: mode,
        quantity: qty,
      }),
    })
    const text = await res.text()
    if (!res.ok) {
      const errState: ScrapeState = {
        status: 'error',
        message: `Request failed (${res.status}): ${text || res.statusText}`,
      }
      const errTask: TaskResult = {
        status: 'error',
        message: `Request failed (${res.status}): ${text || res.statusText}`,
      }
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, result: errTask } : t,
        ),
      )
      setScrapeState(errState)
      return
    }
    const data = JSON.parse(text) as {
      listings?: unknown
      avg_listed_hours?: number | null
    }
    const listings = parseListings(data)
    const rawAvg = data.avg_listed_hours
    const avgListedHours =
      typeof rawAvg === 'number' && Number.isFinite(rawAvg) && rawAvg >= 0
        ? rawAvg
        : null
    const okState: ScrapeState = {
      status: 'ok',
      listings,
      avgListedHours,
    }
    const okTask: TaskResult = { status: 'ok', listings }
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, result: okTask } : t)),
    )
    setScrapeState(okState)
    setProductsMeanUseAiWeights(useAiMatchForMean)
  }

  const handleModalApply = () => {
    const q = buildSearchQuery(formItem, formDescription)
    if (!q) {
      return
    }
    const parsedQty = Number.parseInt(formQuantity.trim(), 10)
    const qty = Number.isNaN(parsedQty) ? 30 : clampQuantity(parsedQty)
    const nameSnap = formTaskName.trim()
    if (!nameSnap) return
    const itemSnap = formItem.trim()
    const descSnap = formDescription.trim()
    const combinedForCertified = `${nameSnap} ${itemSnap} ${descSnap}`
    if (textContainsCertifiedProductKeyword(combinedForCertified)) {
      setModalApplyError(CERTIFIED_STORE_BLOCK_MESSAGE)
      return
    }
    setModalApplyError(null)
    const modeSnap = formScrapeMode
    const aiSnap = formAiInsight

    if (editingTaskId) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === editingTaskId
            ? {
                ...t,
                taskName: nameSnap,
                item: itemSnap,
                description: descSnap,
                scrapeMode: modeSnap,
                quantity: qty,
                aiInsight: aiSnap,
                result: { status: 'pending' },
              }
            : t,
        ),
      )
    } else {
      const id = newId()
      const now = Date.now()
      const newTask: TaskRecord = {
        id,
        taskName: nameSnap,
        item: itemSnap,
        description: descSnap,
        scrapeMode: modeSnap,
        quantity: qty,
        aiInsight: aiSnap,
        enabled: true,
        createdAt: now,
        result: { status: 'pending' },
      }
      setTasks((prev) => [newTask, ...prev])
    }
    setEditingTaskId(null)
    setModalOpen(false)
    resetModalForm()
  }

  const executeTask = async (task: TaskRecord) => {
    if (!task.enabled) return
    if (task.result.status === 'loading') return
    const q = buildSearchQuery(task.item, task.description)
    if (!q) return
    const combinedForCertified = `${task.taskName} ${task.item} ${task.description}`
    if (textContainsCertifiedProductKeyword(combinedForCertified)) {
      const errTask: TaskResult = {
        status: 'error',
        message: `${CERTIFIED_STORE_BLOCK_MESSAGE} ${CAROUSELL_MOBILE_DIRECT_URL}`,
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, result: errTask } : t)),
      )
      return
    }
    const taskId = task.id

    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId ? { ...t, result: { status: 'loading' } } : t,
      ),
    )
    setScrapeState({ status: 'loading' })
    try {
      await runTaskScrape(
        taskId,
        q,
        task.scrapeMode,
        task.quantity,
        task.aiInsight === 'on',
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const errTask: TaskResult = {
        status: 'error',
        message: `Cannot reach API (${apiBase}). Start the backend: npm run dev:api\n\n${msg}`,
      }
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, result: errTask } : t,
        ),
      )
      setScrapeState({
        status: 'error',
        message: errTask.message,
      })
    }
  }

  const deleteTask = (taskId: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== taskId))
  }

  const toggleTaskEnabled = (taskId: string) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId ? { ...t, enabled: !t.enabled } : t,
      ),
    )
  }

  const profileName =
    user?.fullName ||
    user?.firstName ||
    user?.username ||
    user?.primaryEmailAddress?.emailAddress?.split('@')[0] ||
    'Xianyu Admin'

  const productsBody = (
    <div className="dashboard-ai-body" role="log" aria-live="polite">
      {scrapeState.status === 'idle' && (
        <p className="dashboard-ai-placeholder">
          Run a task from Task, then view the latest successful scrape here as
          a grid of cards (image, price, AI match, condition).
        </p>
      )}
      {scrapeState.status === 'loading' && (
        <p className="dashboard-ai-text">
          Fetching listings and scoring with AI (may take tens of seconds)…
        </p>
      )}
      {scrapeState.status === 'error' && (
        <p className="dashboard-ai-text dashboard-ai-error">
          {scrapeState.message}
        </p>
      )}
      {scrapeState.status === 'ok' && (
        <div className="dashboard-scrape-result">
          {scrapeState.listings.length === 0 ? (
            <p className="dashboard-ai-text">No listings to show.</p>
          ) : (
            <div className="product-grid" role="list">
              {scrapeState.listings.map((row, i) => {
                const thumbSrc = listingThumbnailSrc(row.imageUrl, apiBase)
                const inner = (
                  <>
                    <div className="product-card__media" aria-hidden>
                      {row.imageUrl ? (
                        <img
                          className="product-card__img"
                          src={thumbSrc}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerPolicy={
                            thumbSrc === row.imageUrl.trim()
                              ? 'no-referrer'
                              : undefined
                          }
                          onError={(e) => {
                            e.currentTarget.classList.add(
                              'product-card__img--hide',
                            )
                          }}
                        />
                      ) : null}
                    </div>
                    <div className="product-card__body">
                      <div className="product-card__price-row">
                        <span className="product-card__price">{row.price}</span>
                        {row.brand ? (
                          <span className="product-card__brand">{row.brand}</span>
                        ) : null}
                      </div>
                      <div className="product-card__row">
                        <span className="product-card__label">AI match</span>
                        <span className="product-card__value">
                          {row.ai_match_score != null
                            ? `${row.ai_match_score} / 100`
                            : '—'}
                        </span>
                      </div>
                      <div className="product-card__row product-card__row--condition">
                        <span className="product-card__label">Condition</span>
                        <span className="product-card__value">
                          {row.condition}
                        </span>
                      </div>
                    </div>
                  </>
                )
                const key = `${row.url || 'nourl'}-${row.price}-${i}`
                if (row.url) {
                  return (
                    <a
                      key={key}
                      href={row.url}
                      target="_blank"
                      rel="noreferrer"
                      className="product-card"
                      role="listitem"
                    >
                      {inner}
                    </a>
                  )
                }
                return (
                  <div
                    key={key}
                    className="product-card product-card--static"
                    role="listitem"
                  >
                    {inner}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )

  return (
    <div className="xh-root">
      <header className="xh-topnav" aria-label="Top">
        <div className="xh-topnav-brand">
          <div className="xh-topnav-logo-icon" aria-hidden>
            <IconBolt />
          </div>
          <div className="xh-topnav-title-wrap">
            <div className="xh-topnav-title">
              AI Xianyu Hunter
              <span className="xh-pro-badge">PRO</span>
            </div>
          </div>
        </div>
        <div className="xh-topnav-search-wrap">
          <input
            ref={topSearchRef}
            className="xh-topnav-search"
            type="search"
            value={topSearch}
            onChange={(e) => setTopSearch(e.target.value)}
            disabled={nav !== 'home'}
            placeholder={
              nav === 'home'
                ? langZh
                  ? '搜索任务…'
                  : 'Search tasks…'
                : langZh
                  ? '任务搜索仅在工作台可用……'
                  : 'Task search is only available on the dashboard...'
            }
            aria-label={langZh ? '任务搜索' : 'Task search'}
          />
          <span className="xh-topnav-kbd">/</span>
        </div>
        <div className="xh-topnav-right">
          <button
            type="button"
            className="xh-lang-btn"
            onClick={() => setLangZh((v) => !v)}
            aria-label={langZh ? 'Switch to English' : '切换到中文'}
          >
            <IconGlobe />
            {langZh ? '中文' : 'English'}
          </button>
          <button type="button" className="xh-icon-btn" aria-label="Notifications">
            <IconBell />
          </button>
          <button type="button" className="xh-icon-btn" aria-label="Help">
            <IconHelp />
          </button>
          <Show when="signed-out">
            <Link className="xh-lang-btn" to="/sign-in">
              {langZh ? '登录' : 'Sign in'}
            </Link>
          </Show>
          <Show when="signed-in">
            <div className="xh-user-block">
              <UserButton />
              <div className="xh-user-text">
                <span className="xh-user-name">{profileName}</span>
                <span className="xh-user-role">
                  {langZh ? '账号管理' : 'Account Management'}
                </span>
              </div>
            </div>
          </Show>
        </div>
      </header>

      <div className="xh-body">
        <aside className="xh-sidebar" aria-label="Sidebar">
          <nav className="xh-side-nav">
            {SIDE_NAV.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={
                  nav === id
                    ? 'xh-side-link xh-side-link--active'
                    : 'xh-side-link'
                }
                onClick={() => setNav(id)}
              >
                <Icon />
                {label}
              </button>
            ))}
          </nav>
          <div className="xh-side-spacer" aria-hidden />
          <div className="xh-status-card">
            <div className="xh-status-row">
              <span
                className={
                  apiOnline === true
                    ? 'xh-status-dot'
                    : 'xh-status-dot xh-status-dot--off'
                }
                aria-hidden
              />
              {apiOnline === null
                ? langZh
                  ? '正在检测后端…'
                  : 'Checking backend…'
                : apiOnline
                  ? langZh
                    ? 'API 已连接'
                    : 'API connected'
                  : langZh
                    ? '后端未启动或地址错误'
                    : 'Backend down or wrong URL'}
            </div>
            {apiOnline === true && dbOnline === false ? (
              <div className="xh-status-sub">
                {langZh
                  ? '数据库未连通（抓取不依赖 DB，可先试用）'
                  : 'Database unreachable (scrape works without DB)'}
              </div>
            ) : null}
            {apiOnline === true && dbOnline === true ? (
              <div className="xh-status-sub xh-status-sub--ok">
                {langZh ? '数据库已连接' : 'Database OK'}
              </div>
            ) : null}
          </div>
        </aside>

        <main className="xh-main-glass">
          {nav === 'home' && (
            <>
              <h1 className="xh-dash-welcome">
                {langZh ? '工作台' : 'Dashboard'}
              </h1>
              <p className="xh-dash-sub">
                {langZh
                  ? '按 / 聚焦搜索，快速匹配任务。'
                  : 'Press / to focus search and filter tasks.'}
              </p>
              <div className="xh-dash-stats">
                <div className="xh-dash-stat">
                  <div className="xh-dash-stat-val">{tasks.length}</div>
                  <div className="xh-dash-stat-label">
                    {langZh ? '任务' : 'Tasks'}
                  </div>
                </div>
                <div className="xh-dash-stat">
                  <div className="xh-dash-stat-val">{runningCount}</div>
                  <div className="xh-dash-stat-label">
                    {langZh ? '运行中' : 'Running'}
                  </div>
                </div>
                <div className="xh-dash-stat">
                  <div className="xh-dash-stat-val">
                    {apiOnline === null
                      ? '…'
                      : apiOnline
                        ? 'OK'
                        : '—'}
                  </div>
                  <div className="xh-dash-stat-label">API</div>
                </div>
              </div>
              {dashboardTaskPreview.length > 0 ? (
                <>
                  <h2 className="xh-dash-preview-title">
                    {topSearch.trim()
                      ? langZh
                        ? '匹配的任务'
                        : 'Matching tasks'
                      : langZh
                        ? '最近任务'
                        : 'Recent tasks'}
                  </h2>
                  <ul className="xh-dash-preview-list">
                    {dashboardTaskPreview.map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          className="xh-dash-preview-btn"
                          onClick={() => setNav('task')}
                        >
                          <span>{t.taskName}</span>
                          <span className="xh-dash-preview-meta">
                            {' '}
                            — {formatTaskStatus(t.result)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </>
          )}

          {nav === 'task' && (
            <>
              <div className="xh-task-head">
                <h1 className="xh-task-title">
                  {langZh ? '任务' : 'Tasks'}
                </h1>
                <button
                  type="button"
                  className="xh-btn-primary-lg"
                  onClick={openModal}
                >
                  + {langZh ? '新建任务' : 'New Task'}
                </button>
              </div>
              <div className="xh-task-table" role="table" aria-label="Tasks">
                <div className="xh-task-colhead" role="row">
                  <span role="columnheader">Status</span>
                  <span role="columnheader">Task details</span>
                  <span role="columnheader">Crawl rules</span>
                  <span role="columnheader">AI / Keyword</span>
                  <span role="columnheader">Schedule</span>
                  <span role="columnheader">Actions</span>
                </div>
                {tasks.length === 0 ? (
                  <p className="xh-task-empty">
                    {langZh
                      ? '暂无任务，点击「新建任务」开始。'
                      : 'No tasks yet. Use + New Task to create one.'}
                  </p>
                ) : (
                  tasks.map((t) => {
                    const busy = t.result.status === 'loading'
                    const qtext = buildSearchQuery(t.item, t.description)
                    const tags = ['Personal']
                    if (/包邮|免邮|free\s*ship/i.test(qtext)) {
                      tags.push('Free Shipping')
                    } else {
                      tags.push('Standard')
                    }
                    const runLab = taskRunShortLabel(t.result)
                    const canStart =
                      t.enabled &&
                      !busy &&
                      Boolean(qtext) &&
                      !textContainsCertifiedProductKeyword(
                        `${t.taskName} ${t.item} ${t.description}`,
                      )
                    return (
                      <div key={t.id} className="xh-task-row" role="row">
                        <div className="xh-task-status-cell" role="cell">
                          <button
                            type="button"
                            className={
                              t.enabled
                                ? 'xh-toggle xh-toggle--on'
                                : 'xh-toggle'
                            }
                            onClick={() => toggleTaskEnabled(t.id)}
                            aria-pressed={t.enabled}
                            aria-label={
                              langZh ? '启用任务' : 'Task enabled'
                            }
                          >
                            <span className="xh-toggle-knob" />
                          </button>
                          <div className="xh-idle-row">
                            <span className="xh-idle-dot" aria-hidden />
                            {runLab}
                          </div>
                          {t.result.status === 'error' ? (
                            <span className="xh-task-err-snippet">
                              {formatTaskStatus(t.result).slice(0, 80)}
                            </span>
                          ) : null}
                        </div>
                        <div className="xh-task-details" role="cell">
                          <div className="xh-task-name-row">
                            <span className="xh-task-name">{t.taskName}</span>
                            {t.aiInsight === 'on' ? (
                              <span className="xh-badge-ai">AI ENGINE</span>
                            ) : null}
                          </div>
                          <div
                            className="xh-query-pill"
                            title={qtext || undefined}
                          >
                            <IconSearchSm />
                            <span className="xh-query-text">
                              {qtext || '—'}
                            </span>
                          </div>
                          <div className="xh-task-meta-foot">
                            <span>AUTO</span>
                            <span>
                              {langZh ? '系统选择' : 'System selected'} ·{' '}
                              {scrapeModeShort(t.scrapeMode)}
                            </span>
                          </div>
                        </div>
                        <div className="xh-crawl-cell" role="cell">
                          <div className="xh-crawl-price">¥ 0 – MAX</div>
                          <div className="xh-tag-row">
                            {tags.map((tag) => (
                              <span key={tag} className="xh-tag">
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="xh-ai-cell" role="cell">
                          <span className="xh-ai-pill" title={qtext}>
                            {aiCriteriaTag(t.item, t.description)}
                          </span>
                          <button
                            type="button"
                            className="xh-btn-ghost"
                            disabled={!canStart}
                            onClick={() => void executeTask(t)}
                          >
                            <IconRefresh />
                            {langZh ? '刷新' : 'Refresh'}
                          </button>
                        </div>
                        <div className="xh-schedule-cell" role="cell">
                          <span className="xh-schedule-badge">
                            <IconClock />
                            MANUAL
                          </span>
                          <span className="xh-schedule-sub">
                            {langZh ? '手动触发' : 'Manual trigger'}
                          </span>
                        </div>
                        <div className="xh-actions-cell" role="cell">
                          <button
                            type="button"
                            className="xh-btn-start"
                            disabled={!canStart}
                            onClick={() => void executeTask(t)}
                          >
                            <IconPlay />
                            {langZh ? '开始' : 'Start'}
                          </button>
                          <button
                            type="button"
                            className="xh-btn-icon"
                            onClick={() => openModifyModal(t)}
                            disabled={busy}
                            aria-label={langZh ? '编辑' : 'Edit'}
                          >
                            <IconPencil />
                          </button>
                          <button
                            type="button"
                            className="xh-btn-icon xh-btn-icon--danger"
                            onClick={() => deleteTask(t.id)}
                            disabled={busy}
                            aria-label={langZh ? '删除' : 'Delete'}
                          >
                            <IconTrash />
                          </button>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </>
          )}

          {(nav === 'accounts' || nav === 'logs' || nav === 'settings') && (
            <div className="xh-page-placeholder">
              {nav === 'accounts' &&
                (langZh ? '账号 — 即将推出' : 'Accounts — coming soon')}
              {nav === 'logs' &&
                (langZh ? '日志 — 即将推出' : 'Logs — coming soon')}
              {nav === 'settings' &&
                (langZh ? '设置 — 即将推出' : 'Settings — coming soon')}
            </div>
          )}

          {nav === 'results' && (
            <section
              className="products-page-shell"
              aria-label={langZh ? '结果' : 'Results'}
            >
              {scrapeState.status === 'ok' && priceStats && (
                <>
                  <h3
                    className={
                      langZh
                        ? 'dashboard-analytics-block-title dashboard-analytics-block-title--zh'
                        : 'dashboard-analytics-block-title'
                    }
                  >
                    {langZh ? '数据分析' : 'Data analysis'}
                  </h3>
                  <dl className="dashboard-analytics-stats">
                  <div className="dashboard-analytics-row">
                    <dt>Count</dt>
                    <dd>{priceStats.count}</dd>
                  </div>
                  <div className="dashboard-analytics-row">
                    <dt>
                      Mean
                      {priceStats.meanUsesAiWeights ? (
                        <span className="dashboard-analytics-unit">
                          {' '}
                          (AI match–weighted)
                        </span>
                      ) : null}
                    </dt>
                    <dd>{formatMoney(priceStats.mean)}</dd>
                  </div>
                  <div className="dashboard-analytics-row">
                    <dt>Median</dt>
                    <dd>{formatMoney(priceStats.median)}</dd>
                  </div>
                  <div className="dashboard-analytics-row">
                    <dt>
                      Mean time listed
                      <span className="dashboard-analytics-unit">
                        {' '}
                        (since post)
                      </span>
                    </dt>
                    <dd>
                      {scrapeState.status === 'ok' &&
                      scrapeState.avgListedHours != null
                        ? formatAvgListedDuration(
                            scrapeState.avgListedHours,
                          )
                        : '—'}
                    </dd>
                  </div>
                </dl>
                </>
              )}
              {productsBody}
            </section>
          )}
        </main>
      </div>

      {modalOpen && (
        <div
          className="xh-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeModal()
          }}
        >
          <div
            className="xh-modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="task-modal-title"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id="task-modal-title" className="xh-modal-title">
              {editingTaskId ? 'Modify Task' : 'New Task'}
            </h2>
            <div className="xh-modal-fields">
              <label className="dashboard-label" htmlFor="modal-task-name">
                Task name
              </label>
              <input
                id="modal-task-name"
                className="dashboard-input"
                type="text"
                value={formTaskName}
                onChange={(e) => setFormTaskName(e.target.value)}
                placeholder="Name this task"
                autoComplete="off"
              />
              <label className="dashboard-label" htmlFor="modal-item">
                Item
              </label>
              <input
                id="modal-item"
                className="dashboard-input"
                type="text"
                value={formItem}
                onChange={(e) => setFormItem(e.target.value)}
                placeholder="Product or label"
                autoComplete="off"
              />
              <label className="dashboard-label" htmlFor="modal-desc">
                Description / keywords
              </label>
              <input
                id="modal-desc"
                className="dashboard-input"
                type="text"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Search keywords (combined with Item)"
                autoComplete="off"
              />
              <label className="dashboard-label" htmlFor="modal-scrape">
                Scrape mode
              </label>
              <select
                id="modal-scrape"
                className="dashboard-input dashboard-select"
                value={formScrapeMode}
                onChange={(e) =>
                  setFormScrapeMode(e.target.value as ScrapeMode)
                }
              >
                <option value="basic">{SCRAPE_LABELS.basic}</option>
                <option value="advanced">{SCRAPE_LABELS.advanced}</option>
                <option value="browser">{SCRAPE_LABELS.browser}</option>
              </select>
              <label className="dashboard-label" htmlFor="modal-qty">
                Max listings
              </label>
              <input
                id="modal-qty"
                className="dashboard-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={200}
                step={1}
                value={formQuantity}
                onChange={(e) => setFormQuantity(e.target.value)}
              />
              <fieldset className="task-modal-fieldset">
                <legend className="dashboard-label">AI interpretation</legend>
                <label className="task-modal-radio">
                  <input
                    type="radio"
                    name="ai-insight"
                    checked={formAiInsight === 'on'}
                    onChange={() => setFormAiInsight('on')}
                  />
                  On (recommended; includes match scores)
                </label>
                <label className="task-modal-radio">
                  <input
                    type="radio"
                    name="ai-insight"
                    checked={formAiInsight === 'off'}
                    onChange={() => setFormAiInsight('off')}
                  />
                  Off (preference only; API unchanged)
                </label>
              </fieldset>
            </div>
            {modalApplyError ? (
              <p className="task-modal-error" role="alert">
                {modalApplyError}{' '}
                <a
                  href={CAROUSELL_MOBILE_DIRECT_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="task-modal-error-link"
                >
                  {CAROUSELL_MOBILE_DIRECT_URL}
                </a>
              </p>
            ) : null}
            <div className="xh-modal-actions">
              <button
                type="button"
                className="xh-btn-cancel"
                onClick={closeModal}
              >
                Cancel
              </button>
              <button
                type="button"
                className="xh-btn-apply"
                onClick={handleModalApply}
                disabled={
                  !formTaskName.trim() ||
                  !buildSearchQuery(formItem, formDescription)
                }
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
