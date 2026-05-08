import { Show, UserButton } from '@clerk/react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import './App.css'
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

type NavId = 'home' | 'task' | 'products'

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

function textContainsCertifiedProductKeyword(raw: string): boolean {
  const folded = raw.toLowerCase().replace(/\s+/g, '')
  if (!folded) return false
  return CERTIFIED_STORE_KEYWORD_FRAGMENTS.some((kw) => folded.includes(kw))
}

const CERTIFIED_STORE_BLOCK_MESSAGE =
  'Tasks for certified-device categories (e.g. iPhone, iPad, MacBook, Samsung, Pixel, Oppo, Honor, Xiaomi, tablets, laptops, smartwatches) cannot be created or run here. Please use the official direct purchase store:'

export function MainShell() {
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
    <div className="app-layout">
      <nav className="app-nav" aria-label="Primary">
        <button
          type="button"
          className={
            nav === 'home'
              ? 'app-nav-btn app-nav-btn--active'
              : 'app-nav-btn'
          }
          onClick={() => setNav('home')}
        >
          Home
        </button>
        <button
          type="button"
          className={
            nav === 'task'
              ? 'app-nav-btn app-nav-btn--active'
              : 'app-nav-btn'
          }
          onClick={() => setNav('task')}
        >
          Task
        </button>
        <button
          type="button"
          className={
            nav === 'products'
              ? 'app-nav-btn app-nav-btn--active'
              : 'app-nav-btn'
          }
          onClick={() => setNav('products')}
        >
          Products
        </button>
      </nav>

      <div className="app-main">
        <header className="app-auth-bar">
          <Show when="signed-out">
            <Link className="app-auth-link app-auth-link--primary" to="/sign-in">
              Sign in
            </Link>
            <Link className="app-auth-link" to="/sign-up">
              Create account
            </Link>
          </Show>
          <Show when="signed-in">
            <UserButton />
          </Show>
        </header>
        {nav === 'home' && <div className="app-page" />}

        {nav === 'task' && (
          <div className="app-page task-page">
            <header className="task-page-header">
              <span className="task-page-header-spacer" aria-hidden />
              <button
                type="button"
                className="task-new-btn"
                onClick={openModal}
              >
                + New Task
              </button>
            </header>

            <ul className="task-list">
              {tasks.map((t) => {
                const busy = t.result.status === 'loading'
                return (
                  <li key={t.id} className="task-card task-card--compact">
                    <div className="task-card-main">
                      <div className="task-card-title">{t.taskName}</div>
                      <span
                        className={
                          t.result.status === 'error'
                            ? 'task-status task-status--error'
                            : 'task-status'
                        }
                      >
                        {formatTaskStatus(t.result)}
                      </span>
                    </div>
                    <div className="task-card-ops">
                      <button
                        type="button"
                        className="task-op-btn task-op-btn--primary"
                        onClick={() => void executeTask(t)}
                        disabled={
                          busy ||
                          !buildSearchQuery(t.item, t.description)
                        }
                      >
                        Run
                      </button>
                      <button
                        type="button"
                        className="task-op-btn"
                        onClick={() => openModifyModal(t)}
                        disabled={busy}
                      >
                        Modify
                      </button>
                      <button
                        type="button"
                        className="task-op-btn task-op-btn--danger"
                        onClick={() => deleteTask(t.id)}
                        disabled={busy}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {nav === 'products' && (
          <div className="app-page">
            <section
              className="products-page-shell"
              aria-label="Products"
            >
              {scrapeState.status === 'ok' && priceStats && (
                <div className="dashboard-analytics">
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
                </div>
              )}
              {productsBody}
            </section>
          </div>
        )}
      </div>

      {modalOpen && (
        <div
          className="task-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeModal()
          }}
        >
          <div
            className="task-modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="task-modal-title"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id="task-modal-title" className="task-modal-title">
              {editingTaskId ? 'Modify Task' : 'New Task'}
            </h2>
            <div className="task-modal-fields">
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
            <div className="task-modal-actions">
              <button
                type="button"
                className="dashboard-clear-global"
                onClick={closeModal}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dashboard-apply"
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
