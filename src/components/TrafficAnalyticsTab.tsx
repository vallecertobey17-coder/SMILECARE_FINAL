import { useCallback, useEffect, useState } from 'react'
import { Activity, ChevronDown, ChevronUp, Cpu, Database, Gauge, RefreshCw, Server, ShieldCheck, Users, Zap } from 'lucide-react'
import { apiRequest } from '../lib/api'
import { StatCard } from './ui'

interface TrafficAnalyticsResponse {
  range: string
  summary: {
    total_requests: number
    status_2xx: number
    status_4xx: number
    status_5xx: number
    p50_ms: number
    p95_ms: number
    p99_ms: number
  }
  runtimeHealth: {
    liveRps10s: number
    avgRps60s: number
    eventLoopLagMeanMs: number
    eventLoopLagP99Ms: number
    heapUsedMb: number
    heapTotalMb: number
    rssMb: number
    cpuLoad1m: number
    cpuCount: number
    uptimeSeconds: number
    activeSessions: number
    peopleOnline?: { signedIn: number; guests: number; windowMinutes: number; peak: number; peakAt: string }
    testedCapacity?: { users: number; testedOn: string }
    mysqlPool: {
      totalConnections: number
      activeConnections: number
      idleConnections: number
      queuedRequests: number
      connectionLimit: number
    }
    cache: {
      backend: string
      hits: number
      misses: number
    }
  }
  timeSeries: Array<{
    bucket_minute: string
    requests: number
    avg_rps: number
    status_2xx: number
    status_4xx: number
    status_5xx: number
    p50_ms: number
    p95_ms: number
    p99_ms: number
  }>
  topEndpoints: Array<{
    http_method: string
    route_template: string
    total_requests: number
    error_requests: number
    p50_ms: number
    p95_ms: number
    p99_ms: number
  }>
  byRole: Array<{
    user_role: string
    total_requests: number
  }>
}


type Level = 'good' | 'warn' | 'crit'
const RANGE_WORDS = { '1h': 'the last hour', '24h': 'the last 24 hours', '7d': 'the last 7 days' } as const

/** 107 → "0.1 seconds", 2409 → "2.4 seconds" */
function secs(ms: number): string {
  const v = Number(ms) / 1000
  if (v < 0.1) return 'under 0.1 seconds'
  return `${v.toFixed(1)} seconds`
}
function howLong(sec: number): string {
  const [v, unit] = sec < 3600 ? [Math.max(1, Math.round(sec / 60)), 'minute'] : sec < 86400 ? [Math.round(sec / 3600), 'hour'] : [Math.round(sec / 86400), 'day']
  return `${v} ${unit}${v === 1 ? '' : 's'}`
}

function HealthCard({ icon, title, level, verdict, line, sub, children }: {
  icon: React.ReactNode; title: string; level: Level; verdict: string; line: string; sub?: string; children?: React.ReactNode
}) {
  return (
    <section className={`card stack health-card health-${level}`}>
      <div className="health-head">
        <span className="health-ic">{icon}</span>
        <span className="muted">{title}</span>
      </div>
      <div className="health-verdict">{verdict}</div>
      <p className="health-line">{line}</p>
      {sub && <p className="muted small">{sub}</p>}
      {children}
    </section>
  )
}

export function TrafficAnalyticsTab() {
  const [range, setRange] = useState<'1h' | '24h' | '7d'>('1h')
  const [data, setData] = useState<TrafficAnalyticsResponse | null>(null)
  const [promText, setPromText] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [showTech, setShowTech] = useState(false)

  const fetchMetrics = useCallback(async () => {
    try {
      const res = await apiRequest<TrafficAnalyticsResponse>(`/admin/analytics/traffic?range=${range}`)
      setData(res)
    } catch {
      // Ignore transient error
    } finally {
      setLoading(false)
    }
  }, [range])

  useEffect(() => {
    fetchMetrics()
    const timer = setInterval(fetchMetrics, 8000)
    return () => clearInterval(timer)
  }, [fetchMetrics])

  async function togglePrometheus() {
    if (promText !== null) {
      setPromText(null)
      return
    }
    try {
      const resp = await fetch('/api/v1/metrics', { credentials: 'include' })
      if (resp.ok) setPromText(await resp.text())
    } catch {
      setPromText('# Unable to load /api/v1/metrics')
    }
  }

  if (loading && !data) {
    return <div className="card">Loading live backend traffic telemetry…</div>
  }
  if (!data) {
    return <div className="card">Backend traffic metrics are available only to signed-in Administrators.</div>
  }

  const { summary, runtimeHealth: rh, timeSeries, topEndpoints, byRole } = data
  const totalReq = Math.max(1, Number(summary.total_requests || 0))
  const errRate = (((Number(summary.status_4xx || 0) + Number(summary.status_5xx || 0)) / totalReq) * 100).toFixed(1)

  // SVG sparkline for minute buckets
  const maxBucketReq = Math.max(5, ...timeSeries.map((b) => Number(b.requests)))
  const svgPoints =
    timeSeries.length > 1
      ? timeSeries
          .map((b, idx) => {
            const x = (idx / (timeSeries.length - 1)) * 560 + 20
            const y = 130 - (Number(b.requests) / maxBucketReq) * 105
            return `${x.toFixed(1)},${y.toFixed(1)}`
          })
          .join(' ')
      : '20,115 580,115'

  // ---- Plain-language summary for the MHO admin ----
  const n = Number(summary.total_requests || 0)
  const p50 = Number(summary.p50_ms || 0)
  const p95 = Number(summary.p95_ms || 0)
  const speed: { level: Level; verdict: string } =
    n === 0 ? { level: 'good', verdict: 'No activity yet' }
    : p50 <= 300 ? { level: 'good', verdict: 'Fast' }
    : p50 <= 1000 ? { level: 'warn', verdict: 'A bit slow' }
    : { level: 'crit', verdict: 'Slow' }
  const e5 = Number(summary.status_5xx || 0)
  const e5rate = n ? e5 / n : 0
  const stable: { level: Level; verdict: string; line: string } =
    e5 === 0 ? { level: 'good', verdict: 'Stable', line: `No server errors in ${RANGE_WORDS[range]}.` }
    : e5rate < 0.01 ? { level: 'warn', verdict: 'Mostly stable', line: `${e5} small server ${e5 === 1 ? 'error' : 'errors'} in ${RANGE_WORDS[range]} (fewer than 1 in 100 requests).` }
    : { level: 'crit', verdict: 'Having problems', line: `${e5} server errors in ${RANGE_WORDS[range]}. Please contact IT.` }
  const people = rh.peopleOnline
  const nowCount = people ? people.signedIn + people.guests : 0
  const cap = rh.testedCapacity?.users ?? 0
  const usedPct = cap ? Math.min(100, Math.round((nowCount / cap) * 100)) : 0
  const crowd: Level = !cap ? 'good' : usedPct < 60 ? 'good' : usedPct < 90 ? 'warn' : 'crit'

  return (
    <div className="stack">
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3>System Health</h3>
          <p className="muted small">How SMILECare is running right now. Updates by itself every few seconds.</p>
        </div>
        <div className="btn-row">
          {(['1h', '24h', '7d'] as const).map((r) => (
            <button key={r} type="button" className={`chip ${range === r ? 'on' : ''}`} onClick={() => setRange(r)}>
              {r === '1h' ? 'Last hour' : r === '24h' ? 'Last 24 hours' : 'Last 7 days'}
            </button>
          ))}
          <button type="button" className="btn btn-outline sm" onClick={fetchMetrics}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      <div className="health-cards">
        <HealthCard
          icon={<Zap size={22} />}
          title="How fast it responds"
          level={speed.level}
          verdict={speed.verdict}
          line={n ? `Most pages load in ${secs(p50)}.` : 'Nobody has used the app in this period yet.'}
          sub={n ? `Even the slowest few load within ${secs(p95)}.` : undefined}
        />
        <HealthCard
          icon={<ShieldCheck size={22} />}
          title="How stable the server is"
          level={stable.level}
          verdict={stable.verdict}
          line={stable.line}
          sub={`Running without a restart for ${howLong(rh.uptimeSeconds)}.`}
        />
        <HealthCard
          icon={<Users size={22} />}
          title="People using it at the same time"
          level={crowd}
          verdict={`${nowCount} ${nowCount === 1 ? 'person' : 'people'} now`}
          line={cap ? `Can handle about ${cap} people at the same time.` : 'Maximum not measured yet. Ask IT to run the load test.'}
          sub={people ? `Active in the last ${people.windowMinutes} minutes: ${people.signedIn} signed in, ${people.guests} visiting. Busiest so far: ${people.peak}.` : undefined}
        >
          {cap > 0 && (
            <div className="health-bar" role="img" aria-label={`${usedPct}% of tested capacity in use`}>
              <span style={{ width: `${Math.max(2, usedPct)}%` }} />
            </div>
          )}
          {cap > 0 && <p className="muted small">{usedPct}% of the tested limit is in use{rh.testedCapacity?.testedOn ? ` (tested ${rh.testedCapacity.testedOn})` : ''}.</p>}
        </HealthCard>
      </div>

      <button type="button" className="btn btn-ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowTech((v) => !v)} aria-expanded={showTech}>
        {showTech ? <ChevronUp size={16} /> : <ChevronDown size={16} />} {showTech ? 'Hide technical details' : 'Show technical details (for IT)'}
      </button>

      {showTech && (<>
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <p className="muted small">
          Technical details: 1-minute buckets from <span className="mono">api_traffic_metrics</span> and Node.js perf_hooks.
        </p>
        <button type="button" className="btn btn-ghost sm" onClick={togglePrometheus}>
          {promText !== null ? 'Hide Prometheus' : 'Prometheus /metrics'}
        </button>
      </div>

      {promText !== null && (
        <section className="card">
          <h4>Prometheus Exposition Endpoint (<span className="mono">GET /api/v1/metrics</span>)</h4>
          <pre className="diff-box" style={{ marginTop: 8 }}>{promText}</pre>
        </section>
      )}

      <div className="stats">
        <StatCard
          icon={<Activity size={22} />}
          label="Live RPS (10s / 60s)"
          value={`${rh.liveRps10s} req/s`}
          note={`${summary.total_requests} total in ${range} (avg ${rh.avgRps60s}/s)`}
        />
        <StatCard
          icon={<Gauge size={22} />}
          label="Latency p50 / p95 / p99"
          value={`${summary.p95_ms} ms`}
          note={`p50: ${summary.p50_ms}ms • p99: ${summary.p99_ms}ms`}
        />
        <StatCard
          icon={<Server size={22} />}
          tone={Number(summary.status_5xx) > 0 ? 'orange' : undefined}
          label="HTTP Status Health"
          value={`${summary.status_2xx} OK`}
          note={`4xx: ${summary.status_4xx} • 5xx: ${summary.status_5xx} (${errRate}%)`}
        />
        <StatCard
          icon={<Database size={22} />}
          label="MySQL Pool & Cache"
          value={`${rh.mysqlPool.activeConnections}/${rh.mysqlPool.connectionLimit}`}
          note={`Idle: ${rh.mysqlPool.idleConnections} • Cache (${rh.cache.backend}): ${rh.cache.hits} hits`}
        />
      </div>

      <div className="grid-2">
        <section className="card stack">
          <h4>Request Throughput Time-Series ({range})</h4>
          <svg viewBox="0 0 600 150" style={{ width: '100%', height: 150, background: '#F8FAFC', borderRadius: 12, border: '1px solid var(--border-slate)' }}>
            <polyline fill="none" stroke="#006398" strokeWidth="3" points={svgPoints} />
            {timeSeries.map((b, idx) => {
              const x = timeSeries.length > 1 ? (idx / (timeSeries.length - 1)) * 560 + 20 : 300
              const y = 130 - (Number(b.requests) / maxBucketReq) * 105
              return <circle key={b.bucket_minute} cx={x} cy={y} r="4" fill="#0D9488" />
            })}
          </svg>
          <div className="muted small" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{timeSeries[0]?.bucket_minute || 'Start'}</span>
            <span>Peak bucket: {maxBucketReq} req/min</span>
            <span>{timeSeries[timeSeries.length - 1]?.bucket_minute || 'Now'}</span>
          </div>
        </section>

        <section className="card stack">
          <h4>
            <Cpu size={18} style={{ verticalAlign: 'middle' }} /> Node.js Runtime &amp; Session Telemetry
          </h4>
          <div className="info-row">
            <span className="muted">Event Loop Lag (mean / p99)</span>
            <b>
              {rh.eventLoopLagMeanMs} ms / {rh.eventLoopLagP99Ms} ms
            </b>
          </div>
          <div className="info-row">
            <span className="muted">Heap Memory / RSS</span>
            <b>
              {rh.heapUsedMb} MB / {rh.rssMb} MB RSS
            </b>
          </div>
          <div className="info-row">
            <span className="muted">CPU Load (1m / {rh.cpuCount} cores)</span>
            <b>{rh.cpuLoad1m}</b>
          </div>
          <div className="info-row">
            <span className="muted">Active Authenticated Sessions</span>
            <b>{rh.activeSessions}</b>
          </div>
          <div className="info-row">
            <span className="muted">Traffic by Role</span>
            <span>
              {byRole.map((r) => (
                <span key={r.user_role} className="status-pill neutral" style={{ marginLeft: 4 }}>
                  {r.user_role}: {r.total_requests}
                </span>
              ))}
            </span>
          </div>
        </section>
      </div>

      <section className="table-card">
        <div className="card-head" style={{ padding: '16px 20px 0' }}>
          <h4>Top Instrumented API Endpoints</h4>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Method &amp; Route Template</th>
                <th>Requests</th>
                <th>4xx/5xx</th>
                <th>p50 Latency</th>
                <th>p95 Latency</th>
                <th>p99 Latency</th>
              </tr>
            </thead>
            <tbody>
              {topEndpoints.map((ep) => (
                <tr key={`${ep.http_method}-${ep.route_template}`}>
                  <td>
                    <span className="mono">
                      <b>{ep.http_method}</b> {ep.route_template}
                    </span>
                  </td>
                  <td>
                    <b>{ep.total_requests}</b>
                  </td>
                  <td>{ep.error_requests}</td>
                  <td>{ep.p50_ms} ms</td>
                  <td>{ep.p95_ms} ms</td>
                  <td>{ep.p99_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </>)}
    </div>
  )
}
