import { Sun, X, ShieldCheck } from 'lucide-react'
import { QR } from './QR'

export function SunlightQrModal({
  open,
  onClose,
  residentName,
  healthId,
  signedQrPayload,
  barangay,
  verified,
}: {
  open: boolean
  onClose: () => void
  residentName: string
  healthId: string
  signedQrPayload?: string | null
  barangay: string
  verified: boolean
}) {
  if (!open) return null

  return (
    <div className="sunlight-qr-overlay" role="dialog" aria-modal="true" aria-label="QR Health ID Pass">
      <button
        type="button"
        className="btn btn-outline sm"
        style={{ position: 'absolute', top: 20, right: 20 }}
        onClick={onClose}
      >
        <X size={16} /> Close
      </button>

      <div className="sunlight-qr-frame">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--blue-600)', fontWeight: 700, marginBottom: 8 }}>
          <ShieldCheck size={19} /> SMILECare Health ID
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', padding: '10px 0' }}>
          <QR value={signedQrPayload || healthId} size={240} />
        </div>

        <h2 style={{ margin: '8px 0 4px', fontSize: 21, color: 'var(--navy-900)' }}>{residentName}</h2>
        <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 17, fontWeight: 700, letterSpacing: '0.04em', color: 'var(--blue-600)' }}>
          {healthId}
        </div>
        <div style={{ marginTop: 10 }}>
          <span className={`status-pill ${verified ? 'good' : 'warn'}`}>
            {verified ? 'Verified' : 'Pending'} • Brgy. {barangay}
          </span>
        </div>
      </div>

      <p style={{ marginTop: 16, fontSize: 13, color: 'var(--ink-3)' }}>
        <Sun size={14} style={{ verticalAlign: 'middle' }} /> Show this QR pass at the counter.
      </p>
    </div>
  )
}
