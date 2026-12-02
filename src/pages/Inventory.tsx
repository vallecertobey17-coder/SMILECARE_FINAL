import { useMemo, useState } from 'react'
import { History, Layers, Plus, SlidersHorizontal } from 'lucide-react'
import { Icon } from '../components/Icon'
import { useStore } from '../lib/store'
import type { LedgerActionType, Medicine, MedicineBatch, MedicineStatus } from '../lib/types'
import { UnitStock } from '../components/UnitStock'
import { SupplyOrders } from '../components/SupplyOrders'
import { StockLedgerPanel } from '../components/StockLedgerPanel'
import { canAct, type Session } from '../lib/auth'
import { Badge, Confirm, Empty, Field, Modal, PageHead, Pager, RowMenu, StatCard, Toolbar, usePaged, useToast } from '../components/ui'
import { fmtNum } from '../lib/utils'

const STATUSES: MedicineStatus[] = ['GOOD', 'LOW STOCK', 'EXPIRING SOON', 'EXPIRED', 'OUT OF STOCK']
const FORMS = ['tablet', 'capsule', 'syrup', 'suspension', 'sachet', 'injection', 'ointment', 'inhaler', 'drops']

type Draft = Omit<Medicine, 'id'>
const blank = (): Draft => ({
  name: '',
  brandName: '',
  strength: '',
  form: 'tablet',
  category: 'Primary Care',
  abcClass: 'B',
  venClass: 'E',
  stock: 0,
  unit: 'tablets',
  expiry: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
  reorderLevel: 150,
  location: 'Central Dispensary',
  purpose: '',
  usage: '',
})

function computeMedStatus(m: Medicine): MedicineStatus {
  const avail = m.totalAvailable ?? m.stock
  if (avail <= 0 && (m.expiredQty ?? 0) > 0) return 'EXPIRED'
  if (avail <= 0) return 'OUT OF STOCK'
  if (avail <= m.reorderLevel) return 'LOW STOCK'
  if ((m.nearExpiryQty ?? 0) > 0) return 'EXPIRING SOON'
  return 'GOOD'
}

function expiryToneClass(dateStr: string): 'good' | 'warn' | 'crit' {
  const days = Math.floor((new Date(`${dateStr.slice(0, 10)}T00:00:00Z`).getTime() - Date.now()) / 86_400_000)
  if (days <= 30) return 'crit'
  if (days <= 90) return 'warn'
  return 'good'
}

export default function Inventory({ session }: { session: Session }) {
  const store = useStore()
  const { data, add, update, remove, stockInBatch, adjustBatch } = store
  const canManageMasterlist = canAct(session, 'manage-inventory')
  const canStockTx = canAct(session, 'stock-tx-inventory')
  const canAdjust = canAct(session, 'adjust-inventory')
  const toast = useToast()

  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [form, setForm] = useState('')
  const [sort, setSort] = useState('name')
  const [view, setView] = useState<'central' | 'units' | 'orders' | 'ledger'>('central')
  const [ledgerTick, setLedgerTick] = useState(0)

  const [editing, setEditing] = useState<{ id?: string; draft: Draft } | null>(null)
  const [restockOpen, setRestockOpen] = useState(false)
  const [restock, setRestock] = useState({
    medicineId: '',
    batchNumber: '',
    expiryDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
    qty: '',
    supplierSource: 'Rizal Provincial Pharma Distributors',
    storageLocation: 'Central Dispensary',
    unitId: 'central',
    reasonNotes: '',
  })

  const [batchDrawerMed, setBatchDrawerMed] = useState<Medicine | null>(null)
  const [adjustModal, setAdjustModal] = useState<{
    batch: MedicineBatch
    medName: string
    actionType: Exclude<LedgerActionType, 'STOCK_IN' | 'DISPENSE_OUT'>
    qty: string
    reason: string
  } | null>(null)

  const [deleting, setDeleting] = useState<Medicine | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const withStatus = useMemo(() => data.medicines.map((m) => ({ m, st: computeMedStatus(m) })), [data.medicines])
  const totalUnits = data.medicines.reduce((a, m) => a + (m.totalAvailable ?? m.stock ?? 0), 0)
  const lowCount = withStatus.filter((x) => x.st === 'LOW STOCK' || x.st === 'OUT OF STOCK').length
  const expCount = data.medicines.filter((m) => (m.nearExpiryQty ?? 0) > 0 || (m.expiredQty ?? 0) > 0).length

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    const r = withStatus
      .filter((x) => !status || x.st === status)
      .filter((x) => !form || x.m.form === form)
      .filter((x) => !s || `${x.m.name} ${x.m.brandName ?? ''} ${x.m.strength} ${x.m.form} ${x.m.fefoNextBatchNumber ?? ''}`.toLowerCase().includes(s))
    const cmp: Record<string, (a: (typeof r)[0], b: (typeof r)[0]) => number> = {
      name: (a, b) => a.m.name.localeCompare(b.m.name),
      stockAsc: (a, b) => (a.m.totalAvailable ?? a.m.stock) - (b.m.totalAvailable ?? b.m.stock),
      stockDesc: (a, b) => (b.m.totalAvailable ?? b.m.stock) - (a.m.totalAvailable ?? a.m.stock),
      expiry: (a, b) => a.m.expiry.localeCompare(b.m.expiry),
    }
    return r.sort(cmp[sort])
  }, [withStatus, q, status, form, sort])

  const paged = usePaged(rows, 8, q + status + form + sort)

  async function saveMaster() {
    if (!editing) return
    const d = editing.draft
    if (!d.name.trim()) return setErr('Generic medicine name is required.')
    if (!d.strength.trim()) return setErr('Dosage strength is required (e.g. 500mg).')
    setBusy(true)
    setErr('')
    try {
      const clean = {
        ...d,
        name: d.name.trim(),
        strength: d.strength.trim(),
        stock: Math.floor(Number(d.stock)),
        reorderLevel: Math.floor(Number(d.reorderLevel)),
      }
      if (editing.id) await update('medicines', editing.id, clean)
      else await add('medicines', clean)
      toast(editing.id ? 'Medicine metadata updated' : 'Medicine added to inventory masterlist')
      setEditing(null)
      setLedgerTick((t) => t + 1)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Unable to save medicine')
    } finally {
      setBusy(false)
    }
  }

  async function doBatchStockIn() {
    const qty = Math.floor(Number(restock.qty))
    if (!restock.medicineId) return setErr('Choose a medicine.')
    if (!restock.batchNumber.trim()) return setErr('Enter the manufacturer Batch / Lot number.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(restock.expiryDate)) return setErr('Select a valid expiry date (YYYY-MM-DD).')
    if (!(qty > 0)) return setErr('Enter a positive quantity received.')

    setBusy(true)
    setErr('')
    try {
      const out = await stockInBatch({
        medicineId: Number(restock.medicineId),
        batchNumber: restock.batchNumber.trim(),
        expiryDate: restock.expiryDate,
        quantity: qty,
        supplierSource: restock.supplierSource.trim() || 'MHO Procurement',
        storageLocation: restock.storageLocation.trim() || 'Central Dispensary',
        unitId: restock.unitId,
        reasonNotes: restock.reasonNotes.trim() || undefined,
      })
      toast(
        out.queuedOffline
          ? `Queued +${qty} offline in IndexedDB outbox`
          : `Stock-In recorded: +${qty} (Batch ${restock.batchNumber}: ${out.balanceBefore} → ${out.balanceAfter})`
      )
      setRestockOpen(false)
      setLedgerTick((t) => t + 1)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Stock-in failed')
    } finally {
      setBusy(false)
    }
  }

  async function submitAdjustment() {
    if (!adjustModal) return
    const qty = Math.floor(Number(adjustModal.qty))
    if (!(qty > 0)) return setErr('Adjustment quantity must be greater than zero.')
    if (adjustModal.reason.trim().length < 3) return setErr('Enter an audit reason (at least 3 characters).')
    setBusy(true)
    setErr('')
    try {
      const out = await adjustBatch({
        batchId: adjustModal.batch.id,
        actionType: adjustModal.actionType,
        quantity: qty,
        reasonNotes: adjustModal.reason.trim(),
      })
      toast(
        `Ledger updated (${adjustModal.actionType}): ${out.delta >= 0 ? '+' : ''}${out.delta} (${out.balanceBefore} → ${out.balanceAfter})`
      )
      setAdjustModal(null)
      setBatchDrawerMed(null)
      setLedgerTick((t) => t + 1)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Adjustment failed')
    } finally {
      setBusy(false)
    }
  }

  const setDraft = (k: keyof Draft, v: string | number) =>
    setEditing((e) => (e ? { ...e, draft: { ...e.draft, [k]: v } } : e))

  const openStockInModal = (medId = '') => {
    setErr('')
    setRestock((prev) => ({
      ...prev,
      medicineId: medId,
      batchNumber: `LOT-${new Date().getFullYear()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      qty: '',
      reasonNotes: '',
    }))
    setRestockOpen(true)
  }

  return (
    <div className="page">
      <PageHead
        title="Medicine Inventory & FEFO Batch Control"
        subtitle="WHO / FDA AO 2013-0027 compliant batch tracking, ABC-VEN classification, and immutable stock movement ledger."
      />

      <div className="stats stats-3">
        <StatCard
          icon={<Icon name="pill" />}
          label="Active Formulary"
          value={data.medicines.length}
          note={`${fmtNum(totalUnits)} unexpired FEFO units`}
          onClick={() => setStatus('')}
          active={status === ''}
        />
        <StatCard
          icon={<Icon name="stat-bell" />}
          tone="amber"
          label="Low / Out of Stock"
          value={lowCount}
          note={lowCount > 0 ? 'Below MHO reorder threshold' : 'All items above reorder level'}
          onClick={() => setStatus('LOW STOCK')}
          active={status === 'LOW STOCK'}
        />
        <StatCard
          icon={<Icon name="stat-x" />}
          tone="orange"
          label="Near-Expiry / Quarantined"
          value={expCount}
          note="90-day FEFO watchlist & quarantined lots"
          onClick={() => setStatus('EXPIRING SOON')}
          active={status === 'EXPIRING SOON'}
        />
      </div>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={view === 'central'} className={view === 'central' ? 'on' : ''} onClick={() => setView('central')}>
          Formulary &amp; FEFO Batches
        </button>
        <button role="tab" aria-selected={view === 'units'} className={view === 'units' ? 'on' : ''} onClick={() => setView('units')}>
          Rolling Botika Units
        </button>
        <button role="tab" aria-selected={view === 'orders'} className={view === 'orders' ? 'on' : ''} onClick={() => setView('orders')}>
          Suppliers &amp; Orders
          {data.orders.filter((o) => o.status === 'REQUESTED').length > 0 && (
            <span className="count">{data.orders.filter((o) => o.status === 'REQUESTED').length}</span>
          )}
        </button>
        <button role="tab" aria-selected={view === 'ledger'} className={view === 'ledger' ? 'on' : ''} onClick={() => setView('ledger')}>
          <History size={15} style={{ verticalAlign: 'middle', marginRight: 5 }} /> Stock History &amp; Audit Ledger
        </button>
      </div>

      {view === 'ledger' ? (
        <StockLedgerPanel refreshSignal={ledgerTick} />
      ) : view === 'orders' ? (
        <SupplyOrders session={session} />
      ) : view === 'units' ? (
        <UnitStock readOnly={!canStockTx} />
      ) : (
        <>
          <Toolbar
            search={q}
            onSearch={setQ}
            placeholder="Search medicine, strength, or batch #..."
            status={status}
            onStatus={setStatus}
            statuses={STATUSES}
            filtersOpen={showFilters}
            onToggleFilters={() => setShowFilters((v) => !v)}
            filterCount={form ? 1 : 0}
            action={
              <div className="btn-row">
                {canManageMasterlist && (
                  <button
                    className="btn btn-outline"
                    onClick={() => {
                      setErr('')
                      setEditing({ draft: blank() })
                    }}
                  >
                    <Plus size={18} /> New Medicine
                  </button>
                )}
                {canStockTx && (
                  <button className="btn btn-primary" onClick={() => openStockInModal()}>
                    <Icon name="add" /> Batch Stock-In
                  </button>
                )}
              </div>
            }
          />

          {showFilters && (
            <div className="filters">
              <Field label="Dosage Form">
                <select value={form} onChange={(e) => setForm(e.target.value)}>
                  <option value="">All forms</option>
                  {FORMS.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </Field>
              <Field label="Sort by">
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="name">Name (A–Z)</option>
                  <option value="stockAsc">Stock (lowest first)</option>
                  <option value="stockDesc">Stock (highest first)</option>
                  <option value="expiry">FEFO Expiry (soonest first)</option>
                </select>
              </Field>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setForm('')
                  setSort('name')
                }}
              >
                Clear filters
              </button>
            </div>
          )}

          <section className="table-card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Medicine &amp; ABC-VEN</th>
                    <th>Form &amp; Category</th>
                    <th>Unexpired FEFO Stock</th>
                    <th>Status</th>
                    <th>Next FEFO Batch &amp; Expiry</th>
                    <th className="right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.slice.map(({ m, st }) => {
                    const avail = m.totalAvailable ?? m.stock
                    const tone = m.expiry ? expiryToneClass(m.expiry) : 'good'
                    return (
                      <tr key={m.id}>
                        <td>
                          <div>
                            <b>{m.name}</b> {m.brandName && <span className="muted small">({m.brandName})</span>}
                            <div className="muted small" style={{ marginTop: 3, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <span className="status-pill neutral">
                                ABC: {m.abcClass ?? 'B'} • VEN: {m.venClass ?? 'E'}
                              </span>
                              <span>Reorder ≤ {m.reorderLevel}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div>
                            {m.strength} {m.form}
                            {m.category && <div className="muted small">{m.category}</div>}
                          </div>
                        </td>
                        <td>
                          <div>
                            <b>{fmtNum(avail)}</b> <span className="muted">{m.unit}</span>
                            <div className="muted small">Central: {fmtNum(m.stock)}</div>
                            {(m.expiredQty ?? 0) > 0 && (
                              <div style={{ color: 'var(--status-critical)', fontSize: 11.5, fontWeight: 600 }}>
                                +{m.expiredQty} quarantined expired
                              </div>
                            )}
                          </div>
                        </td>
                        <td>
                          <Badge status={st} />
                        </td>
                        <td>
                          <div>
                            {m.fefoNextBatchNumber ? (
                              <>
                                <div className="mono small" style={{ fontWeight: 700 }}>
                                  {m.fefoNextBatchNumber}
                                </div>
                                <span className={`status-pill ${tone}`}>Exp {m.expiry}</span>
                              </>
                            ) : (
                              <span className="muted small">No active batch</span>
                            )}
                          </div>
                        </td>
                        <td className="right">
                          <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="btn btn-outline sm"
                              onClick={() => {
                                setErr('')
                                setBatchDrawerMed(m)
                              }}
                            >
                              <Layers size={14} /> Batches ({m.batches?.length ?? 0})
                            </button>
                            <RowMenu
                              label={`Actions for ${m.name}`}
                              items={[
                                { label: 'Batch Stock-In', onClick: () => openStockInModal(m.id), hidden: !canStockTx },
                                {
                                  label: 'Inspect / Adjust Batches',
                                  onClick: () => {
                                    setErr('')
                                    setBatchDrawerMed(m)
                                  },
                                  hidden: !canAdjust,
                                },
                                {
                                  label: 'Edit Master Metadata',
                                  onClick: () => {
                                    setErr('')
                                    setEditing({ id: m.id, draft: { ...blank(), ...m } })
                                  },
                                  hidden: !canManageMasterlist,
                                },
                                {
                                  label: 'Deactivate Medicine',
                                  onClick: () => setDeleting(m),
                                  danger: true,
                                  hidden: !canManageMasterlist,
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {rows.length === 0 && <Empty text="No medicines match your current search or filter." />}
            </div>
            <Pager {...paged} onPage={paged.setPage} />
          </section>
        </>
      )}

      {/* Batch Inspector & Audit Adjustment Modal */}
      <Modal
        open={!!batchDrawerMed}
        wide
        title={batchDrawerMed ? `${batchDrawerMed.name} (${batchDrawerMed.strength}) — FEFO Batches` : ''}
        subtitle="Dispensing strictly locks earliest-expiring ACTIVE / NEAR_EXPIRY batches first; EXPIRED batches are automatically quarantined."
        onClose={() => setBatchDrawerMed(null)}
        footer={
          canStockTx && batchDrawerMed ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const mid = batchDrawerMed.id
                setBatchDrawerMed(null)
                openStockInModal(mid)
              }}
            >
              <Plus size={16} /> Receive New Batch
            </button>
          ) : undefined
        }
      >
        {batchDrawerMed && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Batch / Lot #</th>
                  <th>Location / Unit</th>
                  <th>Expiry Date</th>
                  <th>Available / Initial</th>
                  <th>FEFO Status</th>
                  <th className="right">Audit Adjust</th>
                </tr>
              </thead>
              <tbody>
                {(batchDrawerMed.batches ?? []).map((b) => (
                  <tr key={b.id}>
                    <td className="mono">
                      <b>{b.batchNumber}</b>
                      <div className="muted small">{b.supplierSource || 'MHO Procurement'}</div>
                    </td>
                    <td>
                      {b.unitId} • {b.storageLocation}
                    </td>
                    <td>
                      <span className={`status-pill ${expiryToneClass(b.expiryDate)}`}>{b.expiryDate}</span>
                    </td>
                    <td>
                      <b>{b.quantityAvailable}</b> / {b.initialQuantity} {batchDrawerMed.unit}
                    </td>
                    <td>
                      <span
                        className={`status-pill ${
                          b.status === 'ACTIVE'
                            ? 'good'
                            : b.status === 'NEAR_EXPIRY'
                              ? 'warn'
                              : b.status === 'EXPIRED'
                                ? 'crit'
                                : 'neutral'
                        }`}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td className="right">
                      {canAdjust && (
                        <button
                          type="button"
                          className="btn btn-outline sm"
                          onClick={() => {
                            setErr('')
                            setAdjustModal({
                              batch: b,
                              medName: `${batchDrawerMed.name} ${batchDrawerMed.strength}`,
                              actionType: b.status === 'EXPIRED' ? 'EXPIRED_DISPOSAL' : 'ADJUSTMENT_OUT',
                              qty: '',
                              reason: '',
                            })
                          }}
                        >
                          <SlidersHorizontal size={14} /> Adjust
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(batchDrawerMed.batches ?? []).length === 0 && <Empty text="No batches recorded for this medicine yet." />}
          </div>
        )}
      </Modal>

      {/* Batch Adjustment Modal */}
      <Modal
        open={!!adjustModal}
        title="Record Batch Stock Adjustment"
        subtitle={adjustModal ? `${adjustModal.medName} • Batch ${adjustModal.batch.batchNumber} (${adjustModal.batch.quantityAvailable} available)` : ''}
        onClose={() => setAdjustModal(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setAdjustModal(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submitAdjustment}>
              {busy ? 'Recording…' : 'Commit to Immutable Ledger'}
            </button>
          </>
        }
      >
        {adjustModal && (
          <div className="stack">
            <Field label="Ledger Action Type">
              <select
                value={adjustModal.actionType}
                onChange={(e) =>
                  setAdjustModal({
                    ...adjustModal,
                    actionType: e.target.value as Exclude<LedgerActionType, 'STOCK_IN' | 'DISPENSE_OUT'>,
                  })
                }
              >
                <option value="ADJUSTMENT_IN">ADJUSTMENT_IN (+Physical Count Gain)</option>
                <option value="RETURN_IN">RETURN_IN (+Unopened Return)</option>
                <option value="ADJUSTMENT_OUT">ADJUSTMENT_OUT (-Physical Count Variance)</option>
                <option value="EXPIRED_DISPOSAL">EXPIRED_DISPOSAL (-Quarantined Expired Pull)</option>
                <option value="DAMAGED_WRITEOFF">DAMAGED_WRITEOFF (-Damaged / Spoiled)</option>
              </select>
            </Field>
            <Field label="Quantity">
              <input
                type="number"
                min={1}
                value={adjustModal.qty}
                onChange={(e) => setAdjustModal({ ...adjustModal, qty: e.target.value })}
                placeholder="Enter positive integer quantity"
              />
            </Field>
            <Field label="Mandatory Clinical / Pharmacy Audit Reason">
              <input
                value={adjustModal.reason}
                onChange={(e) => setAdjustModal({ ...adjustModal, reason: e.target.value })}
                placeholder="e.g. Monthly physical inventory count reconciliation"
              />
            </Field>
            {err && <div className="alert alert-err">{err}</div>}
          </div>
        )}
      </Modal>

      {/* Master Medicine Create / Edit Modal */}
      <Modal
        open={!!editing}
        wide
        title={editing?.id ? 'Edit Medicine Formulary Record' : 'Add Medicine to MHO Formulary'}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={saveMaster}>
              {editing?.id ? 'Save Changes' : 'Create Medicine'}
            </button>
          </>
        }
      >
        {editing && (
          <div className="form-grid">
            <Field label="Generic Name">
              <input value={editing.draft.name} onChange={(e) => setDraft('name', e.target.value)} placeholder="Losartan Potassium" />
            </Field>
            <Field label="Brand Name (Optional)">
              <input
                value={editing.draft.brandName || ''}
                onChange={(e) => setDraft('brandName', e.target.value)}
                placeholder="Lifezar"
              />
            </Field>
            <Field label="Dosage Strength">
              <input value={editing.draft.strength} onChange={(e) => setDraft('strength', e.target.value)} placeholder="50mg" />
            </Field>
            <Field label="Dosage Form">
              <select value={editing.draft.form} onChange={(e) => setDraft('form', e.target.value)}>
                {FORMS.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </Field>
            <Field label="ABC Class (Consumption Value)">
              <select value={editing.draft.abcClass || 'B'} onChange={(e) => setDraft('abcClass', e.target.value)}>
                <option value="A">Class A (High Volume / Critical)</option>
                <option value="B">Class B (Moderate)</option>
                <option value="C">Class C (Low Cost / Routine)</option>
              </select>
            </Field>
            <Field label="VEN Class (Clinical Criticality)">
              <select value={editing.draft.venClass || 'E'} onChange={(e) => setDraft('venClass', e.target.value)}>
                <option value="V">Vital (V)</option>
                <option value="E">Essential (E)</option>
                <option value="N">Non-Essential / Supportive (N)</option>
              </select>
            </Field>
            <Field label="Unit of Measure">
              <input value={editing.draft.unit} onChange={(e) => setDraft('unit', e.target.value)} placeholder="tablets" />
            </Field>
            <Field label="Reorder Threshold">
              <input
                type="number"
                min={0}
                value={editing.draft.reorderLevel}
                onChange={(e) => setDraft('reorderLevel', Number(e.target.value))}
              />
            </Field>
            {!editing.id && (
              <>
                <Field label="Initial Batch Stock (Optional)">
                  <input
                    type="number"
                    min={0}
                    value={editing.draft.stock}
                    onChange={(e) => setDraft('stock', Number(e.target.value))}
                  />
                </Field>
                <Field label="Initial Batch Expiry Date">
                  <input type="date" value={editing.draft.expiry} onChange={(e) => setDraft('expiry', e.target.value)} />
                </Field>
              </>
            )}
            <div className="span-2">
              <Field label="Therapeutic Purpose (Visible to Residents & Smile Assistant)">
                <input
                  value={editing.draft.purpose || ''}
                  onChange={(e) => setDraft('purpose', e.target.value)}
                  placeholder="e.g. Hypertension blood pressure maintenance"
                />
              </Field>
            </div>
            <div className="span-2">
              <Field label="General Usage Guidance">
                <input
                  value={editing.draft.usage || ''}
                  onChange={(e) => setDraft('usage', e.target.value)}
                  placeholder="e.g. Take strictly as prescribed by an MHO physician."
                />
              </Field>
            </div>
            {err && <div className="alert alert-err span-2">{err}</div>}
          </div>
        )}
      </Modal>

      {/* Batch Stock-In Modal */}
      <Modal
        open={restockOpen}
        wide
        title="Batch Stock-In (FEFO Delivery Receipt)"
        subtitle="Creates or increments a batch lot, updates stock, writes an immutable STOCK_IN ledger entry, and notifies Pharmacists/Admins"
        onClose={() => setRestockOpen(false)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setRestockOpen(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={doBatchStockIn}>
              {busy ? 'Recording…' : 'Confirm Batch Stock-In'}
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Medicine">
            <select value={restock.medicineId} onChange={(e) => setRestock({ ...restock, medicineId: e.target.value })}>
              <option value="">Choose medicine…</option>
              {[...data.medicines]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.strength} ({fmtNum(m.totalAvailable ?? m.stock)} available)
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Destination Unit">
            <select value={restock.unitId} onChange={(e) => setRestock({ ...restock, unitId: e.target.value })}>
              <option value="central">Central MHO Dispensary</option>
              {data.units
                .filter((u) => u.kind === 'Rolling Botika')
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Batch / Lot Number">
            <input
              value={restock.batchNumber}
              onChange={(e) => setRestock({ ...restock, batchNumber: e.target.value })}
              placeholder="e.g. LOS-2027-D4"
            />
          </Field>
          <Field label="Exact Expiry Date">
            <input type="date" value={restock.expiryDate} onChange={(e) => setRestock({ ...restock, expiryDate: e.target.value })} />
          </Field>
          <Field label="Quantity Received">
            <input
              type="number"
              min={1}
              value={restock.qty}
              onChange={(e) => setRestock({ ...restock, qty: e.target.value })}
              placeholder="e.g. 200"
            />
          </Field>
          <Field label="Storage Shelf / Bin">
            <input
              value={restock.storageLocation}
              onChange={(e) => setRestock({ ...restock, storageLocation: e.target.value })}
              placeholder="Shelf A-01"
            />
          </Field>
          <Field label="Supplier Source">
            <input
              value={restock.supplierSource}
              onChange={(e) => setRestock({ ...restock, supplierSource: e.target.value })}
            />
          </Field>
          <Field label="Delivery Reference / Notes">
            <input
              value={restock.reasonNotes}
              onChange={(e) => setRestock({ ...restock, reasonNotes: e.target.value })}
              placeholder="DR # / PO #"
            />
          </Field>
          {err && <div className="alert alert-err span-2">{err}</div>}
        </div>
      </Modal>

      <Confirm
        open={!!deleting}
        title="Deactivate medicine?"
        text={`${deleting?.name} ${deleting?.strength} will be marked inactive in the active formulary while preserving all historical ledger records.`}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return
          try {
            await remove('medicines', deleting.id)
            toast('Medicine deactivated')
          } catch (e: unknown) {
            toast(e instanceof Error ? e.message : 'Unable to deactivate', 'err')
          }
        }}
      />
    </div>
  )
}
