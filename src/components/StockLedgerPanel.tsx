import { useCallback, useEffect, useState } from 'react'
import { Download, FileText, RefreshCw, History } from 'lucide-react'
import { apiRequest } from '../lib/api'
import { downloadCsv, fmtDate } from '../lib/utils'
import { Empty } from './ui'

interface RawLedgerRow {
  ledger_id: string
  medicine_id: number
  generic_name: string
  strength: string
  unit: string
  batch_id: number
  batch_number: string
  expiry_date: string
  unit_id: string
  storage_location: string
  action_type: string
  quantity_delta: number
  balance_before: number
  balance_after: number
  reference_type?: string
  reference_id?: string
  reason_notes?: string
  performed_by_name?: string
  performed_by_role: string
  source_mode: 'ONLINE' | 'OFFLINE_SYNCED'
  created_at: string
}

const ACTION_LABELS: Record<string, { label: string; cls: 'pos' | 'neg' | 'disp' }> = {
  STOCK_IN: { label: 'Added (Stock-In)', cls: 'pos' },
  RETURN_IN: { label: 'Returned In', cls: 'pos' },
  ADJUSTMENT_IN: { label: 'Audit Add', cls: 'pos' },
  DISPENSE_OUT: { label: 'Dispensed (FEFO)', cls: 'neg' },
  ADJUSTMENT_OUT: { label: 'Transferred / Deducted', cls: 'disp' },
  EXPIRED_DISPOSAL: { label: 'Expired Disposal', cls: 'disp' },
  DAMAGED_WRITEOFF: { label: 'Damaged Write-Off', cls: 'disp' },
}

export function StockLedgerPanel({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [rows, setRows] = useState<RawLedgerRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [actionType, setActionType] = useState('')
  const [sourceMode, setSourceMode] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const loadLedger = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (search.trim()) qs.set('search', search.trim())
      if (actionType) qs.set('actionType', actionType)
      if (sourceMode) qs.set('sourceMode', sourceMode)
      if (fromDate) qs.set('fromDate', fromDate)
      if (toDate) qs.set('toDate', toDate)
      qs.set('limit', '120')

      const res = await apiRequest<{ total: number; items: RawLedgerRow[] }>(`/inventory/ledger?${qs.toString()}`, {
        cacheKey: `staff:ledger:${qs.toString()}`,
      })
      setRows(res.items || [])
      setTotal(res.total || 0)
    } catch {
      // Preserve existing rows if offline
    } finally {
      setLoading(false)
    }
  }, [actionType, fromDate, search, sourceMode, toDate])

  useEffect(() => {
    loadLedger()
  }, [loadLedger, refreshSignal])

  function exportCsv() {
    downloadCsv('smilecare-immutable-stock-ledger.csv', [
      [
        'Timestamp',
        'Ledger UUID',
        'Medicine',
        'Batch Number',
        'Expiry Date',
        'Action Type',
        'Delta',
        'Balance Before',
        'Balance After',
        'Reference',
        'Staff Name',
        'Role',
        'Source Mode',
        'Notes',
      ],
      ...rows.map((r) => [
        r.created_at,
        r.ledger_id,
        `${r.generic_name} ${r.strength}`,
        r.batch_number,
        String(r.expiry_date).slice(0, 10),
        r.action_type,
        String(r.quantity_delta),
        String(r.balance_before),
        String(r.balance_after),
        `${r.reference_type || ''} ${r.reference_id || ''}`.trim(),
        r.performed_by_name || 'Staff',
        r.performed_by_role,
        r.source_mode,
        r.reason_notes || '',
      ]),
    ])
  }

  function exportPrintablePdf() {
    const win = window.open('', '_blank', 'width=980,height=720')
    if (!win) return
    const htmlRows = rows
      .map(
        (r) => `<tr>
          <td>${r.created_at.slice(0, 16)}</td>
          <td><b>${r.generic_name} ${r.strength}</b><br/><small>Batch ${r.batch_number} (Exp ${String(r.expiry_date).slice(0, 10)})</small></td>
          <td>${r.action_type}</td>
          <td style="font-weight:bold;color:${r.quantity_delta >= 0 ? '#15803d' : '#b91c1c'}">${r.quantity_delta >= 0 ? '+' : ''}${r.quantity_delta} ${r.unit}</td>
          <td>${r.balance_before} → ${r.balance_after}</td>
          <td>${r.performed_by_name || 'MHO Staff'} (${r.performed_by_role})</td>
          <td>${r.source_mode}</td>
        </tr>`
      )
      .join('')
    win.document.write(`<!doctype html><html><head><title>SMILECare Immutable Inventory Ledger Report</title>
      <style>
        body { font-family: Inter, Arial, sans-serif; padding: 24px; color: #0f172a; }
        h1 { font-size: 20px; margin-bottom: 4px; color: #0F4C81; }
        p { font-size: 12px; color: #475569; margin-top: 0; }
        table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 12px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
        th { background: #f1f5f9; }
      </style></head><body>
      <h1>Taytay Municipal Health Office — Immutable Stock Movement Ledger</h1>
      <p>Generated ${new Date().toLocaleString()} • WHO/FDA AO 2013-0027 FEFO Audit Trail (${rows.length} entries)</p>
      <table><thead><tr><th>Timestamp</th><th>Medicine & Batch</th><th>Action</th><th>Delta</th><th>Balance</th><th>Actor</th><th>Mode</th></tr></thead>
      <tbody>${htmlRows}</tbody></table>
      <script>window.onload = () => { window.print(); }</script>
      </body></html>`)
    win.document.close()
  }

  return (
    <section className="card stack">
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={20} color="#0F4C81" /> Recent Stock History &amp; Immutable Audit Ledger
          </h3>
          <p className="muted small">
            Append-only MySQL stock ledger ({total} verified movements) — protected against modification or deletion by database triggers.
          </p>
        </div>
        <div className="btn-row">
          <button type="button" className="btn btn-ghost sm" onClick={loadLedger} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
          <button type="button" className="btn btn-outline sm" onClick={exportCsv} disabled={rows.length === 0}>
            <Download size={15} /> CSV Export
          </button>
          <button type="button" className="btn btn-outline sm" onClick={exportPrintablePdf} disabled={rows.length === 0}>
            <FileText size={15} /> Print / PDF
          </button>
        </div>
      </div>

      <div className="filters" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
        <label className="input-field">
          <span>Search medicine / batch / ref</span>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. Losartan, LOS-2026, SC-..." />
        </label>

        <label className="input-field">
          <span>Movement Action</span>
          <select value={actionType} onChange={(e) => setActionType(e.target.value)}>
            <option value="">All actions</option>
            <option value="STOCK_IN">STOCK_IN (+Added)</option>
            <option value="DISPENSE_OUT">DISPENSE_OUT (-Dispensed)</option>
            <option value="ADJUSTMENT_IN">ADJUSTMENT_IN (+Audit)</option>
            <option value="ADJUSTMENT_OUT">ADJUSTMENT_OUT (-Transfer/Audit)</option>
            <option value="EXPIRED_DISPOSAL">EXPIRED_DISPOSAL (-Expired)</option>
            <option value="DAMAGED_WRITEOFF">DAMAGED_WRITEOFF (-Damaged)</option>
            <option value="RETURN_IN">RETURN_IN (+Returned)</option>
          </select>
        </label>

        <label className="input-field">
          <span>Sync Origin</span>
          <select value={sourceMode} onChange={(e) => setSourceMode(e.target.value)}>
            <option value="">All origins</option>
            <option value="ONLINE">ONLINE</option>
            <option value="OFFLINE_SYNCED">OFFLINE_SYNCED</option>
          </select>
        </label>

        <label className="input-field">
          <span>From Date</span>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </label>

        <label className="input-field">
          <span>To Date</span>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </label>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Delta &amp; Action</th>
              <th>Medicine &amp; Batch #</th>
              <th>Balance (Before → After)</th>
              <th>Reference &amp; Notes</th>
              <th>Staff &amp; Role</th>
              <th>Origin &amp; Timestamp</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const meta = ACTION_LABELS[r.action_type] || {
                label: r.action_type,
                cls: r.quantity_delta >= 0 ? 'pos' : 'neg',
              }
              return (
                <tr key={r.ledger_id}>
                  <td>
                    <div>
                      <span className={`delta-badge ${meta.cls}`}>
                        {r.quantity_delta >= 0 ? `+${r.quantity_delta}` : r.quantity_delta} {r.unit}
                      </span>
                      <div className="muted small" style={{ marginTop: 4 }}>
                        {meta.label}
                      </div>
                    </div>
                  </td>
                  <td>
                    <div>
                      <b>
                        {r.generic_name} {r.strength}
                      </b>
                      <div className="muted small">
                        Batch <span className="mono">{r.batch_number}</span> • Exp {String(r.expiry_date).slice(0, 10)} • {r.unit_id}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {r.balance_before} → {r.balance_after}
                    </span>
                  </td>
                  <td>
                    <div>
                      {r.reference_id && <span className="mono small">{r.reference_id}</span>}
                      {r.reason_notes && <div className="muted small">{r.reason_notes}</div>}
                    </div>
                  </td>
                  <td>
                    <div>
                      <b>{r.performed_by_name || 'MHO Staff'}</b>
                      <div className="muted small">{r.performed_by_role}</div>
                    </div>
                  </td>
                  <td>
                    <div>
                      <span className={`status-pill ${r.source_mode === 'OFFLINE_SYNCED' ? 'warn' : 'good'}`}>
                        {r.source_mode}
                      </span>
                      <div className="muted small" style={{ marginTop: 4 }}>
                        {fmtDate(r.created_at)} {r.created_at.slice(11, 16)}
                      </div>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!loading && rows.length === 0 && <Empty text="No stock movement ledger entries match your current filter." />}
      </div>
    </section>
  )
}
