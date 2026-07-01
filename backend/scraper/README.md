# Scraper subsystem (async queue + throttling)

## Project layout

```
backend/
  main.py                 # FastAPI app, routes, lifespan
  scraper/
    __init__.py
    README.md             # this file
    settings.py           # ScraperSettings + env overrides
    types.py              # ScrapeMode, JobStatus
    constants.py          # User-Agent + Carousell HTTP headers
    parsing.py            # BeautifulSoup extract_listings (sync)
    sync_fetch.py         # urllib fallback (thread)
    http_transport.py     # SharedCarousellHttp (httpx.AsyncClient + cookie file)
    retry_policy.py       # 429/5xx only, exponential + jitter (no immediate retry)
    adaptive_throttle.py  # 403/429 → delay↑ concurrency↓ cooldown
    concurrency_gate.py   # Effective max in-flight scrapes
    browser_pool.py       # Persistent Playwright context + page semaphore
    deepseek_client.py    # Async DeepSeek batch + listing_api_shape + postprocess
    jobs.py               # InMemoryJobStore (swap for Redis)
    service.py            # run_scrape_async (orchestration)
    workers.py            # Queue consumer loop
    runtime.py            # ScraperRuntime wiring (queue, workers, clients)
```

## Queue + worker architecture

1. **POST `/scrape/jobs`** creates a `JobRecord` (`pending`), enqueues `ScrapeJobMessage`, returns **202** + `job_id`.
2. **N worker coroutines** (`SCRAPE_QUEUE_WORKERS`, default 4) block on `asyncio.Queue.get()`.
3. Each job runs **`run_scrape_async`** under:
   - **`ConcurrencyGate`**: at most **`SCRAPE_MAX_CONCURRENT`** (default 3) scrapes in the “gate + jitter + fetch” section at once.
   - **`AdaptiveThrottle`**: global cooldown + delay multiplier after **403/429**; slow decay on success.
4. **GET `/scrape/jobs/{id}`** reads the in-memory store (replace with Redis + shared workers for horizontal scale).

**Legacy POST `/site-payloads`** still enqueues the same way but **blocks** until the job completes or `SCRAPE_LEGACY_WAIT_SEC` (default 180s), then returns the payload or **504** with poll hint.

## Avoiding burst (why this helps)

- **No synchronous “request → instant GET”** on the hot path for the SPA: the UI uses **job + poll**, so many clicks enqueue work instead of opening many parallel Carousell connections from the event loop.
- **Semaphore + gate**: caps simultaneous fetches (default 3), so you never get “50 tabs opened at once” behaviour from concurrent API calls.
- **Per-job random pre-delay** (2–6s × throttle multiplier): spreads start times even when several jobs are queued.
- **Retries**: only **429 / 5xx / network errors**; **403** does not retry (signals throttle). Each retry waits **exponential backoff + 4–12s jitter** — never immediate.
- **Shared `httpx.AsyncClient`** + **cookie file**: connection reuse and warmer session (`.cache/carousell_cookies.json`).
- **Browser mode**: **one persistent Chromium user-data dir**; **page semaphore** limits concurrent navigations.

## Recommended defaults (env)

| Variable | Default | Purpose |
|----------|---------|---------|
| `SCRAPE_MAX_CONCURRENT` | 3 | Global concurrent scrapes |
| `SCRAPE_QUEUE_WORKERS` | 4 | Queue consumer coroutines |
| `SCRAPE_PRE_JITTER_MIN` / `MAX` | 2 / 6 | Seconds before each fetch |
| `SCRAPE_RETRY_JITTER_MIN` / `MAX` | 4 / 12 | Extra jitter on retry |
| `SCRAPE_MAX_HTTP_RETRIES` | 4 | Retry budget (429/5xx/transient) |
| `SCRAPE_BACKOFF_BASE_SEC` | 2 | Exponential base |
| `SCRAPE_BACKOFF_MAX_SEC` | 90 | Backoff cap |
| `SCRAPE_COOLDOWN_SEC` | 120 | Cooldown after 429 |
| `SCRAPE_LEGACY_WAIT_SEC` | 180 | `/site-payloads` wait |
| `SCRAPE_COOKIE_JAR_PATH` | `.cache/carousell_cookies.json` | Persist cookies |
| `SCRAPE_BROWSER_USER_DATA` | `.cache/playwright_carousell` | Persistent browser profile |

## Redis / Celery extension

- Replace `InMemoryJobStore` with a Redis-backed store + job status keys.
- Replace `asyncio.Queue` with **Redis list / stream** (BRPOP / consumer groups) or **Celery** tasks that call the same `run_scrape_async` entrypoint.
- Keep **`run_scrape_async`** as the single implementation of scrape logic so workers stay thin.

## FastAPI touchpoints

- `POST /scrape/jobs` — enqueue
- `GET /scrape/jobs/{job_id}` — status
- `POST /site-payloads` — enqueue + wait (compat)
