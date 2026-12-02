import { useEffect, useState } from 'react'
import { Download, PlusSquare, RefreshCw, Share, ShieldAlert, X } from 'lucide-react'
import { useStore } from '../lib/store'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export function NetworkSyncPill() {
  const { online, syncing, pending, syncOutboxNow } = useStore()

  const tone = !online ? 'tone-offline' : syncing || pending > 0 ? 'tone-syncing' : 'tone-online'
  const label = !online
    ? `Offline — ${pending} change${pending === 1 ? '' : 's'} queued`
    : syncing
      ? `Syncing ${pending} change${pending === 1 ? '' : 's'}…`
      : pending > 0
        ? `Online • ${pending} queued`
        : 'Online'

  return (
    <button
      type="button"
      className={`net-sync-pill ${tone}`}
      title={online && pending > 0 ? 'Click to sync queued offline changes now' : 'Network & Offline Sync Status'}
      onClick={() => {
        if (online && pending > 0) syncOutboxNow()
      }}
    >
      <span className="pill-dot" />
      <span>{label}</span>
    </button>
  )
}

/* ---------- Install prompt (Android/desktop Chrome, iPhone Safari, in-app browsers) ---------- */

// Chrome fires `beforeinstallprompt` once, often before any banner is mounted: catch it at load.
let savedPrompt: BeforeInstallPromptEvent | null = null
const promptListeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    savedPrompt = e as BeforeInstallPromptEvent
    promptListeners.forEach((fn) => fn())
  })
  window.addEventListener('appinstalled', () => {
    savedPrompt = null
    promptListeners.forEach((fn) => fn())
  })
}

type InstallMode = 'prompt' | 'ios' | 'in-app' | null

function detectInstallMode(hasPrompt: boolean): InstallMode {
  if (typeof window === 'undefined') return null
  const nav = navigator as Navigator & { standalone?: boolean }
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true
  if (standalone) return null
  const ua = navigator.userAgent || ''
  // Messenger / Facebook / Instagram / TikTok / LINE / WeChat in-app browsers cannot install apps
  if (/FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|TikTok|musical_ly|Line\/|MicroMessenger/i.test(ua)) return 'in-app'
  if (hasPrompt) return 'prompt'
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)
  if (ios) return 'ios'
  return null
}

const DISMISS_KEY = 'smilecare:pwa-dismissed'

export function InstallPwaBanner({ floating = false }: { floating?: boolean }) {
  const [, force] = useState(0)
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(DISMISS_KEY) === '1')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const fn = () => force((n) => n + 1)
    promptListeners.add(fn)
    return () => {
      promptListeners.delete(fn)
    }
  }, [])

  const mode = detectInstallMode(!!savedPrompt)
  if (!mode || dismissed) return null

  const dismiss = () => {
    sessionStorage.setItem(DISMISS_KEY, '1')
    setDismissed(true)
  }

  const isIos = /iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent)

  return (
    <div role="region" aria-label="Install SMILECare App" className={`app-banner app-banner-install ${floating ? 'floating' : ''}`}>
      <span className="install-text">
        <b>Install SMILECare App</b>
        {mode === 'prompt' && <> — Quick access to your Taytay QR Health ID, E-Pila alerts, and offline field mode.</>}
        {mode === 'ios' && (
          <>
            {' '}— Tap <Share size={15} className="inline-ic" aria-label="Share" /> <b>Share</b> at the bottom of Safari, then{' '}
            <PlusSquare size={15} className="inline-ic" aria-hidden /> <b>Add to Home Screen</b>.
          </>
        )}
        {mode === 'in-app' && (
          <>
            {' '}— This in-app browser can't install apps. Tap <b>⋯</b> and choose <b>Open in {isIos ? 'Safari' : 'Chrome'}</b>
            {isIos ? ', then Share → Add to Home Screen.' : ', then tap Install.'}
          </>
        )}
      </span>
      <div className="install-actions">
        {mode === 'prompt' && (
          <button
            type="button"
            className="btn sm install-btn"
            onClick={async () => {
              const p = savedPrompt
              if (!p) return
              await p.prompt()
              await p.userChoice
              savedPrompt = null
              force((n) => n + 1)
            }}
          >
            <Download size={15} /> Install
          </button>
        )}
        {mode === 'in-app' && (
          <button
            type="button"
            className="btn sm install-btn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(window.location.origin + '/')
                setCopied(true)
              } catch {
                setCopied(false)
              }
            }}
          >
            {copied ? 'Link copied' : 'Copy link'}
          </button>
        )}
        <button type="button" className="icon-btn sm install-close" aria-label="Dismiss install banner" onClick={dismiss}>
          <X size={16} />
        </button>
      </div>
    </div>
  )
}

/**
 * Service Worker Version Update Banner with Strict Unsynced Outbox Guard (Pillar 6.2):
 * Strictly blocks reload / cache-purge if `outbox_queue` has `PENDING` items until sync completes!
 */
export function SwUpdateBanner() {
  const { pending, online, syncOutboxNow } = useStore()
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null)

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    navigator.serviceWorker
      .register('/sw.js', { type: 'module' })
      .then((reg) => {
        if (reg.waiting) setWaitingWorker(reg.waiting)
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing
          if (!nw) return
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              setWaitingWorker(nw)
            }
          })
        })
      })
      .catch(() => {
        // Ignore in dev mode if sw route differs
      })

    let refreshing = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return
      refreshing = true
      window.location.reload()
    })
  }, [])

  if (!waitingWorker) return null

  const blockedByOutbox = pending > 0

  return (
    <div
      role="alert"
      className="app-banner"
      style={{
        background: blockedByOutbox ? 'var(--status-warning-bg)' : 'var(--brand-primary-soft)',
        color: blockedByOutbox ? 'var(--status-warning-fg)' : 'var(--ink-strong)',
      }}
    >
      <span style={{ fontSize: 13 }}>
        {blockedByOutbox ? (
          <>
            <ShieldAlert size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            <b>SMILECare Update Waiting (Reload Blocked):</b> {pending} offline record{pending === 1 ? '' : 's'} must finish syncing
            before applying the new version so zero field data is lost.
          </>
        ) : (
          <>
            <b>New SMILECare Version Available:</b> All local data is synced. Reload now to activate the latest version.
          </>
        )}
      </span>

      <div style={{ display: 'flex', gap: 8 }}>
        {blockedByOutbox ? (
          <button type="button" className="btn btn-primary sm" disabled={!online} onClick={() => syncOutboxNow()}>
            <RefreshCw size={14} /> {online ? 'Sync Pending Records First' : 'Reconnect to Sync'}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary sm"
            onClick={() => waitingWorker.postMessage({ type: 'SKIP_WAITING' })}
          >
            <RefreshCw size={14} /> Update &amp; Reload
          </button>
        )}
      </div>
    </div>
  )
}
