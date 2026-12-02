import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import './styles/tokens.css'
import { listenForPushSound } from './lib/sound'

listenForPushSound()
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { BRAND_MARK_DATA_URI } from './components/BrandMark'

const icon =
  document.querySelector<HTMLLinkElement>('link[rel="icon"]') ??
  document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' }))
icon.type = 'image/svg+xml'
icon.href = BRAND_MARK_DATA_URI

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
