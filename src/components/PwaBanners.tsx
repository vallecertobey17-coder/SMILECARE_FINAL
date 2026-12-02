import { useEffect, useState } from 'react'
import { Download, RefreshCw, ShieldAlert, X } from 'lucide-react'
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

export function InstallPwaBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('smilecare:pwa-dismissed') === '1')

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  if (!deferredPrompt || dismissed) return null

  return (
    <div
      role="region"
      aria-label="Install SMILECare App"
      style={{
        background: '#006398',
        color: '#FFFFFF',
        padding: '10px 18px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
      }}
    >
      <span style={{ fontSize: 13.5 }}>
        <b>Install SMILECare App</b> — Quick access to your Taytay QR Health ID, E-Pila alerts, and offline field mode.
      </span>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button
          type="button"
          className="btn sm"
          style={{ background: '#FFFFFF', color: '#006398', fontWeight: 700 }}
          onClick={async () => {
            await deferredPrompt.prompt()
            await deferredPrompt.userChoice
            setDeferredPrompt(null)
          }}
        >
          <Download size={15} /> Install
        </button>
        <button
          type="button"
          className="icon-btn sm"
          style={{ color: '#FFFFFF' }}
          aria-label="Dismiss install banner"
          onClick={() => {
            sessionStorage.setItem('smilecare:pwa-dismissed', '1')
            setDismissed(true)
          }}
        >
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
      style={{
        background: blockedByOutbox ? 'var(--status-warning-bg)' : 'var(--brand-primary-soft)',
        color: blockedByOutbox ? 'var(--status-warning-fg)' : 'var(--ink-strong)',
        borderBottom: '1px solid var(--border-slate)',
        padding: '10px 18px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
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
