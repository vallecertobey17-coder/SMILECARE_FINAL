import { useEffect, useState } from 'react'
import { subscribeToWebPush, unsubscribeFromWebPush } from '../lib/auth'
import { useToast } from './ui'

/** Settings row: turn this device's phone (Web Push) notifications on or off. */
export function PushSetting({ description }: { description: string }) {
  const toast = useToast()
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!supported) return
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setOn(Boolean(sub)))
      .catch(() => undefined)
  }, [supported])

  async function toggle() {
    setBusy(true)
    try {
      if (on) {
        await unsubscribeFromWebPush()
        setOn(false)
        toast('Phone notifications turned off on this device')
      } else {
        const ok = await subscribeToWebPush()
        setOn(ok)
        toast(ok ? 'Phone notifications turned on' : 'Notification permission was not granted', ok ? 'ok' : 'err')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change notification settings', 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="info-row">
      <span>
        <b className="block-left">Phone notifications {supported && <span className={`status-pill ${on ? 'good' : 'neutral'}`}>{on ? 'On' : 'Off'}</span>}</b>
        <small className="muted">{description}</small>
      </span>
      {supported ? (
        <button className={`btn sm ${on ? 'btn-outline' : 'btn-primary'}`} disabled={busy} onClick={toggle}>
          {busy ? 'Please wait…' : on ? 'Turn off' : 'Turn on'}
        </button>
      ) : (
        <small className="muted">Not supported in this browser. On iPhone, install the app first (Share → Add to Home Screen).</small>
      )}
    </div>
  )
}
