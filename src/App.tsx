import { useState } from 'react'
import { AppLayout } from './components/layout/AppLayout'
import { TasksProvider } from './context/TasksProvider'
import type { NavId } from './lib/types'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { HistoryPage } from './pages/HistoryPage'
import { HomePage } from './pages/HomePage'
import { ResultsPage } from './pages/ResultsPage'
import { SettingsPage } from './pages/SettingsPage'
import { TasksPage } from './pages/TasksPage'
import './index.css'
import './styles/app.css'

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
    default:
      return <HomePage />
  }
}

export default function App() {
  const [activeNav, setActiveNav] = useState<NavId>('home')

  return (
    <TasksProvider>
      <AppLayout active={activeNav} onNavigate={setActiveNav}>
        {renderPage(activeNav)}
      </AppLayout>
    </TasksProvider>
  )
}
