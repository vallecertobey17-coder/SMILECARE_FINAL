import { ShieldAlert, ArrowLeft } from 'lucide-react'

export function AccessDenied({
  role,
  attemptedRoute,
  onReturnHome,
}: {
  role: string
  attemptedRoute: string
  onReturnHome: () => void
}) {
  return (
    <div className="page">
      <div className="card stack" style={{ maxWidth: 560, margin: '40px auto', padding: 32, textAlign: 'center' }} role="alert">
        <div
          style={{
            width: 64,
            height: 64,
            borderRadius: '50%',
            background: 'var(--status-critical-bg)',
            color: 'var(--status-critical)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto',
          }}
        >
          <ShieldAlert size={32} />
        </div>
        <h1>403 — Access Denied</h1>
        <p className="muted">
          Your signed-in role (<b>{role}</b>) is not authorized to open <code>#{attemptedRoute}</code> under the Municipal Health Office
          least-privilege access policy (RA 10173). This event has been recorded in the security audit log.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8 }}>
          <button className="btn btn-primary" onClick={onReturnHome}>
            <ArrowLeft size={18} /> Return to Authorized Workspace
          </button>
        </div>
      </div>
    </div>
  )
}
