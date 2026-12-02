import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { queryRows } from '../db.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { DomainError } from '../services/inventoryService.js'
import { syncService } from '../services/syncService.js'

export const syncRouter = Router()

syncRouter.use(requireAuth)

const SyncMutationSchema = z.object({
  idempotency_key: z.string().min(8).max(64),
  entity_type: z.enum(['DISPENSING', 'STOCK_IN', 'RESIDENT', 'CONSULTATION', 'VACCINATION', 'QUEUE', 'MEDICINE']),
  entity_id: z.string().min(1).max(64),
  base_version: z.number().int().min(0).optional(),
  operation_type: z.enum(['DELTA_DISPENSE', 'DELTA_STOCK_IN', 'CREATE', 'UPDATE']),
  payload: z.record(z.unknown()),
  payload_sha256: z.string().length(64),
  client_timestamp: z.string(),
  device_id: z.string().min(2).max(64),
  user_id: z.number().int().optional(),
})

syncRouter.post('/batch', async (req, res) => {
  const schema = z.object({
    mutations: z.array(SyncMutationSchema).min(1).max(100),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid sync batch format.' })
    return
  }

  try {
    const results = await syncService.processBatch(parsed.data.mutations, req.user!, req.ip)
    const hasConflict = results.some((r) => r.status === 'CONFLICT')
    res.status(hasConflict ? 207 : 200).json({
      processedAt: new Date().toISOString(),
      results,
    })
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message })
      return
    }
    throw err
  }
})

// Admin Sync Conflicts Queue
syncRouter.get('/conflicts', requireRole('ADMIN'), async (req, res) => {
  const status = String(req.query.status || '').trim()
  const clauses = ['1=1']
  const params: unknown[] = []
  if (status) {
    clauses.push('status = ?')
    params.push(status)
  }

  const rows = await queryRows<RowDataPacket[]>(
    `SELECT * FROM sync_conflicts
     WHERE ${clauses.join(' AND ')}
     ORDER BY CASE status WHEN 'OPEN' THEN 0 ELSE 1 END, created_at DESC
     LIMIT 100`,
    params
  )

  res.json({
    items: rows.map((r) => ({
      ...r,
      serverSnapshot: typeof r.server_snapshot_json === 'string' ? JSON.parse(r.server_snapshot_json) : r.server_snapshot_json,
      incomingPayload: typeof r.incoming_payload_json === 'string' ? JSON.parse(r.incoming_payload_json) : r.incoming_payload_json,
    })),
  })
})

syncRouter.post('/conflicts/:id/resolve', requireRole('ADMIN'), async (req, res) => {
  const conflictId = String(req.params.id)
  const schema = z.object({
    action: z.enum(['KEEP_SERVER', 'APPLY_INCOMING', 'MANUAL_MERGE']),
    mergedPayload: z.record(z.unknown()).optional(),
    notes: z.string().max(500).optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid conflict resolution action required.' })
    return
  }

  try {
    const out = await syncService.resolveConflict(conflictId, parsed.data, req.user!)
    res.json(out)
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message })
      return
    }
    throw err
  }
})
