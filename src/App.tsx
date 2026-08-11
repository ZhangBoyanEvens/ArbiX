import { useEffect, useState } from 'react'
import { AppLayout } from './components/layout/AppLayout'
import { NAV_PATH, navIdFromPath } from './components/layout/navItems'
import { CurrencyProvider } from './context/CurrencyProvider'
import { TasksProvider } from './context/TasksProvider'
import type { NavId } from './lib/types'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { ArbixDbdPage } from './pages/ArbixDbdPage'
import { HistoryPage } from './pages/HistoryPage'
import { HomePage } from './pages/HomePage'
import { ResultsPage } from './pages/ResultsPage'
import { SettingsPage } from './pages/SettingsPage'
import { TasksPage } from './pages/TasksPage'
import './index.css'
import './styles/app.css'

function initialNav(): NavId {
  return navIdFromPath(window.location.pathname) ?? 'home'
}

function syncPath(id: NavId) {
  const target = NAV_PATH[id] ?? '/'
  if (window.location.pathname !== target) {
    window.history.pushState({ nav: id }, '', target)
  }
}

function renderPage(active: NavId) {
  switch (active) {
    case 'home':
      return <HomePage />
    case 'tasks':
      return <TasksPage />
    case 'results':
      return <ResultsPage />
    case 'history':
      return <HistoryPage />
    case 'analytics':
      return <AnalyticsPage />
    case 'settings':
      return <SettingsPage />
    case 'arbixdbd':
      return <ArbixDbdPage />
    default:
      return <HomePage />
  }
}

export default function App() {
  const [activeNav, setActiveNav] = useState<NavId>(initialNav)

  useEffect(() => {
    const onPopState = () => {
      setActiveNav(navIdFromPath(window.location.pathname) ?? 'home')
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const onNavigate = (id: NavId) => {
    syncPath(id)
    setActiveNav(id)
  }

  return (
    <CurrencyProvider>
      <TasksProvider>
        <AppLayout active={activeNav} onNavigate={onNavigate}>
          {renderPage(activeNav)}
        </AppLayout>
      </TasksProvider>
    </CurrencyProvider>
  )
}
