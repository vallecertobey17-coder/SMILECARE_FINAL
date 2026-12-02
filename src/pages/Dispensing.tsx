import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Columns2,
  History,
  Hourglass,
  Inbox,
  Plus,
  QrCode,
  ShieldCheck,
  ShieldX,
  Trash2,
  Users,
} from 'lucide-react'
import { useStore, type DispenseReceiptItem } from '../lib/store'
import { ApiError } from '../lib/api'
import { canAct, type Session } from '../lib/auth'
import { QrScannerModal } from '../components/QrScannerModal'
import { StockLedgerPanel } from '../components/StockLedgerPanel'
import { Badge, Empty, Field, Modal, PageHead, Pager, StatCard, Toolbar, usePaged, useToast } from '../components/ui'
import { fmtDate, fmtNum, isoDate } from '../lib/utils'
import { medLabel, sourceName } from '../lib/domain'
import { verifySignedOrPlainQrPayload } from '../lib/qrVerifyClient'

export default function Dispensing({ session }: { session: Session }) {
  const store = useStore()
  const { data, update, dispenseFefo } = store
  const canDispense = canAct(session, 'dispense-medicine')
  const toast = useToast()

  const [tab, setTab] = useState<'van' | 'records' | 'ledger'>(canDispense ? 'van' : 'records')
  const [ledgerTick, setLedgerTick] = useState(0)

  const [q, setQ] = useState('')
  const [day, setDay] = useState('')
  const [src, setSrc] = useState('')
  const [showFilters, setShowFilters] = useState(false)

  // Split-Pane / Modal FEFO Dispense State
  const [qrModalOpen, setQrModalOpen] = useState(false)
  const [residentQ, setResidentQ] = useState('')
  const [sourceUnit, setSourceUnit] = useState('central')
  const [prescribedBy, setPrescribedBy] = useState('Dr. Barbara Pegg')
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState<{ medicineId: string; qty: string }[]>([{ medicineId: '', qty: '30' }])

  // Cooldown override state
  const [cooldownPrompt, setCooldownPrompt] = useState<string | null>(null)
  const [overrideReason, setOverrideReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [lastReceipt, setLastReceipt] = useState<{ txRef: string; residentName: string; receipts: DispenseReceiptItem[]; queuedOffline?: boolean } | null>(null)

  const [viewingRef, setViewingRef] = useState<string | null>(null)

  const resident = useMemo(() => {
    const raw = residentQ.trim()
    if (!raw) return undefined
    const cleanId = verifySignedOrPlainQrPayload(raw).toLowerCase()
    return data.residents.find(
      (r) =>
        r.healthId.toLowerCase() === cleanId ||
        r.name.toLowerCase() === cleanId ||
        r.id === cleanId
    )
  }, [residentQ, data.residents])

  const unitAvailable = (medId: string, uId: string) => {
    const med = data.medicines.find((m) => m.id === medId)
    if (!med) return 0
    if (uId === 'central') return med.stock
    return data.units.find((u) => u.id === uId)?.stock?.[medId] ?? 0
  }

  const activeQueueTickets = useMemo(
    () => data.tickets.filter((t) => t.status === 'SERVING' || t.status === 'WAITING').slice(0, 12),
    [data.tickets]
  )

  const requests = data.appointments
    .filter((a) => a.medicines?.length && (a.status === 'PENDING' || a.status === 'CONFIRMED'))
    .sort((a, b) => a.date.localeCompare(b.date))

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return data.dispensings
      .filter((d) => !day || d.date.startsWith(day))
      .filter((d) => !src || (d.source ?? 'central') === src)
      .filter((d) => !s || `${d.ref} ${d.residentName} ${d.items.map((i) => `${i.label} ${i.batchNumber ?? ''}`).join(' ')}`.toLowerCase().includes(s))
      .sort((a, b) => b.date.localeCompare(a.date))
  }, [data.dispensings, q, day, src])

  const paged = usePaged(rows, 10, q + day + src)

  const sources = [
    { id: 'central', name: 'Central MHO Dispensary (Dolores)' },
    ...data.units.filter((u) => u.kind === 'Rolling Botika').map((u) => ({ id: u.id, name: u.name })),
  ]

  async function executeFefoDispense(withOverride = false) {
    setErr('')
    if (!resident) return setErr('Scan a QR Health ID or select a verified Taytay resident.')
    if (resident.status !== 'APPROVED') {
      return setErr(`Resident ${resident.name} is currently ${resident.status}. Only APPROVED residents can receive medicines.`)
    }
    const validLines = items
      .filter((i) => i.medicineId)
      .map((i) => ({ medicineId: Number(i.medicineId), quantity: Math.floor(Number(i.qty)) }))
    if (validLines.length === 0) return setErr('Select at least one medicine to dispense.')
    if (validLines.some((l) => !(l.quantity > 0))) return setErr('Every medicine quantity must be a positive integer.')

    setBusy(true)
    try {
      const unitObj = data.units.find((u) => u.id === sourceUnit)
      const res = await dispenseFefo({
        residentId: Number(resident.id),
        lines: validLines,
        unitId: sourceUnit,
        barangayLocation: unitObj?.barangay || resident.barangay || 'Dolores',
        prescribedBy: prescribedBy.trim() || undefined,
        notes: notes.trim() || undefined,
        overrideCooldown: withOverride,
        overrideReason: withOverride ? overrideReason.trim() : undefined,
      })

      setCooldownPrompt(null)
      setOverrideReason('')
      setLastReceipt({
        txRef: res.txRef,
        residentName: resident.name,
        receipts: res.receipts,
        queuedOffline: res.queuedOffline,
      })
      toast(
        res.queuedOffline
          ? `Offline FEFO Dispense signed & queued (${res.txRef})`
          : `FEFO Dispense ${res.txRef} released! Ledger & stock updated.`
      )
      setItems([{ medicineId: '', qty: '30' }])
      setNotes('')
      setLedgerTick((t) => t + 1)
    } catch (e: unknown) {
      if (e instanceof ApiError && e.code === 'COOLDOWN_ACTIVE') {
        setCooldownPrompt(e.message)
      } else {
        setErr(e instanceof Error ? e.message : 'Dispensing failed.')
      }
    } finally {
      setBusy(false)
    }
  }

  const viewingDisp = viewingRef ? data.dispensings.find((d) => d.ref === viewingRef) : null

  return (
    <div className="page">
      <PageHead
        title="FEFO Medicine Dispensing"
        subtitle="Row-locked First-Expiry, First-Out (FEFO) batch allocation with eligibility verification, cooldown checks, and immutable ledger logging."
      />

      <div className="stats stats-3">
        <StatCard
          icon={<ClipboardCheck size={24} />}
          label="Completed Releases"
          value={data.dispensings.length}
          note={`${data.dispensings.filter((d) => d.date.startsWith(isoDate())).length} released today`}
          onClick={() => setTab('records')}
          active={tab === 'records'}
        />
        <StatCard
          icon={<Hourglass size={24} />}
          tone="amber"
          label="Resident Pre-Orders"
          value={requests.length}
          note="Awaiting pickup release"
          onClick={() => setTab('van')}
          active={false}
        />
        <StatCard
          icon={<History size={24} />}
          label="Immutable Stock Ledger"
          value="Live Audit"
          note="Every -/+ delta tracked"
          onClick={() => setTab('ledger')}
          active={tab === 'ledger'}
        />
      </div>

      <div className="tabs" role="tablist">
        {canDispense && (
          <button role="tab" aria-selected={tab === 'van'} className={tab === 'van' ? 'on' : ''} onClick={() => setTab('van')}>
            <Columns2 size={15} style={{ verticalAlign: 'middle', marginRight: 5 }} /> Field Van &amp; FEFO Counter
          </button>
        )}
        <button role="tab" aria-selected={tab === 'records'} className={tab === 'records' ? 'on' : ''} onClick={() => setTab('records')}>
          Dispensing Transactions ({data.dispensings.length})
        </button>
        <button role="tab" aria-selected={tab === 'ledger'} className={tab === 'ledger' ? 'on' : ''} onClick={() => setTab('ledger')}>
          <History size={15} style={{ verticalAlign: 'middle', marginRight: 5 }} /> Stock History &amp; Audit Ledger
        </button>
      </div>

      {lastReceipt && (
        <section className="card" style={{ borderLeft: '4px solid var(--status-healthy)', background: '#F0FDF4' }} role="status">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <b style={{ color: 'var(--status-healthy-fg)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={18} /> Dispense Receipt {lastReceipt.txRef} — {lastReceipt.residentName}
              </b>
              {lastReceipt.queuedOffline ? (
                <p className="small" style={{ margin: '4px 0 0' }}>
                  Signed with SHA-256 and saved in IndexedDB outbox. Will apply FEFO delta automatically upon reconnect.
                </p>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                  {lastReceipt.receipts.map((r) => (
                    <span key={r.ledgerId} className="delta-badge neg">
                      {r.quantityDelta} {r.medicineName} • Batch {r.batchNumber} (Exp {r.expiryDate}): {r.balanceBefore} → {r.balanceAfter}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="btn btn-ghost sm" onClick={() => setLastReceipt(null)}>
              Dismiss
            </button>
          </div>
        </section>
      )}

      {tab === 'ledger' ? (
        <StockLedgerPanel refreshSignal={ledgerTick} />
      ) : tab === 'van' && canDispense ? (
        <>
          {/* Tablet & Desktop Split-Pane Rolling Botika Van Layout */}
          <div className="van-split-pane">
            {/* LEFT PANE: Camera QR Scanner + Live E-Pila Queue + Pre-order Requests */}
            <div className="stack">
              <section className="card stack">
                <div className="card-head">
                  <h3>
                    <QrCode size={18} style={{ verticalAlign: 'middle' }} /> Scan QR / Select Queue
                  </h3>
                </div>
                <button type="button" className="btn btn-primary btn-block" onClick={() => setQrModalOpen(true)}>
                  <QrCode size={18} /> Open Optical QR Scanner
                </button>
                <Field label="Or search Health ID / Resident Name">
                  <input
                    list="disp-resident-datalist"
                    value={residentQ}
                    onChange={(e) => {
                      setResidentQ(e.target.value)
                      setCooldownPrompt(null)
                      setErr('')
                    }}
                    placeholder="SC-TAY-2026-018429 or Name…"
                  />
                  <datalist id="disp-resident-datalist">
                    {data.residents.map((r) => (
                      <option key={r.id} value={r.healthId}>
                        {r.name} (Brgy. {r.barangay})
                      </option>
                    ))}
                  </datalist>
                </Field>
              </section>

              <section className="card stack">
                <div className="card-head">
                  <h4>
                    <Users size={16} style={{ verticalAlign: 'middle' }} /> Active E-Pila Queue ({activeQueueTickets.length})
                  </h4>
                </div>
                {activeQueueTickets.length === 0 && <p className="muted small">No active E-Pila tickets waiting.</p>}
                <div className="stack" style={{ gap: 8 }}>
                  {activeQueueTickets.map((t) => {
                    const matchedRes = data.residents.find((r) => r.id === t.residentId || r.name === t.residentName)
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className="quick"
                        style={{ textAlign: 'left', padding: '10px 12px' }}
                        onClick={() => {
                          if (matchedRes) setResidentQ(matchedRes.healthId)
                          else setResidentQ(t.residentName)
                          if (t.unitId && sources.some((s) => s.id === t.unitId)) setSourceUnit(t.unitId)
                        }}
                      >
                        <span className={`status-pill ${t.status === 'SERVING' ? 'good' : 'neutral'}`}>
                          {t.ticketCode || `#${t.number}`}
                        </span>
                        <span className="grow">
                          <b>{t.residentName}</b>
                          <small className="muted" style={{ display: 'block' }}>
                            {t.unitName} • {t.purpose}
                          </small>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>

              {requests.length > 0 && (
                <section className="card stack">
                  <h4>
                    <Inbox size={16} style={{ verticalAlign: 'middle' }} /> Resident Medicine Pre-Orders
                  </h4>
                  {requests.map((a) => (
                    <div key={a.id} className="info-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                      <div>
                        <b>{a.residentName}</b> <span className="muted small">({a.ref})</span>
                        <div className="muted small">{a.medicines?.map((m) => `${m.label} × ${m.qty}`).join(', ')}</div>
                      </div>
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-primary sm"
                          onClick={() => {
                            const r = data.residents.find((x) => x.id === a.residentId)
                            if (r) setResidentQ(r.healthId)
                            if (a.medicines?.length) {
                              setItems(a.medicines.map((m) => ({ medicineId: m.medicineId, qty: String(m.qty) })))
                            }
                          }}
                        >
                          Load into FEFO Form
                        </button>
                        {a.status === 'PENDING' && (
                          <button
                            type="button"
                            className="btn btn-outline sm"
                            onClick={() => update('appointments', a.id, { status: 'CONFIRMED' }).then(() => toast('Request confirmed'))}
                          >
                            Confirm
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </section>
              )}
            </div>

            {/* RIGHT PANE: Verified Resident Profile + One-Tap FEFO Medicine Dispensing */}
            <section className="card stack">
              <div className="card-head">
                <div>
                  <h3>One-Tap Atomic FEFO Dispensing</h3>
                  <p className="muted small">
                    Automatically locks and deducts earliest-expiring unexpired batch (<span className="mono">SELECT … FOR UPDATE</span>).
                  </p>
                </div>
              </div>

              {resident ? (
                <div className={`elig ${resident.status === 'APPROVED' ? 'ok' : 'bad'}`}>
                  <div className="elig-head">
                    {resident.status === 'APPROVED' ? <ShieldCheck size={20} /> : <ShieldX size={20} />}
                    <b>
                      {resident.name} ({resident.healthId})
                    </b>
                    <span className={`status-pill ${resident.status === 'APPROVED' ? 'good' : 'warn'}`}>{resident.status}</span>
                  </div>
                  <small>
                    Barangay {resident.barangay}
                    {resident.priorityCategory && resident.priorityCategory !== 'NONE' ? ` • Priority: ${resident.priorityCategory}` : ''}
                    {resident.birthdate ? ` • Born ${resident.birthdate}` : ''}
                  </small>
                </div>
              ) : (
                <div className="regulatory-banner">
                  Scan a Resident QR Health ID or select a resident from the left queue to verify eligibility and dispense medicines.
                </div>
              )}

              <div className="form-grid">
                <Field label="Dispensing Location / Stock Source">
                  <select value={sourceUnit} onChange={(e) => setSourceUnit(e.target.value)}>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Prescribing / Attending Physician">
                  <input
                    value={prescribedBy}
                    onChange={(e) => setPrescribedBy(e.target.value)}
                    placeholder="Dr. Barbara Pegg"
                  />
                </Field>
              </div>

              <div className="items">
                <div className="items-head">
                  <span>Medicine (FEFO Next Batch)</span>
                  <span>Quantity</span>
                  <span />
                </div>
                {items.map((it, idx) => {
                  const m = data.medicines.find((x) => x.id === it.medicineId)
                  return (
                    <div key={idx} className="items-row">
                      <select
                        aria-label="Medicine"
                        value={it.medicineId}
                        onChange={(e) => setItems(items.map((x, k) => (k === idx ? { ...x, medicineId: e.target.value } : x)))}
                      >
                        <option value="">Choose medicine…</option>
                        {[...data.medicines]
                          .sort((a, b) => a.name.localeCompare(b.name))
                          .map((md) => {
                            const have = unitAvailable(md.id, sourceUnit)
                            return (
                              <option key={md.id} value={md.id}>
                                {medLabel(md)} — {fmtNum(have)} {md.unit} {md.fefoNextBatchNumber ? `[FEFO: ${md.fefoNextBatchNumber}]` : ''}
                              </option>
                            )
                          })}
                      </select>

                      <div className="qty">
                        <input
                          type="number"
                          min={1}
                          aria-label="Quantity"
                          value={it.qty}
                          onChange={(e) => setItems(items.map((x, k) => (k === idx ? { ...x, qty: e.target.value } : x)))}
                        />
                        <span className="muted small">{m?.unit ?? ''}</span>
                      </div>

                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Remove medicine line"
                        disabled={items.length === 1}
                        onClick={() => setItems(items.filter((_, k) => k !== idx))}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  )
                })}
                <button type="button" className="link-btn" onClick={() => setItems([...items, { medicineId: '', qty: '10' }])}>
                  <Plus size={16} /> Add another medicine
                </button>
              </div>

              <Field label="Pharmacist / Clinical Dispensing Notes (Optional)">
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. 30-day maintenance refill counseled on dosage"
                />
              </Field>

              {cooldownPrompt && (
                <div className="card stack" style={{ background: 'var(--status-warning-bg)', border: '1px solid #F59E0B' }}>
                  <div style={{ color: 'var(--status-warning-fg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertTriangle size={18} /> Duplicate-Claim Cooldown Safeguard
                  </div>
                  <p className="small" style={{ color: 'var(--status-warning-fg)', margin: 0 }}>
                    {cooldownPrompt}
                  </p>
                  <Field label="Authorized Pharmacist / Physician Override Reason">
                    <input
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="e.g. Dosage increased by Dr. Pegg / lost tablets during flood"
                    />
                  </Field>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || overrideReason.trim().length < 4}
                    onClick={() => executeFefoDispense(true)}
                  >
                    Authorize Cooldown Override &amp; Release FEFO Stock
                  </button>
                </div>
              )}

              {err && <div className="alert alert-err">{err}</div>}

              {!cooldownPrompt && (
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  disabled={busy || !resident || resident.status !== 'APPROVED'}
                  onClick={() => executeFefoDispense(false)}
                >
                  <ShieldCheck size={18} />
                  {busy ? 'Locking FEFO Batch & Releasing…' : `Verify & Release FEFO Medicine (Signed as ${session.name})`}
                </button>
              )}
            </section>
          </div>
        </>
      ) : (
        <>
          <Toolbar
            search={q}
            onSearch={setQ}
            placeholder="Search reference #, resident, medicine, or batch #..."
            status=""
            onStatus={() => undefined}
            statuses={[]}
            filtersOpen={showFilters}
            onToggleFilters={() => setShowFilters((v) => !v)}
            filterCount={[day, src].filter(Boolean).length}
            action={
              canDispense && (
                <button className="btn btn-primary" onClick={() => setTab('van')}>
                  <Plus size={18} /> Dispense Medicine
                </button>
              )
            }
          />
          {showFilters && (
            <div className="filters">
              <Field label="Date">
                <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
              </Field>
              <Field label="Dispensing Unit">
                <select value={src} onChange={(e) => setSrc(e.target.value)}>
                  <option value="">All units</option>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setDay('')
                  setSrc('')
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
                    <th>Reference &amp; Origin</th>
                    <th>Resident</th>
                    <th>Medicines &amp; FEFO Batches</th>
                    <th>Quantities</th>
                    <th>Status</th>
                    <th className="right">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.slice.map((d) => (
                    <tr key={d.ref}>
                      <td className="mono">
                        <div>
                          <b>{d.ref}</b>
                          <div className="muted small">
                            {fmtDate(d.date)} • {sourceName(data, d.source)}
                          </div>
                          {d.sourceMode === 'OFFLINE_SYNCED' && <span className="status-pill warn">OFFLINE_SYNCED</span>}
                        </div>
                      </td>
                      <td>
                        <div>
                          <b>{d.residentName}</b>
                          {d.verifiedBy && <div className="muted small">Released by {d.verifiedBy}</div>}
                        </div>
                      </td>
                      <td>
                        <div>
                          {d.items.map((i, k) => (
                            <div key={k}>
                              {i.label}{' '}
                              {i.batchNumber && (
                                <span className="mono muted small">
                                  [Batch {i.batchNumber}]
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div>
                          {d.items.map((i, k) => (
                            <div key={k}>
                              <b>{i.qty}</b>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td>
                        <Badge status="COMPLETED" />
                      </td>
                      <td className="right">
                        <button type="button" className="btn btn-outline sm" onClick={() => setViewingRef(d.ref)}>
                          Receipt
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && <Empty text="No dispensing transactions match your filter." />}
            </div>
            <Pager {...paged} onPage={paged.setPage} />
          </section>
        </>
      )}

      <QrScannerModal
        open={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        onDetected={(raw) => {
          setResidentQ(verifySignedOrPlainQrPayload(raw))
          setCooldownPrompt(null)
        }}
      />

      <Modal
        open={!!viewingDisp}
        title={viewingDisp?.ref || ''}
        subtitle={viewingDisp ? `${viewingDisp.residentName} • ${fmtDate(viewingDisp.date)}` : ''}
        onClose={() => setViewingRef(null)}
      >
        {viewingDisp && (
          <div className="stack">
            <div className="info-row">
              <span className="muted">Dispensing Location</span>
              <b>{sourceName(data, viewingDisp.source)}</b>
            </div>
            <div className="info-row">
              <span className="muted">Sync Origin</span>
              <span className={`status-pill ${viewingDisp.sourceMode === 'OFFLINE_SYNCED' ? 'warn' : 'good'}`}>
                {viewingDisp.sourceMode || 'ONLINE'}
              </span>
            </div>
            {viewingDisp.verifiedBy && (
              <div className="info-row">
                <span className="muted">Dispensed By</span>
                <b>{viewingDisp.verifiedBy}</b>
              </div>
            )}
            {viewingDisp.items.map((i, k) => (
              <div key={k} className="info-row">
                <span>
                  <b>{i.label}</b>
                  {i.batchNumber && <small className="muted" style={{ display: 'block' }}>Batch {i.batchNumber} (Exp {i.expiryDate})</small>}
                </span>
                <b>× {i.qty}</b>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  )
}
