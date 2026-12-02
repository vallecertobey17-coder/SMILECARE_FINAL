import { Activity, AlertTriangle, MapPin, Users } from 'lucide-react'
import { useStore } from '../lib/store'
import { PROJECT } from '../config'

export function MhoBriefingBanner({ role }: { role: string }) {
  const { data, online, pending, serverHealth } = useStore()

  const activeUnits = data.units.filter((u) => u.kind === 'Rolling Botika' && u.status !== 'CLOSED')
  const primaryLocation = activeUnits[0]
    ? `${activeUnits[0].barangay} (${activeUnits[0].location})`
    : 'Central MHO Dispensary • Dolores'

  const liveQueueCount = data.tickets.filter((t) => t.status === 'WAITING' || t.status === 'SERVING').length
  const lowStockCount = data.medicines.filter((m) => (m.totalAvailable ?? m.stock) <= m.reorderLevel).length
  const nearExpiryCount = data.medicines.filter((m) => (m.nearExpiryQty ?? 0) > 0 || (m.expiredQty ?? 0) > 0).length

  return (
    <section className="mho-briefing" aria-label="MHO Live Operational Briefing">
      <div>
        <span className="hero-badge" style={{ marginBottom: 8 }}>
          <Activity size={13} /> {PROJECT.operator} • {role}
        </span>
        <h2>Rolling Botika Command Briefing</h2>
        <p>
          Real-time field dispensary operations, FEFO batch alerts, and E-Pila queue status under Taytay&apos;s{' '}
          <em>&ldquo;Serbisyong May Ngiti!&rdquo;</em> program.
        </p>
      </div>

      <div className="mho-briefing-metrics">
        <div className="mho-brief-tile">
          <small>
            <MapPin size={12} style={{ verticalAlign: 'middle' }} /> Active Botika Stop
          </small>
          <b title={primaryLocation}>{primaryLocation}</b>
        </div>

        <div className="mho-brief-tile">
          <small>
            <Users size={12} style={{ verticalAlign: 'middle' }} /> Today&apos;s E-Pila Queue
          </small>
          <b>{liveQueueCount} Active Tickets</b>
        </div>

        <div className="mho-brief-tile">
          <small>
            <AlertTriangle size={12} style={{ verticalAlign: 'middle' }} /> FEFO / Stock Alerts
          </small>
          <b>
            {lowStockCount} Low • {nearExpiryCount} Expiry
          </b>
        </div>

        <div className="mho-brief-tile">
          <small>Sync &amp; DB Health</small>
          <b>
            {!online
              ? `Offline (${pending} queued)`
              : serverHealth?.dbConnected
                ? `Healthy • API ${serverHealth.apiVersion}`
                : 'Connected'}
          </b>
        </div>
      </div>
    </section>
  )
}
