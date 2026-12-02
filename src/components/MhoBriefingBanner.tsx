import { Activity, AlertTriangle, MapPin, Users } from 'lucide-react'
import { useStore } from '../lib/store'

export function MhoBriefingBanner({ role }: { role: string }) {
  const { data, online, pending, serverHealth } = useStore()

  const activeUnits = data.units.filter((u) => u.kind === 'Rolling Botika' && u.status !== 'CLOSED')
  const primaryLocation = activeUnits[0] ? `Brgy. ${activeUnits[0].barangay}` : 'Central MHO • Dolores'

  const liveQueueCount = data.tickets.filter((t) => t.status === 'WAITING' || t.status === 'SERVING').length
  const lowStockCount = data.medicines.filter((m) => (m.totalAvailable ?? m.stock) <= m.reorderLevel).length
  const nearExpiryCount = data.medicines.filter((m) => (m.nearExpiryQty ?? 0) > 0 || (m.expiredQty ?? 0) > 0).length

  return (
    <section className="mho-briefing" aria-label="Live Briefing">
      <div>
        <span className="hero-badge" style={{ marginBottom: 6 }}>
          <Activity size={13} /> {role}
        </span>
        <h2>Live Command Summary</h2>
        <p>Rolling Botika stops, queue load, and stock health.</p>
      </div>

      <div className="mho-briefing-metrics">
        <div className="mho-brief-tile">
          <small>
            <MapPin size={12} style={{ verticalAlign: 'middle' }} /> Active Stop
          </small>
          <b title={primaryLocation}>{primaryLocation}</b>
        </div>

        <div className="mho-brief-tile">
          <small>
            <Users size={12} style={{ verticalAlign: 'middle' }} /> E-Pila Queue
          </small>
          <b>{liveQueueCount} Active</b>
        </div>

        <div className="mho-brief-tile">
          <small>
            <AlertTriangle size={12} style={{ verticalAlign: 'middle' }} /> Stock Alerts
          </small>
          <b>
            {lowStockCount} Low • {nearExpiryCount} Exp
          </b>
        </div>

        <div className="mho-brief-tile">
          <small>System</small>
          <b>{!online ? `Offline (${pending})` : serverHealth?.dbConnected ? 'Online • Synced' : 'Connected'}</b>
        </div>
      </div>
    </section>
  )
}
