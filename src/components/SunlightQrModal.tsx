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
    <div className="sunlight-qr-overlay" role="dialog" aria-modal="true" aria-label="Full-Screen Sunlight QR Health ID Pass">
      <button
        type="button"
        className="btn btn-outline"
        style={{ position: 'absolute', top: 20, right: 20, background: '#FFFFFF', color: '#0F172A' }}
        onClick={onClose}
      >
        <X size={18} /> Close Pass
      </button>

      <div className="sunlight-qr-frame">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, color: '#0F4C81', fontWeight: 800, marginBottom: 8 }}>
          <ShieldCheck size={20} /> TAYTAY MHO • SMILECare ID
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0' }}>
          <QR value={signedQrPayload || healthId} size={250} />
        </div>

        <h2 style={{ margin: '8px 0 4px', fontSize: 22, color: '#0F172A' }}>{residentName}</h2>
        <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 18, fontWeight: 800, letterSpacing: '0.04em', color: '#0F4C81' }}>
          {healthId}
        </div>
        <div style={{ marginTop: 8 }}>
          <span className={`status-pill ${verified ? 'good' : 'warn'}`}>
            {verified ? 'VERIFIED RESIDENT' : 'PENDING VERIFICATION'} • Brgy. {barangay}
          </span>
        </div>
      </div>

      <p style={{ marginTop: 18, fontSize: 13, color: '#334155', maxWidth: 340 }}>
        <Sun size={15} style={{ verticalAlign: 'middle' }} /> High-contrast outdoor mode active — present this screen to Rolling Botika staff for rapid optical scanning.
      </p>
    </div>
  )
}
