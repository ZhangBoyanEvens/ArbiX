import { ClerkProvider } from '@clerk/react'
import { App as AntApp, ConfigProvider } from 'antd'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ClerkAuthBridge } from './auth'
import App from './App.tsx'
import { appTheme } from './theme/antdTheme'
import { clerkAppearance } from './theme/clerkAppearance'

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as
  | string
  | undefined

if (!publishableKey?.trim()) {
  console.warn(
    'Missing VITE_CLERK_PUBLISHABLE_KEY — add it to .env.local and restart Vite.',
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider theme={appTheme}>
      <AntApp>
        <ClerkProvider
          publishableKey={publishableKey ?? ''}
          afterSignOutUrl="/"
          appearance={clerkAppearance}
        >
          <ClerkAuthBridge>
            <App />
          </ClerkAuthBridge>
        </ClerkProvider>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
)
