import { useEffect, useState } from 'react'
import { Bell, LifeBuoy, LogOut, RefreshCw, Smartphone, UserRound } from 'lucide-react'
import { useStore } from '../../lib/store'
import { subscribeToWebPush, unsubscribeFromWebPush } from '../../lib/auth'
import { PageHead, useToast } from '../../components/ui'
import { useResident } from './context'

export default function RSettings() {
  const { resident, session, go, onLogout } = useResident()
  const { online, pending, syncing, syncOutboxNow } = useStore()
  const toast = useToast()
  const pushSupported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window
  const [pushOn, setPushOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const installed = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches

  useEffect(() => {
    if (!pushSupported) return
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setPushOn(Boolean(sub)))
      .catch(() => undefined)
  }, [pushSupported])

  async function togglePush() {
    setBusy(true)
    try {
      if (pushOn) {
        await unsubscribeFromWebPush()
        setPushOn(false)
        toast('Notifications turned off on this device')
      } else {
        const ok = await subscribeToWebPush()
        setPushOn(ok)
        toast(ok ? 'Notifications turned on' : 'Notification permission was not granted', ok ? 'ok' : 'err')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change notification settings', 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHead title="Settings" subtitle="Your account, notifications and app on this device." />
      <div className="settings-grid">
        <section className="card">
          <div className="card-head">
            <h3><UserRound size={18} /> Account</h3>
            <button className="btn btn-outline sm" onClick={() => go('my-profile')}>Edit profile</button>
          </div>
          <div className="info-row"><span className="muted">Name</span><b>{resident.name}</b></div>
          <div className="info-row"><span className="muted">Email</span><b>{resident.email ?? session.email}</b></div>
          <div className="info-row"><span className="muted">Barangay</span><b>{resident.barangay}</b></div>
          <div className="info-row"><span className="muted">Health ID</span><b>{resident.healthId}</b></div>
        </section>

        <section className="card">
          <div className="card-head"><h3><Bell size={18} /> Notifications</h3></div>
          <div className="info-row">
            <span>
              <b className="block-left">E-Pila &amp; schedule alerts</b>
              <small className="muted">Get a phone notification when your queue number is near or a visit changes.</small>
            </span>
            {pushSupported ? (
              <button className={`btn sm ${pushOn ? 'btn-outline' : 'btn-primary'}`} disabled={busy} onClick={togglePush}>
                {busy ? 'Please wait…' : pushOn ? 'Turn off' : 'Turn on'}
              </button>
            ) : (
              <small className="muted">Not supported in this browser</small>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3><Smartphone size={18} /> App &amp; sync</h3></div>
          <div className="info-row"><span className="muted">Installed as app</span><b>{installed ? 'Yes' : 'No — use the Install banner'}</b></div>
          <div className="info-row"><span className="muted">Connection</span><b>{online ? 'Online' : 'Offline'}</b></div>
          <div className="info-row">
            <span className="muted">Waiting to sync</span>
            <span className="row-inline">
              <b>{pending} change{pending === 1 ? '' : 's'}</b>
              {pending > 0 && (
                <button className="btn btn-outline sm" disabled={!online || syncing} onClick={() => syncOutboxNow()}>
                  <RefreshCw size={14} /> Sync now
                </button>
              )}
            </span>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3><LifeBuoy size={18} /> Help</h3></div>
          <div className="settings-actions">
            <button className="btn btn-outline" onClick={() => go('my-help')}><LifeBuoy size={16} /> Contact MHO IT</button>
            <button className="btn btn-outline" onClick={onLogout}><LogOut size={16} /> Sign out</button>
          </div>
        </section>
      </div>
    </>
  )
}
