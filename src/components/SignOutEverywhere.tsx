import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { logoutEverywhere } from '../lib/auth'
import { Confirm, useToast } from './ui'

/** Settings card: sign out of every device (e.g. after losing a phone). */
export function SignOutEverywhere() {
  const toast = useToast()
  const [asking, setAsking] = useState(false)

  return (
    <section className="card danger-zone">
      <div className="card-head">
        <h3><ShieldAlert size={18} /> Lost your phone?</h3>
      </div>
      <p className="muted small" style={{ margin: '0 0 12px' }}>
        Sign out of SMILECare on every phone, tablet and computer, including this one. A lost device also erases its saved
        SMILECare data the next time it connects. You can sign in again right away with your password.
      </p>
      <button className="btn btn-outline" onClick={() => setAsking(true)}>
        <ShieldAlert size={16} /> Sign out of all devices
      </button>
      <Confirm
        open={asking}
        title="Sign out of all devices?"
        text="Every device signed in to your account, including this one, will be signed out and its saved SMILECare data erased."
        confirmLabel="Sign out everywhere"
        onClose={() => setAsking(false)}
        onConfirm={async () => {
          try {
            await logoutEverywhere()
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Could not sign out of all devices', 'err')
          }
        }}
      />
    </section>
  )
}
