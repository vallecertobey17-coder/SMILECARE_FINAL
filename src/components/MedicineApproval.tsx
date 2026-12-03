import { useEffect, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { useStore } from '../lib/store'
import type { Appointment } from '../lib/types'
import { Modal, useToast } from './ui'

/**
 * The pharmacist decides how much of each requested medicine the resident may get (0 to the amount asked,
 * never more than the pickup point has). Saving confirms the request; the resident is notified.
 */
export function MedicineApproval({ appt, onClose }: { appt: Appointment | null; onClose: () => void }) {
  const { data, update } = useStore()
  const toast = useToast()
  const [qty, setQty] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const unit = appt ? data.units.find((u) => u.location === appt.location) : undefined
  const inStock = (medId: string) =>
    unit?.stock ? unit.stock[medId] ?? 0 : data.medicines.find((m) => m.id === medId)?.stock ?? 0
  const maxFor = (m: { medicineId: string; qty: number }) => Math.max(0, Math.min(m.qty, inStock(m.medicineId)))

  useEffect(() => {
    if (!appt?.medicines) return
    setErr('')
    setQty(Object.fromEntries(appt.medicines.map((m) => [m.medicineId, m.approvedQty ?? maxFor(m)])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appt?.id])

  if (!appt?.medicines) return null
  const meds = appt.medicines
  const total = meds.reduce((a, m) => a + (qty[m.medicineId] ?? 0), 0)
  const set = (m: (typeof meds)[number], v: number) =>
    setQty((q) => ({ ...q, [m.medicineId]: Math.max(0, Math.min(maxFor(m), Math.round(v) || 0)) }))

  async function save() {
    if (total === 0) return setErr('Nothing is approved. Cancel the request instead, or approve at least one medicine.')
    setBusy(true)
    setErr('')
    try {
      await update('appointments', appt!.id, {
        medicines: meds.map((m) => ({ ...m, approvedQty: qty[m.medicineId] ?? 0 })),
        ...(appt!.status === 'PENDING' ? { status: 'CONFIRMED' as const } : {}),
      })
      toast(`${appt!.ref} approved: ${total} units`)
      onClose()
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title="Approve medicine request"
      subtitle={`${appt.residentName} • ${appt.ref} • pickup at ${appt.location}`}
      onClose={onClose}
      footer={
        <div className="btn-row">
          <button className="btn btn-outline" onClick={onClose} disabled={busy}>Close</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : `Approve ${total} units`}
          </button>
        </div>
      }
    >
      <div className="stack">
        <p className="muted small">
          Decide how much the resident may get for each medicine. You can give less than asked, or 0 to leave a
          medicine out. You can't approve more than was requested or more than is in stock at the pickup point.
        </p>
        {meds.map((m) => {
          const v = qty[m.medicineId] ?? 0
          const max = maxFor(m)
          const stock = inStock(m.medicineId)
          return (
            <div key={m.medicineId} className="info-row" style={{ alignItems: 'center', gap: 12 }}>
              <span className="grow">
                <b>{m.label}</b>
                <small className="muted" style={{ display: 'block' }}>
                  Asked {m.qty} • In stock {stock}
                  {stock < m.qty && <span style={{ color: 'var(--warn, #b45309)' }}> • not enough stock for the full request</span>}
                </small>
              </span>
              <span className="btn-row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                <button type="button" className="icon-btn sm" disabled={v <= 0} onClick={() => set(m, v - 10)} aria-label={`Fewer ${m.label}`}>
                  <Minus size={14} />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={max}
                  value={v}
                  onChange={(e) => set(m, Number(e.target.value))}
                  aria-label={`Approved quantity for ${m.label}`}
                  style={{ width: 72, textAlign: 'center' }}
                />
                <button type="button" className="icon-btn sm" disabled={v >= max} onClick={() => set(m, v + 10)} aria-label={`More ${m.label}`}>
                  <Plus size={14} />
                </button>
              </span>
            </div>
          )
        })}
        {err && <div className="alert alert-err" role="alert">{err}</div>}
      </div>
    </Modal>
  )
}
