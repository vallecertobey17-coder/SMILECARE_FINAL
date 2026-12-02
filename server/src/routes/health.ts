import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { CONFIG } from '../config.js'
import { execSql, queryRows } from '../db.js'
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.js'
import { renderPrometheusMetrics } from '../middleware/telemetry.js'

export const healthRouter = Router()

healthRouter.get('/health', async (_req, res) => {
  let dbConnected = false
  let schemaVersion = CONFIG.dbSchemaVersion
  try {
    await queryRows<RowDataPacket[]>('SELECT 1 AS ok')
    dbConnected = true
    const migs = await queryRows<(RowDataPacket & { version: string })[]>(
      'SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1'
    )
    if (migs[0]?.version) schemaVersion = migs[0].version
  } catch {
    dbConnected = false
  }

  res.status(dbConnected ? 200 : 503).json({
    status: dbConnected ? 'ok' : 'degraded',
    system: 'SMILECare — Taytay Municipal Health Office Rolling Botika System',
    APP_VERSION: CONFIG.appVersion,
    API_VERSION: CONFIG.apiVersion,
    DB_SCHEMA_VERSION: schemaVersion,
    SW_CACHE_VERSION: CONFIG.swCacheVersion,
    dbConnected,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  })
})

// Prometheus-compatible scrape endpoint (Admin-only)
healthRouter.get('/metrics', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  const body = await renderPrometheusMetrics()
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  res.send(body)
})

// Resident / Public IT Support Request Submission
healthRouter.post('/support', optionalAuth, async (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(160),
    email: z.string().email().max(190),
    category: z.string().max(80).optional(),
    message: z.string().min(5).max(2000),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid support request.' })
    return
  }
  const d = parsed.data
  const ins = await execSql(
    'INSERT INTO support_tickets (resident_id, name, email, category, message) VALUES (?, ?, ?, ?, ?)',
    [req.user?.residentId || null, d.name.trim(), d.email.trim().toLowerCase(), d.category || 'General Support', d.message.trim()]
  )
  res.status(201).json({ id: ins.insertId, status: 'OPEN' })
})
