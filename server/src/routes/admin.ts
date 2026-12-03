import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows } from '../db.js'
import { requireAuth, requireRole, writeSecurityAudit } from '../middleware/auth.js'
import { flushTelemetryBuckets, getSystemRuntimeHealth } from '../middleware/telemetry.js'

export const adminRouter = Router()

adminRouter.use(requireAuth)
adminRouter.use(requireRole('ADMIN'))

/* ============================================================================
 * REAL BACKEND TRAFFIC & SYSTEM PERFORMANCE ANALYTICS
 * GET /api/v1/admin/analytics/traffic?range=1h|24h|7d
 * ============================================================================ */
adminRouter.get('/analytics/traffic', async (req, res) => {
  await flushTelemetryBuckets()

  const range = String(req.query.range || '1h')
  const intervalSql = range === '7d' ? 'INTERVAL 7 DAY' : range === '24h' ? 'INTERVAL 24 HOUR' : 'INTERVAL 1 HOUR'

  const [timeSeries, topEndpoints, byRole, totals, runtimeHealth] = await Promise.all([
    queryRows<RowDataPacket[]>(
      `SELECT bucket_minute,
              SUM(request_count) AS requests,
              -- activity from people, leaving out automatic health checks and metric scrapes
              SUM(CASE WHEN route_template LIKE '/api/v1/health%' OR route_template LIKE '/api/v1/metrics%' THEN 0 ELSE request_count END) AS people_requests,
              ROUND(SUM(request_count) / 60, 3) AS avg_rps,
              SUM(status_2xx) AS status_2xx,
              SUM(status_4xx) AS status_4xx,
              SUM(status_5xx) AS status_5xx,
              ROUND(AVG(latency_p50_ms), 2) AS p50_ms,
              ROUND(MAX(latency_p95_ms), 2) AS p95_ms,
              ROUND(MAX(latency_p99_ms), 2) AS p99_ms
       FROM api_traffic_metrics
       WHERE bucket_minute >= DATE_SUB(UTC_TIMESTAMP(), ${intervalSql})
       GROUP BY bucket_minute
       ORDER BY bucket_minute ASC`
    ),
    queryRows<RowDataPacket[]>(
      `SELECT http_method, route_template,
              SUM(request_count) AS total_requests,
              SUM(status_4xx + status_5xx) AS error_requests,
              ROUND(AVG(latency_p50_ms), 2) AS p50_ms,
              ROUND(MAX(latency_p95_ms), 2) AS p95_ms,
              ROUND(MAX(latency_p99_ms), 2) AS p99_ms
       FROM api_traffic_metrics
       WHERE bucket_minute >= DATE_SUB(UTC_TIMESTAMP(), ${intervalSql})
       GROUP BY http_method, route_template
       ORDER BY total_requests DESC
       LIMIT 15`
    ),
    queryRows<RowDataPacket[]>(
      `SELECT user_role,
              SUM(request_count) AS total_requests
       FROM api_traffic_metrics
       WHERE bucket_minute >= DATE_SUB(UTC_TIMESTAMP(), ${intervalSql})
       GROUP BY user_role
       ORDER BY total_requests DESC`
    ),
    queryRows<RowDataPacket[]>(
      `SELECT COALESCE(SUM(request_count), 0) AS total_requests,
              COALESCE(SUM(status_2xx), 0) AS status_2xx,
              COALESCE(SUM(status_4xx), 0) AS status_4xx,
              COALESCE(SUM(status_5xx), 0) AS status_5xx,
              ROUND(COALESCE(AVG(latency_p50_ms), 0), 2) AS p50_ms,
              ROUND(COALESCE(MAX(latency_p95_ms), 0), 2) AS p95_ms,
              ROUND(COALESCE(MAX(latency_p99_ms), 0), 2) AS p99_ms
       FROM api_traffic_metrics
       WHERE bucket_minute >= DATE_SUB(UTC_TIMESTAMP(), ${intervalSql})`
    ),
    getSystemRuntimeHealth(),
  ])

  res.json({
    range,
    summary: totals[0] || {
      total_requests: 0,
      status_2xx: 0,
      status_4xx: 0,
      status_5xx: 0,
      p50_ms: 0,
      p95_ms: 0,
      p99_ms: 0,
    },
    runtimeHealth,
    timeSeries,
    topEndpoints,
    byRole,
  })
})

/* ============================================================================
 * MHO STAFF & ROLES MANAGEMENT (ADMIN ONLY)
 * ============================================================================ */
adminRouter.get('/staff', async (_req, res) => {
  const rows = await queryRows<RowDataPacket[]>(
    `SELECT id, username, email, full_name, role, title, barangay, is_active, last_login_at, row_version, created_at
     FROM users
     WHERE role != 'RESIDENT'
     ORDER BY role ASC, full_name ASC`
  )
  res.json({ items: rows })
})

adminRouter.post('/staff', async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(160),
    email: z.string().email().max(190),
    username: z.string().min(3).max(64).optional(),
    password: z.string().min(8).max(128),
    role: z.enum(['ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF']),
    title: z.string().max(120).optional(),
    barangay: z.string().max(80).optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid staff details.' })
    return
  }

  const d = parsed.data
  const emailNorm = d.email.trim().toLowerCase()
  const dup = await queryRows<RowDataPacket[]>('SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1', [emailNorm])
  if (dup.length > 0) {
    res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' })
    return
  }

  const hash = await bcrypt.hash(d.password, 12)
  const ins = await execSql(
    `INSERT INTO users (username, email, password_hash, full_name, role, title, barangay, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    [d.username?.trim().toLowerCase() || null, emailNorm, hash, d.fullName.trim(), d.role, d.title || null, d.barangay || null]
  )

  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: 'STAFF_CREATED',
    resourceType: 'user',
    resourceId: String(ins.insertId),
    ipAddress: req.ip,
    details: `Created MHO staff ${d.fullName} (${d.role})`,
  })

  res.status(201).json({ id: ins.insertId })
})

adminRouter.patch('/staff/:id', async (req, res) => {
  const staffId = Number(req.params.id)
  const schema = z.object({
    fullName: z.string().min(2).max(160).optional(),
    role: z.enum(['ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF']).optional(),
    title: z.string().max(120).nullable().optional(),
    isActive: z.boolean().optional(),
    newPassword: z.string().min(8).max(128).optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid staff update.' })
    return
  }
  const d = parsed.data

  // Prevent deactivating or demoting the last active ADMIN
  if (d.isActive === false || (d.role && d.role !== 'ADMIN')) {
    const targetRows = await queryRows<RowDataPacket[]>('SELECT role, is_active FROM users WHERE id = ?', [staffId])
    if (targetRows[0]?.role === 'ADMIN' && targetRows[0]?.is_active) {
      const adminCount = await queryRows<(RowDataPacket & { cnt: number })[]>(
        "SELECT COUNT(*) AS cnt FROM users WHERE role = 'ADMIN' AND is_active = 1"
      )
      if (Number(adminCount[0]?.cnt ?? 0) <= 1) {
        res.status(400).json({
          error: 'LAST_ADMIN_PROTECTED',
          message: 'Cannot deactivate or demote the last active Administrator.',
        })
        return
      }
    }
  }

  let nextHash: string | null = null
  if (d.newPassword) {
    nextHash = await bcrypt.hash(d.newPassword, 12)
  }

  await execSql(
    `UPDATE users
     SET full_name = COALESCE(?, full_name),
         role = COALESCE(?, role),
         title = COALESCE(?, title),
         is_active = COALESCE(?, is_active),
         password_hash = COALESCE(?, password_hash),
         row_version = row_version + 1
     WHERE id = ? AND role != 'RESIDENT'`,
    [
      d.fullName ?? null,
      d.role ?? null,
      d.title ?? null,
      d.isActive === undefined ? null : d.isActive ? 1 : 0,
      nextHash,
      staffId,
    ]
  )

  if (d.isActive === false) {
    // Deactivation takes effect on every device right away, not after the 15-minute token expiry
    await execSql('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ?', [staffId])
    await execSql('UPDATE users SET sessions_revoked_at = UTC_TIMESTAMP() WHERE id = ?', [staffId])
  }

  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: 'STAFF_UPDATED',
    resourceType: 'user',
    resourceId: String(staffId),
    ipAddress: req.ip,
    details: `Updated MHO staff #${staffId} (${JSON.stringify({ role: d.role, isActive: d.isActive })})`,
  })

  res.json({ ok: true })
})

/* ============================================================================
 * SECURITY AUDIT LOGS, SUPPORT TICKETS & SYSTEM BACKUP
 * ============================================================================ */
adminRouter.get('/audit-logs', async (req, res) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)))
  const eventType = String(req.query.eventType || '').trim()
  const clauses = ['1=1']
  const params: unknown[] = []
  if (eventType) {
    clauses.push('event_type = ?')
    params.push(eventType)
  }
  const items = await queryRows<RowDataPacket[]>(
    `SELECT * FROM security_audit_logs WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT ?`,
    [...params, limit]
  )
  res.json({ items })
})

adminRouter.get('/support', async (_req, res) => {
  const items = await queryRows<RowDataPacket[]>('SELECT * FROM support_tickets ORDER BY id DESC LIMIT 100')
  res.json({ items })
})

adminRouter.patch('/support/:id/resolve', async (req, res) => {
  const id = Number(req.params.id)
  const note = String(req.body?.resolutionNote || 'Resolved by Municipal Health Office IT').slice(0, 500)
  await execSql(
    "UPDATE support_tickets SET status = 'RESOLVED', resolution_note = ?, resolved_by = ?, resolved_at = UTC_TIMESTAMP() WHERE id = ?",
    [note, req.user!.fullName, id]
  )
  res.json({ ok: true })
})

adminRouter.get('/backup', async (req, res) => {
  const [residents, medicines, batches, ledger, dispensings, schedules, announcements] = await Promise.all([
    queryRows<RowDataPacket[]>('SELECT id, qr_code_id, full_name, email, barangay, birthdate, verification_status, registered_date FROM residents'),
    queryRows<RowDataPacket[]>('SELECT * FROM medicines'),
    queryRows<RowDataPacket[]>('SELECT * FROM medicine_batches'),
    queryRows<RowDataPacket[]>('SELECT * FROM inventory_ledger ORDER BY created_at DESC LIMIT 1000'),
    queryRows<RowDataPacket[]>('SELECT * FROM dispensing_transactions ORDER BY created_at DESC LIMIT 1000'),
    queryRows<RowDataPacket[]>('SELECT * FROM schedules'),
    queryRows<RowDataPacket[]>('SELECT * FROM announcements'),
  ])

  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: 'BACKUP_EXPORT',
    resourceType: 'system_backup',
    ipAddress: req.ip,
    details: 'Exported encrypted/authorized system snapshot JSON',
  })

  res.json({
    exportedAt: new Date().toISOString(),
    exportedBy: req.user!.fullName,
    counts: {
      residents: residents.length,
      medicines: medicines.length,
      batches: batches.length,
      ledgerEntries: ledger.length,
      dispensings: dispensings.length,
    },
    snapshot: { residents, medicines, batches, ledger, dispensings, schedules, announcements },
  })
})
