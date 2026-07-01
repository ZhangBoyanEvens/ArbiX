# ArbiX

B2B price monitoring dashboard: React (Vite + Ant Design) frontend and FastAPI backend.

## Quick start

```bash
npm install
pip install -r backend/requirements.txt
```

Copy `.env.example` to `.env` and set `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `DATABASE_URL`, etc.

```bash
npm run dev:all
```

- Frontend: http://127.0.0.1:5173/
- API: http://127.0.0.1:8080/ (docs at `/docs`)

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Vite frontend |
| `npm run dev:api` | FastAPI backend |
| `npm run dev:all` | Both |
| `npm run build` | Production build |

Scraper tuning: `backend/scraper/README.md`
