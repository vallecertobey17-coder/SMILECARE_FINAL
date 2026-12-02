import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { queryRows } from '../db.js'
import { requireAuth, requireRole, writeSecurityAudit } from '../middleware/auth.js'
import { DomainError, inventoryService } from '../services/inventoryService.js'

export const dispensingRouter = Router()

dispensingRouter.use(requireAuth)

// List Dispensing Transactions:
// - RESIDENT: strictly sees ONLY own dispensing history (`resident_id = req.user.residentId`)
// - ADMIN, DOCTOR, PHARMACIST, ROLLING_BOTIKA_STAFF: paginated MHO view
dispensingRouter.get('/', async (req, res) => {
  const search = String(req.query.search || '').trim()
  const unitId = String(req.query.unitId || '').trim()
  const date = String(req.query.date || '').trim()
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)))
  const offset = Math.max(0, Number(req.query.offset || 0))

  const clauses = ['1=1']
  const params: unknown[] = []

  if (req.user!.role === 'RESIDENT') {
    if (!req.user!.residentId) {
      res.json({ total: 0, limit, offset, items: [] })
      return
    }
    clauses.push('d.resident_id = ?')
    params.push(req.user!.residentId)
  }

  if (unitId) {
    clauses.push('d.unit_id = ?')
    params.push(unitId)
  }
  if (date) {
    clauses.push('DATE(d.created_at) = ?')
    params.push(date)
  }
  if (search) {
    clauses.push('(d.tx_ref LIKE ? OR r.full_name LIKE ? OR r.qr_code_id LIKE ? OR m.generic_name LIKE ? OR b.batch_number LIKE ?)')
    const s = `%${search}%`
    params.push(s, s, s, s, s)
  }

  const countRows = await queryRows<(RowDataPacket & { cnt: number })[]>(
    `SELECT COUNT(*) AS cnt
     FROM dispensing_transactions d
     JOIN residents r ON r.id = d.resident_id
     JOIN medicines m ON m.id = d.medicine_id
     JOIN medicine_batches b ON b.id = d.batch_id
     WHERE ${clauses.join(' AND ')}`,
    params
  )

  const rows = await queryRows<RowDataPacket[]>(
    `SELECT d.*,
            r.full_name AS resident_name, r.qr_code_id, r.barangay AS resident_barangay,
            m.generic_name, m.brand_name, m.strength, m.dosage_form, m.unit,
            b.batch_number, b.expiry_date
     FROM dispensing_transactions d
     JOIN residents r ON r.id = d.resident_id
     JOIN medicines m ON m.id = d.medicine_id
     JOIN medicine_batches b ON b.id = d.batch_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY d.created_at DESC, d.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  )

  res.json({
    total: Number(countRows[0]?.cnt ?? 0),
    limit,
    offset,
    items: rows,
  })
})

// Execute Atomic FEFO Dispensing: ADMIN, PHARMACIST, ROLLING_BOTIKA_STAFF
dispensingRouter.post('/', requireRole('ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'), async (req, res) => {
  const schema = z.object({
    residentId: z.number().int().positive(),
    lines: z
      .array(
        z.object({
          medicineId: z.number().int().positive(),
          quantity: z.number().int().positive(),
        })
      )
      .min(1),
    unitId: z.string().max(40).optional(),
    barangayLocation: z.string().min(2).max(120),
    prescribedBy: z.string().max(160).optional(),
    notes: z.string().max(500).optional(),
    overrideCooldown: z.boolean().optional(),
    overrideReason: z.string().max(255).optional(),
    idempotencyKey: z.string().uuid().optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid dispensing payload.' })
    return
  }

  try {
    const result = await inventoryService.dispenseFefo(parsed.data, {
      userId: req.user!.id,
      fullName: req.user!.fullName,
      role: req.user!.role,
    })

    await writeSecurityAudit({
      userId: req.user!.id,
      actorName: req.user!.fullName,
      actorRole: req.user!.role,
      eventType: 'DISPENSE_FEFO',
      resourceType: 'dispensing_transaction',
      resourceId: result.txRef,
      ipAddress: req.ip,
      details: `Dispensed ${result.receipts.map((r) => `${Math.abs(r.quantityDelta)}x ${r.medicineName} [${r.batchNumber}]`).join(', ')} to ${result.residentName}`,
    })

    res.status(201).json(result)
  } catch (err) {
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({
        error: err.code,
        message: err.message,
        details: err.details,
      })
      return
    }
    throw err
  }
})
