import { Bell, LifeBuoy, LogOut, RefreshCw, Smartphone, UserRound } from 'lucide-react'
import { useStore } from '../../lib/store'
import { PageHead } from '../../components/ui'
import { PushSetting } from '../../components/PushSetting'
import { SoundSetting } from '../../components/SoundSetting'
import { SignOutEverywhere } from '../../components/SignOutEverywhere'
import { ThemeSetting } from '../../components/ThemeSetting'
import { useResident } from './context'

export default function RSettings() {
  const { resident, session, go, onLogout } = useResident()
  const { online, pending, syncing, syncOutboxNow } = useStore()
  const installed = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches

  return (
    <>
      <PageHead title="Settings" subtitle="Your account, notifications and app on this device." />
      <div className="settings-grid">
        <div className="settings-col">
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
          <ThemeSetting />
          <section className="card">
            <div className="card-head"><h3><LifeBuoy size={18} /> Help</h3></div>
            <div className="settings-actions">
              <button className="btn btn-outline" onClick={() => go('my-help')}><LifeBuoy size={16} /> Contact MHO IT</button>
              <button className="btn btn-outline" onClick={onLogout}><LogOut size={16} /> Sign out</button>
            </div>
          </section>
        </div>
        <div className="settings-col">
          <section className="card">
            <div className="card-head"><h3><Bell size={18} /> Notifications</h3></div>
            <PushSetting description="Get an alert on this phone when your E-Pila number is near or a Rolling Botika visit changes." />
            <SoundSetting />
          </section>
          <section className="card">
            <div className="card-head"><h3><Smartphone size={18} /> App &amp; sync</h3></div>
            <div className="info-row"><span className="muted">Installed as app</span><b>{installed ? 'Yes' : 'No — use the Install banner'}</b></div>
            <div className="info-row"><span className="muted">App version</span><b className="mono">{__APP_BUILD__}</b></div>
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
          <SignOutEverywhere />
        </div>
      </div>
    </>
  )
}
