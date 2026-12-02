import { useEffect, useState } from 'react'
import { Activity, AlertTriangle, Download, FileText, Layers, Pill, Users } from 'lucide-react'
import { apiRequest } from '../lib/api'
import type { Session } from '../lib/auth'
import { Empty, PageHead, StatCard, useToast } from '../components/ui'
import { TrafficAnalyticsTab } from '../components/TrafficAnalyticsTab'
import { HealthMap, DeploymentPlanner, AuditLog } from './AnalyticsTabs'
import { downloadCsv, fmtNum } from '../lib/utils'

interface AnalyticsApiData {
  roleScope: string
  health: null | {
    byBarangay: Array<{
      barangay: string
      registered_residents: number
      verified_residents: number
      priority_residents: number
      consultations_count: number
      elevated_bp_count: number
      elevated_sugar_count: number
      vaccinations_count: number
    }>
    vitalsSummary: {
      total_consults: number
      high_bp: number
      high_sugar: number
    }
    deploymentRecommendations: Array<{
      barangay: string
      score: number
      pendingRequests: number
      elevatedBp: number
      elevatedSugar: number
      priorityResidents: number
      recommendedFocus: string
    }>
  }
  inventory: null | {
    abcVenMatrix: Array<{
      id: number
      generic_name: string
      strength: string
      abc_class: string
      ven_class: string
      unit: string
      reorder_level: number
      available_stock: number
    }>
    movementVelocity: Array<{
      id: number
      generic_name: string
      strength: string
      abc_class: string
      ven_class: string
      unit: string
      dispensed_30d: number
      dispense_events: number
      velocityClass: 'FAST_MOVING' | 'MODERATE' | 'SLOW_MOVING'
    }>
    expiryWatchlist: Array<{
      batch_id: number
      batch_number: string
      expiry_date: string
      quantity_available: number
      unit_id: string
      days_until_expiry: number
      generic_name: string
      strength: string
      unit: string
      abc_class: string
      ven_class: string
      windowBucket: string
    }>
  }
}

export default function Analytics({ session }: { session: Session }) {
  const toast = useToast()
  const role = session.authoritativeRole
  const isAdmin = role === 'ADMIN'
  const canHealth = role === 'ADMIN' || role === 'DOCTOR'
  const canInventory = role === 'ADMIN' || role === 'PHARMACIST'

  const defaultTab = canInventory && !canHealth ? 'inventory' : 'overview'
  const [tab, setTab] = useState<'overview' | 'inventory' | 'map' | 'plan' | 'audit' | 'traffic'>(defaultTab)
  const [serverData, setServerData] = useState<AnalyticsApiData | null>(null)

  useEffect(() => {
    apiRequest<AnalyticsApiData>('/analytics/overview', { cacheKey: `analytics:overview:${role}` })
      .then(setServerData)
      .catch(() => undefined)
  }, [role])

  function exportInventoryCsv() {
    if (!serverData?.inventory) return
    downloadCsv('smilecare-abc-ven-fefo-analytics.csv', [
      ['Medicine', 'Strength', 'ABC Class', 'VEN Class', 'Available Stock', 'Reorder Level', '30d Dispensed', 'Velocity'],
      ...serverData.inventory.movementVelocity.map((mv) => {
        const mat = serverData.inventory?.abcVenMatrix.find((x) => x.id === mv.id)
        return [
          mv.generic_name,
          mv.strength,
          mv.abc_class,
          mv.ven_class,
          String(mat?.available_stock ?? 0),
          String(mat?.reorder_level ?? 0),
          String(mv.dispensed_30d),
          mv.velocityClass,
        ]
      }),
    ])
    toast('ABC-VEN & Velocity CSV exported')
  }

  function exportPrintablePdf() {
    const win = window.open('', '_blank', 'width=980,height=740')
    if (!win) return
    const invRows = (serverData?.inventory?.movementVelocity || [])
      .map(
        (m) =>
          `<tr><td><b>${m.generic_name} ${m.strength}</b></td><td>${m.abc_class} / ${m.ven_class}</td><td>${m.dispensed_30d} ${m.unit}</td><td>${m.velocityClass}</td></tr>`
      )
      .join('')
    const brgyRows = (serverData?.health?.byBarangay || [])
      .map(
        (b) =>
          `<tr><td><b>${b.barangay}</b></td><td>${b.registered_residents} (${b.verified_residents} verified)</td><td>${b.consultations_count}</td><td>BP: ${b.elevated_bp_count} • Sugar: ${b.elevated_sugar_count}</td><td>${b.vaccinations_count}</td></tr>`
      )
      .join('')

    win.document.write(`<!doctype html><html><head><title>SMILECare MHO Analytics Report</title>
      <style>
        body { font-family: Poppins, Arial, sans-serif; padding: 24px; color: #0B2F47; }
        h1 { color: #006398; font-size: 20px; margin-bottom: 4px; }
        h2 { color: #006398; font-size: 15px; margin-top: 22px; }
        table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
        th, td { border: 1px solid #CFE8FB; padding: 8px; text-align: left; }
        th { background: #EEF7FD; }
      </style></head><body>
      <h1>Taytay Municipal Health Office — SMILECare Executive Analytics Report</h1>
      <p style="font-size:12px;color:#2B6285">Generated ${new Date().toLocaleString()} by ${session.name} (${session.role})</p>
      ${brgyRows ? `<h2>Barangay Health & Demographics Summary</h2><table><thead><tr><th>Barangay</th><th>Residents</th><th>Consultations</th><th>Elevated Vitals</th><th>Vaccinations</th></tr></thead><tbody>${brgyRows}</tbody></table>` : ''}
      ${invRows ? `<h2>WHO/FDA ABC-VEN & 30-Day Movement Velocity</h2><table><thead><tr><th>Medicine</th><th>ABC / VEN</th><th>30d Dispensed</th><th>Movement Class</th></tr></thead><tbody>${invRows}</tbody></table>` : ''}
      <script>window.onload = () => { window.print(); }</script>
      </body></html>`)
    win.document.close()
  }

  return (
    <div className="page">
      <PageHead
        title="Analytics & Reports"
        subtitle="Health trends, stock movement, and system telemetry."
        actions={
          <div className="btn-row">
            {canInventory && (
              <button type="button" className="btn btn-outline" onClick={exportInventoryCsv}>
                <Download size={16} /> Export CSV
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={exportPrintablePdf}>
              <FileText size={16} /> PDF Report
            </button>
          </div>
        }
      />

      <div className="tabs" role="tablist">
        {canHealth && (
          <button role="tab" aria-selected={tab === 'overview'} className={tab === 'overview' ? 'on' : ''} onClick={() => setTab('overview')}>
            Overview
          </button>
        )}
        {canInventory && (
          <button role="tab" aria-selected={tab === 'inventory'} className={tab === 'inventory' ? 'on' : ''} onClick={() => setTab('inventory')}>
            Inventory
          </button>
        )}
        {canHealth && (
          <button role="tab" aria-selected={tab === 'map'} className={tab === 'map' ? 'on' : ''} onClick={() => setTab('map')}>
            Barangay Map
          </button>
        )}
        {canHealth && (
          <button role="tab" aria-selected={tab === 'plan'} className={tab === 'plan' ? 'on' : ''} onClick={() => setTab('plan')}>
            Deployment Planner
          </button>
        )}
        {isAdmin && (
          <button role="tab" aria-selected={tab === 'audit'} className={tab === 'audit' ? 'on' : ''} onClick={() => setTab('audit')}>
            Security Audit Trail
          </button>
        )}
        {isAdmin && (
          <button role="tab" aria-selected={tab === 'traffic'} className={tab === 'traffic' ? 'on' : ''} onClick={() => setTab('traffic')}>
            <Activity size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} /> System &amp; Traffic Health
          </button>
        )}
      </div>

      {tab === 'traffic' && isAdmin && <TrafficAnalyticsTab />}
      {tab === 'map' && canHealth && <HealthMap />}
      {tab === 'plan' && canHealth && (
        <DeploymentPlanner
          onSchedule={(b) => {
            toast(`Schedule visit for Brgy. ${b} in Health Services`)
            window.location.hash = 'services'
          }}
        />
      )}
      {tab === 'audit' && isAdmin && <AuditLog />}

      {tab === 'overview' && canHealth && (
        <div className="stack">
          <div className="stats stats-3">
            <StatCard
              icon={<Users size={22} />}
              label="Total Consultations"
              value={fmtNum(Number(serverData?.health?.vitalsSummary.total_consults ?? 0))}
              note="Primary care & Rolling Botika"
            />
            <StatCard
              icon={<AlertTriangle size={22} />}
              tone="amber"
              label="Elevated Blood Pressure"
              value={fmtNum(Number(serverData?.health?.vitalsSummary.high_bp ?? 0))}
              note="BP ≥ 140/90 mmHg"
            />
            <StatCard
              icon={<Activity size={22} />}
              tone="orange"
              label="Elevated Blood Glucose"
              value={fmtNum(Number(serverData?.health?.vitalsSummary.high_sugar ?? 0))}
              note="Blood glucose ≥ 126 mg/dL"
            />
          </div>

          <section className="table-card">
            <div className="card-head" style={{ padding: '16px 20px 0' }}>
              <h3>Taytay Barangay Beneficiary &amp; Morbidity Breakdown</h3>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Barangay</th>
                    <th>Registered (Verified)</th>
                    <th>Priority Sector</th>
                    <th>Consultations</th>
                    <th>Elevated BP / Sugar</th>
                    <th>Vaccinations</th>
                  </tr>
                </thead>
                <tbody>
                  {(serverData?.health?.byBarangay || []).map((b) => (
                    <tr key={b.barangay}>
                      <td>
                        <b>Brgy. {b.barangay}</b>
                      </td>
                      <td>
                        <b>{b.registered_residents}</b> ({b.verified_residents} verified)
                      </td>
                      <td>{b.priority_residents} Senior/PWD/Pregnant</td>
                      <td>{b.consultations_count}</td>
                      <td>
                        <div className="vitals vitals-compact">
                          <span className={`vital ${Number(b.elevated_bp_count) > 0 ? 'high' : ''}`}>
                            <small>BP</small>
                            <b>{b.elevated_bp_count}</b>
                          </span>
                          <span className={`vital ${Number(b.elevated_sugar_count) > 0 ? 'high' : ''}`}>
                            <small>Sugar</small>
                            <b>{b.elevated_sugar_count}</b>
                          </span>
                        </div>
                      </td>
                      <td>{b.vaccinations_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'inventory' && canInventory && (
        <div className="stack">
          <div className="stats stats-3">
            <StatCard
              icon={<Layers size={22} />}
              label="Class A / Vital (V) Items"
              value={
                (serverData?.inventory?.abcVenMatrix || []).filter((m) => m.abc_class === 'A' || m.ven_class === 'V').length
              }
              note="Priority life-sustaining formulary"
            />
            <StatCard
              icon={<AlertTriangle size={22} />}
              tone="orange"
              label="90-Day FEFO Watchlist"
              value={(serverData?.inventory?.expiryWatchlist || []).length}
              note="Batches expiring ≤90 days or quarantined"
            />
            <StatCard
              icon={<Pill size={22} />}
              label="Fast-Moving Medicines"
              value={
                (serverData?.inventory?.movementVelocity || []).filter((m) => m.velocityClass === 'FAST_MOVING').length
              }
              note="High 30-day consumption velocity"
            />
          </div>

          <section className="table-card">
            <div className="card-head" style={{ padding: '16px 20px 0' }}>
              <h3>90-Day FEFO Expiry &amp; Quarantine Watchlist</h3>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Batch #</th>
                    <th>Medicine</th>
                    <th>ABC / VEN</th>
                    <th>Location</th>
                    <th>Remaining</th>
                    <th>Expiry &amp; Window</th>
                  </tr>
                </thead>
                <tbody>
                  {(serverData?.inventory?.expiryWatchlist || []).map((w) => (
                    <tr key={w.batch_id}>
                      <td className="mono">
                        <b>{w.batch_number}</b>
                      </td>
                      <td>
                        <b>
                          {w.generic_name} {w.strength}
                        </b>
                      </td>
                      <td>
                        <span className="status-pill neutral">
                          {w.abc_class} / {w.ven_class}
                        </span>
                      </td>
                      <td>{w.unit_id}</td>
                      <td>
                        <b>{w.quantity_available}</b> {w.unit}
                      </td>
                      <td>
                        <span className={`status-pill ${w.days_until_expiry <= 30 ? 'crit' : 'warn'}`}>
                          {String(w.expiry_date).slice(0, 10)} (
                          {w.days_until_expiry <= 0 ? `EXPIRED ${Math.abs(w.days_until_expiry)}d ago` : `${w.days_until_expiry}d left`})
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(serverData?.inventory?.expiryWatchlist || []).length === 0 && (
                <Empty text="No batches expiring within the next 90 days." />
              )}
            </div>
          </section>

          <section className="table-card">
            <div className="card-head" style={{ padding: '16px 20px 0' }}>
              <h3>ABC-VEN Matrix &amp; 30-Day Consumption Velocity</h3>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Medicine</th>
                    <th>ABC-VEN Class</th>
                    <th>Available Stock</th>
                    <th>30-Day Dispensed</th>
                    <th>Movement Velocity</th>
                  </tr>
                </thead>
                <tbody>
                  {(serverData?.inventory?.movementVelocity || []).map((mv) => {
                    const mat = serverData?.inventory?.abcVenMatrix.find((x) => x.id === mv.id)
                    return (
                      <tr key={mv.id}>
                        <td>
                          <b>
                            {mv.generic_name} {mv.strength}
                          </b>
                        </td>
                        <td>
                          <span className="status-pill neutral">
                            ABC: {mv.abc_class} • VEN: {mv.ven_class}
                          </span>
                        </td>
                        <td>
                          <b>{fmtNum(Number(mat?.available_stock ?? 0))}</b> {mv.unit}
                        </td>
                        <td>
                          <b>{fmtNum(Number(mv.dispensed_30d))}</b> {mv.unit} ({mv.dispense_events} releases)
                        </td>
                        <td>
                          <span
                            className={`status-pill ${
                              mv.velocityClass === 'FAST_MOVING'
                                ? 'good'
                                : mv.velocityClass === 'MODERATE'
                                  ? 'warn'
                                  : 'neutral'
                            }`}
                          >
                            {mv.velocityClass}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
