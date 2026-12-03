import os from 'node:os'
import { createHash } from 'node:crypto'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { Request, Response, NextFunction } from 'express'
import type { RowDataPacket } from 'mysql2/promise'
import { execSql, getPoolStats, queryRows } from '../db.js'
import { cacheService } from '../services/cacheService.js'
import { CONFIG } from '../config.js'

const loopHistogram = monitorEventLoopDelay({ resolution: 10 })
loopHistogram.enable()

interface BucketAccumulator {
  bucketMinute: string
  routeTemplate: string
  httpMethod: string
  userRole: string
  requestCount: number
  status2xx: number
  status4xx: number
  status5xx: number
  latencySumMs: number
  latencies: number[]
}

const pendingBuckets = new Map<string, BucketAccumulator>()
const recentTimestampsMs: number[] = [] // rolling 60s window for instantaneous RPS

/* "People using SMILECare now": anyone who made a request in the last 5 minutes. Kept in memory only.
 * Signed-in users are keyed by user id; guests by a one-way hash of IP + browser (never stored).
 * Automatic health checks and metric scrapes are not people, so they are left out. */
const ONLINE_WINDOW_MS = 5 * 60_000
const onlineUsers = new Map<string, number>()
const onlineGuests = new Map<string, number>()
let peakOnline = { count: 0, at: '' }
const NOT_PEOPLE = /^\/api\/v1\/(health|metrics)\b/

function pruneOnline(nowMs: number) {
  for (const m of [onlineUsers, onlineGuests]) {
    for (const [k, t] of m) if (t < nowMs - ONLINE_WINDOW_MS) m.delete(k)
  }
}

let totalRequestsCounter = 0
let totalErrors5xxCounter = 0
let flushTimer: NodeJS.Timeout | null = null

function currentMinuteIso(): string {
  const now = new Date()
  now.setUTCSeconds(0, 0)
  return now.toISOString().slice(0, 19).replace('T', ' ')
}

function normalizeRoute(req: Request): string {
  if (req.route?.path) {
    const base = req.baseUrl || ''
    const p = typeof req.route.path === 'string' ? req.route.path : String(req.route.path)
    return (base + (p === '/' ? '' : p)) || '/'
  }
  const clean = req.path
    .replace(/\/SC-TAY-\d{4}-\d+/gi, '/:qrCodeId')
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:uuid')
    .replace(/\/\d+/g, '/:id')
  return clean || '/'
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Number(sorted[idx].toFixed(2))
}

export function telemetryMiddleware(req: Request, res: Response, next: NextFunction) {
  const startNs = process.hrtime.bigint()
  const nowMs = Date.now()
  recentTimestampsMs.push(nowMs)
  while (recentTimestampsMs.length > 0 && recentTimestampsMs[0] < nowMs - 60_000) {
    recentTimestampsMs.shift()
  }

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000
    const routeTemplate = normalizeRoute(req)
    if (!routeTemplate.startsWith('/api/')) return

    const bucketMinute = currentMinuteIso()
    const method = req.method.toUpperCase()
    const role = req.user?.role || 'ANONYMOUS'
    const key = `${bucketMinute}|${routeTemplate}|${method}|${role}`

    if (!NOT_PEOPLE.test(routeTemplate)) {
      const t = Date.now()
      if (req.user?.id) onlineUsers.set(String(req.user.id), t)
      else onlineGuests.set(createHash('sha256').update(`${req.ip}|${req.headers['user-agent'] ?? ''}`).digest('hex').slice(0, 16), t)
      pruneOnline(t)
      const now = onlineUsers.size + onlineGuests.size
      if (now > peakOnline.count) peakOnline = { count: now, at: new Date(t).toISOString() }
    }

    totalRequestsCounter++
    if (res.statusCode >= 500) totalErrors5xxCounter++

    let acc = pendingBuckets.get(key)
    if (!acc) {
      acc = {
        bucketMinute,
        routeTemplate,
        httpMethod: method,
        userRole: role,
        requestCount: 0,
        status2xx: 0,
        status4xx: 0,
        status5xx: 0,
        latencySumMs: 0,
        latencies: [],
      }
      pendingBuckets.set(key, acc)
    }

    acc.requestCount++
    if (res.statusCode >= 200 && res.statusCode < 400) acc.status2xx++
    else if (res.statusCode >= 400 && res.statusCode < 500) acc.status4xx++
    else if (res.statusCode >= 500) acc.status5xx++

    acc.latencySumMs += durationMs
    if (acc.latencies.length < 2000) acc.latencies.push(durationMs)
  })

  next()
}

export async function flushTelemetryBuckets(): Promise<void> {
  if (pendingBuckets.size === 0) return
  const entries = Array.from(pendingBuckets.values())
  pendingBuckets.clear()

  for (const e of entries) {
    const sorted = [...e.latencies].sort((a, b) => a - b)
    const p50 = percentile(sorted, 50)
    const p95 = percentile(sorted, 95)
    const p99 = percentile(sorted, 99)
    const maxLat = sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0

    try {
      await execSql(
        `INSERT INTO api_traffic_metrics
         (bucket_minute, route_template, http_method, user_role, request_count, status_2xx, status_4xx, status_5xx, latency_sum_ms, latency_p50_ms, latency_p95_ms, latency_p99_ms, max_latency_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           request_count = request_count + VALUES(request_count),
           status_2xx = status_2xx + VALUES(status_2xx),
           status_4xx = status_4xx + VALUES(status_4xx),
           status_5xx = status_5xx + VALUES(status_5xx),
           latency_sum_ms = latency_sum_ms + VALUES(latency_sum_ms),
           latency_p50_ms = ROUND((latency_p50_ms + VALUES(latency_p50_ms)) / 2, 2),
           latency_p95_ms = GREATEST(latency_p95_ms, VALUES(latency_p95_ms)),
           latency_p99_ms = GREATEST(latency_p99_ms, VALUES(latency_p99_ms)),
           max_latency_ms = GREATEST(max_latency_ms, VALUES(max_latency_ms))`,
        [
          e.bucketMinute,
          e.routeTemplate,
          e.httpMethod,
          e.userRole,
          e.requestCount,
          e.status2xx,
          e.status4xx,
          e.status5xx,
          Number(e.latencySumMs.toFixed(2)),
          p50,
          p95,
          p99,
          maxLat,
        ]
      )
    } catch {
      // Non-fatal telemetry flush
    }
  }

  // Prune buckets older than 14 days
  await execSql('DELETE FROM api_traffic_metrics WHERE bucket_minute < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 14 DAY)').catch(() => undefined)
}

export function startTelemetryScheduler() {
  if (flushTimer) return
  flushTimer = setInterval(() => {
    flushTelemetryBuckets().catch(() => undefined)
  }, 10_000)
  flushTimer.unref()
}

export function stopTelemetryScheduler() {
  if (flushTimer) {
    clearInterval(flushTimer)
    flushTimer = null
  }
}

export async function getSystemRuntimeHealth() {
  const nowMs = Date.now()
  const last10s = recentTimestampsMs.filter((t) => t >= nowMs - 10_000).length
  pruneOnline(nowMs)
  const last60s = recentTimestampsMs.filter((t) => t >= nowMs - 60_000).length
  const mem = process.memoryUsage()
  const poolStats = getPoolStats()
  const [sessionRows] = await Promise.all([
    queryRows<(RowDataPacket & { cnt: number })[]>(
      'SELECT COUNT(*) AS cnt FROM refresh_tokens WHERE revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()'
    ).catch(() => [{ cnt: 0 } as RowDataPacket & { cnt: number }]),
  ])

  return {
    liveRps10s: Number((last10s / 10).toFixed(2)),
    avgRps60s: Number((last60s / 60).toFixed(2)),
    eventLoopLagMeanMs: Number((loopHistogram.mean / 1e6).toFixed(2)),
    eventLoopLagP99Ms: Number((loopHistogram.percentile(99) / 1e6).toFixed(2)),
    heapUsedMb: Number((mem.heapUsed / 1048576).toFixed(2)),
    heapTotalMb: Number((mem.heapTotal / 1048576).toFixed(2)),
    rssMb: Number((mem.rss / 1048576).toFixed(2)),
    cpuLoad1m: Number(os.loadavg()[0].toFixed(2)),
    cpuCount: os.cpus().length,
    uptimeSeconds: Math.floor(process.uptime()),
    activeSessions: Number(sessionRows[0]?.cnt ?? 0),
    peopleOnline: { signedIn: onlineUsers.size, guests: onlineGuests.size, windowMinutes: ONLINE_WINDOW_MS / 60_000, peak: peakOnline.count, peakAt: peakOnline.at },
    // Result of the last load test against this server (see loadtests/). 0 = not measured yet.
    testedCapacity: { users: CONFIG.capacity.testedUsers, testedOn: CONFIG.capacity.testedOn },
    mysqlPool: poolStats,
    cache: {
      backend: cacheService.backend,
      hits: cacheService.hits,
      misses: cacheService.misses,
    },
  }
}

export async function renderPrometheusMetrics(): Promise<string> {
  await flushTelemetryBuckets()
  const health = await getSystemRuntimeHealth()
  const lines = [
    '# HELP smilecare_http_requests_total Total API requests processed since process start',
    '# TYPE smilecare_http_requests_total counter',
    `smilecare_http_requests_total ${totalRequestsCounter}`,
    '# HELP smilecare_http_5xx_errors_total Total HTTP 5xx server errors since process start',
    '# TYPE smilecare_http_5xx_errors_total counter',
    `smilecare_http_5xx_errors_total ${totalErrors5xxCounter}`,
    '# HELP smilecare_live_rps Current 10-second rolling requests per second',
    '# TYPE smilecare_live_rps gauge',
    `smilecare_live_rps ${health.liveRps10s}`,
    '# HELP smilecare_nodejs_eventloop_lag_ms Node.js event loop mean and p99 lag in milliseconds',
    '# TYPE smilecare_nodejs_eventloop_lag_ms gauge',
    `smilecare_nodejs_eventloop_lag_ms{quantile="mean"} ${health.eventLoopLagMeanMs}`,
    `smilecare_nodejs_eventloop_lag_ms{quantile="0.99"} ${health.eventLoopLagP99Ms}`,
    '# HELP smilecare_nodejs_memory_mb Node.js process memory usage in MB',
    '# TYPE smilecare_nodejs_memory_mb gauge',
    `smilecare_nodejs_memory_mb{type="heap_used"} ${health.heapUsedMb}`,
    `smilecare_nodejs_memory_mb{type="rss"} ${health.rssMb}`,
    '# HELP smilecare_mysql_pool_connections MySQL connection pool state',
    '# TYPE smilecare_mysql_pool_connections gauge',
    `smilecare_mysql_pool_connections{state="active"} ${health.mysqlPool.activeConnections}`,
    `smilecare_mysql_pool_connections{state="idle"} ${health.mysqlPool.idleConnections}`,
    `smilecare_mysql_pool_connections{state="queued"} ${health.mysqlPool.queuedRequests}`,
    '# HELP smilecare_active_sessions Active unrevoked refresh token sessions',
    '# TYPE smilecare_active_sessions gauge',
    `smilecare_active_sessions ${health.activeSessions}`,
  ]
  return lines.join('\n') + '\n'
}
