import { useState } from 'react'
import { ArrowRightLeft, Truck } from 'lucide-react'
import { useStore } from '../lib/store'
import { Empty, Field, Modal, useToast } from './ui'
import { fmtNum } from '../lib/utils'
import { medLabel } from '../lib/domain'

const LOW = 20

export function UnitStock({ readOnly: ro }: { readOnly?: boolean }) {
  const { data, transferUnitStock, readOnly: storeRO } = useStore()
  const readOnly = storeRO || !!ro
  const toast = useToast()
  const units = data.units.filter((u) => u.kind === 'Rolling Botika')
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ unitId: '', medId: '', qty: '', dir: 'load' as 'load' | 'return' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const openTransfer = (unitId = '', dir: 'load' | 'return' = 'load', medId = '') => {
    setErr('')
    setF({ unitId: unitId || units[0]?.id || '', medId, qty: '', dir })
    setOpen(true)
  }

  async function transfer() {
    const unit = data.units.find((u) => u.id === f.unitId)
    const med = data.medicines.find((m) => m.id === f.medId)
    const qty = Math.floor(Number(f.qty))
    if (!unit || !med) return setErr('Choose a Rolling Botika unit and a medicine.')
    if (!(qty > 0)) return setErr('Enter a positive transfer quantity.')

    setBusy(true)
    setErr('')
    try {
      const fromUnitId = f.dir === 'load' ? 'central' : unit.id
      const toUnitId = f.dir === 'load' ? unit.id : 'central'
      const out = await transferUnitStock({
        medicineId: Number(med.id),
        fromUnitId,
        toUnitId,
        quantity: qty,
      })
      toast(
        `${f.dir === 'load' ? 'Loaded' : 'Returned'} ${qty} ${med.unit} (${out.txRef}) — recorded in immutable stock ledger`
      )
      setOpen(false)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Transfer failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {units.length === 0 && (
        <section className="card">
          <Empty text="No Rolling Botika units configured." />
        </section>
      )}
      <div className="unit-stock-grid">
        {units.map((u) => {
          const rows = Object.entries(u.stock ?? {})
            .map(([id, qty]) => ({ m: data.medicines.find((x) => x.id === id), qty }))
            .filter((r) => r.m && r.qty > 0)
            .sort((a, b) => a.qty - b.qty)
          const low = rows.filter((r) => r.qty < LOW).length
          return (
            <section key={u.id} className="card">
              <div className="card-head">
                <div className="person">
                  <span className="unit-icon">
                    <Truck size={22} />
                  </span>
                  <span>
                    <h3>{u.name}</h3>
                    <small className="muted">
                      {u.location} • {rows.reduce((a, r) => a + r.qty, 0)} FEFO units loaded
                    </small>
                  </span>
                </div>
                {low > 0 && <span className="status-pill warn">{low} LOW</span>}
              </div>
              {rows.length === 0 && <p className="muted small">No active batches loaded on this van.</p>}
              <div className="stock-rows">
                {rows.map(({ m, qty }) => (
                  <div key={m!.id} className="info-row">
                    <span>
                      <b>{medLabel(m!)}</b>
                      <div className="bar thin">
                        <span className={qty < LOW ? 'warn' : ''} style={{ width: Math.min(100, (qty / 200) * 100) + '%' }} />
                      </div>
                    </span>
                    <span className="right">
                      <b>{qty}</b> <span className="muted small">{m!.unit}</span>
                      {qty < LOW && (
                        <div>
                          <span className={`status-pill ${qty === 0 ? 'crit' : 'warn'}`}>{qty === 0 ? 'EMPTY' : 'LOW'}</span>
                        </div>
                      )}
                    </span>
                  </div>
                ))}
              </div>
              {!readOnly && (
                <div className="btn-row end">
                  <button className="btn btn-outline sm" onClick={() => openTransfer(u.id, 'return')} disabled={!rows.length}>
                    Return to Central
                  </button>
                  <button className="btn btn-primary sm" onClick={() => openTransfer(u.id, 'load')}>
                    <ArrowRightLeft size={15} /> Load FEFO Stock
                  </button>
                </div>
              )}
            </section>
          )
        })}
      </div>

      <Modal
        open={open}
        title={f.dir === 'load' ? 'Load FEFO Stock to Rolling Botika' : 'Return Stock to Central Dispensary'}
        subtitle="Transfers earliest-expiring valid batches first and records immutable ledger entries"
        onClose={() => setOpen(false)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={transfer}>
              {busy ? 'Transferring…' : f.dir === 'load' ? 'Confirm Load' : 'Confirm Return'}
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Rolling Botika unit">
            <select value={f.unitId} onChange={(e) => setF({ ...f, unitId: e.target.value })}>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Direction">
            <select value={f.dir} onChange={(e) => setF({ ...f, dir: e.target.value as 'load' | 'return' })}>
              <option value="load">Central → Rolling Botika (Load)</option>
              <option value="return">Rolling Botika → Central (Return)</option>
            </select>
          </Field>
          <Field label="Medicine">
            <select value={f.medId} onChange={(e) => setF({ ...f, medId: e.target.value })}>
              <option value="">Choose medicine…</option>
              {[...data.medicines]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((m) => {
                  const onUnit = data.units.find((u) => u.id === f.unitId)?.stock?.[m.id] ?? 0
                  return (
                    <option key={m.id} value={m.id}>
                      {medLabel(m)} — Central {fmtNum(m.stock)} • Van {onUnit}
                    </option>
                  )
                })}
            </select>
          </Field>
          <Field label="Quantity">
            <input type="number" min={1} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
          </Field>
          {err && <div className="alert alert-err span-2">{err}</div>}
        </div>
      </Modal>
    </>
  )
}
