import { Router } from 'express'
import { z } from 'zod'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows } from '../db.js'
import { optionalAuth, requireAuth, requireRole, writeSecurityAudit } from '../middleware/auth.js'
import { cacheService } from '../services/cacheService.js'
import { computeBatchStatus, DomainError, inventoryService } from '../services/inventoryService.js'

export const inventoryRouter = Router()

// Public / Resident Medicine Availability Checker (Cached with automatic write invalidation)
inventoryRouter.get('/availability', optionalAuth, async (_req, res) => {
  const cacheKey = 'public:medicines:availability'
  const cached = await cacheService.get<unknown>(cacheKey)
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
    res.json(cached)
    return
  }

  const meds = await queryRows<RowDataPacket[]>(
    `SELECT m.id, m.generic_name, m.brand_name, m.dosage_form, m.strength, m.category, m.unit, m.purpose, m.usage_guidance,
            COALESCE(SUM(CASE WHEN b.expiry_date > CURDATE() AND b.quantity_available > 0 THEN b.quantity_available ELSE 0 END), 0) AS available_total
     FROM medicines m
     LEFT JOIN medicine_batches b ON b.medicine_id = m.id
     WHERE m.is_active = 1
     GROUP BY m.id
     ORDER BY m.generic_name ASC`
  )

  const unitBatches = await queryRows<RowDataPacket[]>(
    `SELECT medicine_id, unit_id, SUM(quantity_available) AS qty
     FROM medicine_batches
     WHERE expiry_date > CURDATE() AND quantity_available > 0
     GROUP BY medicine_id, unit_id`
  )

  const byMedUnit: Record<number, Record<string, number>> = {}
  for (const ub of unitBatches) {
    const mid = Number(ub.medicine_id)
    if (!byMedUnit[mid]) byMedUnit[mid] = {}
    byMedUnit[mid][String(ub.unit_id)] = Number(ub.qty)
  }

  const payload = {
    items: meds.map((m) => ({
      id: Number(m.id),
      genericName: m.generic_name,
      brandName: m.brand_name,
      dosageForm: m.dosage_form,
      strength: m.strength,
      category: m.category,
      unit: m.unit,
      purpose: m.purpose,
      usageGuidance: m.usage_guidance,
      availableTotal: Number(m.available_total),
      byUnit: byMedUnit[Number(m.id)] || {},
    })),
    updatedAt: new Date().toISOString(),
  }

  await cacheService.set(cacheKey, payload, 45)
  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
  res.json(payload)
})

// Full MHO Inventory Masterlist + FEFO Batch Breakdown
inventoryRouter.get(
  '/medicines',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (_req, res) => {
    const [meds, batches] = await Promise.all([
      queryRows<RowDataPacket[]>('SELECT * FROM medicines WHERE is_active = 1 ORDER BY generic_name ASC'),
      queryRows<RowDataPacket[]>('SELECT * FROM medicine_batches ORDER BY expiry_date ASC, id ASC'),
    ])

    const batchesByMed = new Map<number, RowDataPacket[]>()
    for (const b of batches) {
      const mid = Number(b.medicine_id)
      const computedStatus = computeBatchStatus(String(b.expiry_date), Number(b.quantity_available))
      const enriched = { ...b, status: computedStatus }
      if (!batchesByMed.has(mid)) batchesByMed.set(mid, [])
      batchesByMed.get(mid)!.push(enriched as RowDataPacket)
    }

    const items = meds.map((m) => {
      const mBatches = batchesByMed.get(Number(m.id)) || []
      const validBatches = mBatches.filter((b) => b.status === 'ACTIVE' || b.status === 'NEAR_EXPIRY')
      const totalAvailable = validBatches.reduce((s, b) => s + Number(b.quantity_available), 0)
      const centralAvailable = validBatches
        .filter((b) => b.unit_id === 'central')
        .reduce((s, b) => s + Number(b.quantity_available), 0)
      const nearExpiryQty = mBatches
        .filter((b) => b.status === 'NEAR_EXPIRY')
        .reduce((s, b) => s + Number(b.quantity_available), 0)
      const expiredQty = mBatches
        .filter((b) => b.status === 'EXPIRED' && Number(b.quantity_available) > 0)
        .reduce((s, b) => s + Number(b.quantity_available), 0)
      const earliestFefoBatch = validBatches.find((b) => Number(b.quantity_available) > 0) || null

      let overallStatus: 'GOOD' | 'LOW STOCK' | 'NEAR EXPIRY' | 'EXPIRED' | 'OUT OF STOCK' = 'GOOD'
      if (totalAvailable <= 0 && expiredQty > 0) overallStatus = 'EXPIRED'
      else if (totalAvailable <= 0) overallStatus = 'OUT OF STOCK'
      else if (totalAvailable <= Number(m.reorder_level)) overallStatus = 'LOW STOCK'
      else if (earliestFefoBatch && earliestFefoBatch.status === 'NEAR_EXPIRY') overallStatus = 'NEAR EXPIRY'

      return {
        ...m,
        totalAvailable,
        centralAvailable,
        nearExpiryQty,
        expiredQty,
        earliestExpiry: earliestFefoBatch ? String(earliestFefoBatch.expiry_date).slice(0, 10) : null,
        fefoNextBatchNumber: earliestFefoBatch ? earliestFefoBatch.batch_number : null,
        overallStatus,
        batches: mBatches,
      }
    })

    res.json({ items })
  }
)

// Create Medicine Master Record (+ optional initial Stock-In batch)
inventoryRouter.post('/medicines', requireAuth, requireRole('ADMIN', 'PHARMACIST'), async (req, res) => {
  const schema = z.object({
    genericName: z.string().min(2).max(160),
    brandName: z.string().max(160).optional(),
    dosageForm: z.string().min(2).max(64),
    strength: z.string().min(1).max(64),
    category: z.string().max(80).optional(),
    abcClass: z.enum(['A', 'B', 'C']).optional(),
    venClass: z.enum(['V', 'E', 'N']).optional(),
    unit: z.string().min(1).max(40),
    reorderLevel: z.number().int().min(0),
    purpose: z.string().max(255).optional(),
    usageGuidance: z.string().max(255).optional(),
    initialBatch: z
      .object({
        batchNumber: z.string().min(2).max(64),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        quantity: z.number().int().min(1),
        supplierSource: z.string().max(160).optional(),
        storageLocation: z.string().max(120).optional(),
      })
      .optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid medicine data.' })
    return
  }

  const d = parsed.data
  const ins = await execSql(
    `INSERT INTO medicines
     (generic_name, brand_name, dosage_form, strength, category, abc_class, ven_class, unit, reorder_level, purpose, usage_guidance)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.genericName.trim(),
      d.brandName?.trim() || null,
      d.dosageForm.trim(),
      d.strength.trim(),
      d.category?.trim() || 'Primary Care',
      d.abcClass || 'B',
      d.venClass || 'E',
      d.unit.trim(),
      d.reorderLevel,
      d.purpose?.trim() || null,
      d.usageGuidance?.trim() || null,
    ]
  )

  const medicineId = ins.insertId

  if (d.initialBatch && d.initialBatch.quantity > 0) {
    await inventoryService.stockIn(
      {
        medicineId,
        batchNumber: d.initialBatch.batchNumber,
        expiryDate: d.initialBatch.expiryDate,
        quantity: d.initialBatch.quantity,
        supplierSource: d.initialBatch.supplierSource,
        storageLocation: d.initialBatch.storageLocation,
        reasonNotes: 'Initial medicine stock-in',
      },
      { userId: req.user!.id, fullName: req.user!.fullName, role: req.user!.role }
    )
  }

  await cacheService.invalidatePrefix('public:medicines')
  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: 'CREATE',
    resourceType: 'medicine',
    resourceId: String(medicineId),
    ipAddress: req.ip,
    details: `Created medicine ${d.genericName} ${d.strength}`,
  })

  res.status(201).json({ id: medicineId })
})

inventoryRouter.patch('/medicines/:id', requireAuth, requireRole('ADMIN', 'PHARMACIST'), async (req, res) => {
  const medicineId = Number(req.params.id)
  const schema = z.object({
    genericName: z.string().min(2).max(160).optional(),
    brandName: z.string().max(160).nullable().optional(),
    dosageForm: z.string().max(64).optional(),
    strength: z.string().max(64).optional(),
    category: z.string().max(80).optional(),
    abcClass: z.enum(['A', 'B', 'C']).optional(),
    venClass: z.enum(['V', 'E', 'N']).optional(),
    unit: z.string().max(40).optional(),
    reorderLevel: z.number().int().min(0).optional(),
    purpose: z.string().max(255).nullable().optional(),
    usageGuidance: z.string().max(255).nullable().optional(),
    rowVersion: z.number().int().optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid medicine update.' })
    return
  }

  const d = parsed.data
  if (d.rowVersion !== undefined) {
    const cur = await queryRows<RowDataPacket[]>('SELECT * FROM medicines WHERE id = ?', [medicineId])
    if (cur.length > 0 && Number(cur[0].row_version) !== d.rowVersion) {
      res.status(409).json({ error: 'ROW_VERSION_CONFLICT', message: 'Medicine was updated by another user.', serverSnapshot: cur[0] })
      return
    }
  }

  await execSql(
    `UPDATE medicines
     SET generic_name = COALESCE(?, generic_name),
         brand_name = COALESCE(?, brand_name),
         dosage_form = COALESCE(?, dosage_form),
         strength = COALESCE(?, strength),
         category = COALESCE(?, category),
         abc_class = COALESCE(?, abc_class),
         ven_class = COALESCE(?, ven_class),
         unit = COALESCE(?, unit),
         reorder_level = COALESCE(?, reorder_level),
         purpose = COALESCE(?, purpose),
         usage_guidance = COALESCE(?, usage_guidance),
         row_version = row_version + 1
     WHERE id = ?`,
    [
      d.genericName?.trim() ?? null,
      d.brandName ?? null,
      d.dosageForm ?? null,
      d.strength ?? null,
      d.category ?? null,
      d.abcClass ?? null,
      d.venClass ?? null,
      d.unit ?? null,
      d.reorderLevel ?? null,
      d.purpose ?? null,
      d.usageGuidance ?? null,
      medicineId,
    ]
  )

  await cacheService.invalidatePrefix('public:medicines')
  res.json({ ok: true })
})

inventoryRouter.delete('/medicines/:id', requireAuth, requireRole('ADMIN', 'PHARMACIST'), async (req, res) => {
  const medicineId = Number(req.params.id)
  await execSql('UPDATE medicines SET is_active = 0, row_version = row_version + 1 WHERE id = ?', [medicineId])
  await cacheService.invalidatePrefix('public:medicines')
  res.json({ ok: true })
})

// Batch Stock-In (appends to immutable inventory_ledger + dispatches Web Push)
inventoryRouter.post(
  '/stock-in',
  requireAuth,
  requireRole('ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const schema = z.object({
      medicineId: z.number().int().positive(),
      batchNumber: z.string().min(2).max(64),
      expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expiry date must be YYYY-MM-DD'),
      quantity: z.number().int().positive(),
      supplierSource: z.string().max(160).optional(),
      storageLocation: z.string().max(120).optional(),
      unitId: z.string().max(40).optional(),
      reasonNotes: z.string().max(500).optional(),
      idempotencyKey: z.string().uuid().optional(),
    })

    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid stock-in fields.' })
      return
    }

    try {
      const result = await inventoryService.stockIn(parsed.data, {
        userId: req.user!.id,
        fullName: req.user!.fullName,
        role: req.user!.role,
      })
      res.status(201).json(result)
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message })
        return
      }
      throw err
    }
  }
)

// Stock Adjustments / Expired Disposal / Damaged Write-off (ADMIN, DOCTOR, PHARMACIST, ROLLING_BOTIKA_STAFF per 5-role matrix)
inventoryRouter.post(
  '/batches/:batchId/adjust',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const batchId = Number(req.params.batchId)
    const schema = z.object({
      actionType: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'EXPIRED_DISPOSAL', 'DAMAGED_WRITEOFF', 'RETURN_IN']),
      quantity: z.number().int().positive(),
      reasonNotes: z.string().min(3).max(500),
      idempotencyKey: z.string().uuid().optional(),
    })

    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid adjustment input.' })
      return
    }

    try {
      const out = await inventoryService.adjustBatch(
        { batchId, ...parsed.data },
        { userId: req.user!.id, fullName: req.user!.fullName, role: req.user!.role }
      )
      res.json(out)
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message })
        return
      }
      throw err
    }
  }
)

// Central <-> Rolling Botika Unit Stock Transfer
inventoryRouter.post(
  '/transfer',
  requireAuth,
  requireRole('ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const schema = z.object({
      medicineId: z.number().int().positive(),
      fromUnitId: z.string().min(1).max(40),
      toUnitId: z.string().min(1).max(40),
      quantity: z.number().int().positive(),
    })
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid transfer payload.' })
      return
    }
    try {
      const out = await inventoryService.transferBetweenUnits(parsed.data, {
        userId: req.user!.id,
        fullName: req.user!.fullName,
        role: req.user!.role,
      })
      res.json(out)
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message })
        return
      }
      throw err
    }
  }
)

// Immutable Stock Movement History Ledger
inventoryRouter.get(
  '/ledger',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const data = await inventoryService.getRecentLedger({
      medicineId: req.query.medicineId ? Number(req.query.medicineId) : undefined,
      actionType: req.query.actionType ? String(req.query.actionType) : undefined,
      sourceMode: req.query.sourceMode ? String(req.query.sourceMode) : undefined,
      fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
      toDate: req.query.toDate ? String(req.query.toDate) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 100,
      offset: req.query.offset ? Number(req.query.offset) : 0,
    })
    res.json(data)
  }
)

// Suppliers & Supply Orders Pipeline
inventoryRouter.get(
  '/suppliers',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (_req, res) => {
    const items = await queryRows<RowDataPacket[]>('SELECT * FROM suppliers ORDER BY name ASC')
    res.json({ items })
  }
)

inventoryRouter.post('/suppliers', requireAuth, requireRole('ADMIN', 'PHARMACIST'), async (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(160),
    contactPerson: z.string().max(120).optional(),
    phone: z.string().max(40).optional(),
    email: z.string().max(190).optional(),
    address: z.string().max(255).optional(),
    leadTimeDays: z.number().int().min(1).max(180).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid supplier fields.' })
    return
  }
  const d = parsed.data
  const ins = await execSql(
    'INSERT INTO suppliers (name, contact_person, phone, email, address, lead_time_days) VALUES (?, ?, ?, ?, ?, ?)',
    [d.name.trim(), d.contactPerson || null, d.phone || null, d.email || null, d.address || null, d.leadTimeDays ?? 7]
  )
  res.status(201).json({ id: ins.insertId })
})

inventoryRouter.get(
  '/orders',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (_req, res) => {
    const items = await queryRows<RowDataPacket[]>('SELECT * FROM supply_orders ORDER BY id DESC LIMIT 100')
    res.json({ items })
  }
)

inventoryRouter.post('/orders', requireAuth, requireRole('ADMIN', 'DOCTOR', 'PHARMACIST'), async (req, res) => {
  const schema = z.object({
    medicineId: z.number().int().positive(),
    quantity: z.number().int().positive(),
    supplierId: z.number().int().positive().optional(),
    notes: z.string().max(400).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid order request.' })
    return
  }

  const medRows = await queryRows<RowDataPacket[]>('SELECT generic_name, strength, unit FROM medicines WHERE id = ?', [
    parsed.data.medicineId,
  ])
  if (medRows.length === 0) {
    res.status(404).json({ error: 'MEDICINE_NOT_FOUND', message: 'Medicine not found.' })
    return
  }
  const med = medRows[0]
  let supplierName: string | null = null
  if (parsed.data.supplierId) {
    const sup = await queryRows<RowDataPacket[]>('SELECT name FROM suppliers WHERE id = ?', [parsed.data.supplierId])
    supplierName = sup[0] ? String(sup[0].name) : null
  }

  const poRef = `PO-${new Date().getUTCFullYear()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`
  const status = req.user!.role === 'DOCTOR' || !parsed.data.supplierId ? 'REQUESTED' : 'ORDERED'
  const ins: ResultSetHeader = await execSql(
    `INSERT INTO supply_orders (po_ref, medicine_id, medicine_label, quantity, unit, supplier_id, supplier_name, requested_by, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      poRef,
      parsed.data.medicineId,
      `${med.generic_name} ${med.strength}`,
      parsed.data.quantity,
      med.unit,
      parsed.data.supplierId || null,
      supplierName,
      req.user!.fullName,
      status,
      parsed.data.notes || null,
    ]
  )
  res.status(201).json({ id: ins.insertId, poRef, status })
})

inventoryRouter.patch('/orders/:id', requireAuth, requireRole('ADMIN', 'PHARMACIST'), async (req, res) => {
  const orderId = Number(req.params.id)
  const schema = z.object({
    status: z.enum(['ORDERED', 'DELIVERED', 'CANCELLED']),
    supplierId: z.number().int().positive().optional(),
    batchNumber: z.string().max(64).optional(),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid order update.' })
    return
  }

  const rows = await queryRows<RowDataPacket[]>('SELECT * FROM supply_orders WHERE id = ? LIMIT 1', [orderId])
  if (rows.length === 0) {
    res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Supply order not found.' })
    return
  }
  const order = rows[0]

  if (parsed.data.status === 'DELIVERED') {
    const batchNumber = parsed.data.batchNumber || `LOT-${order.po_ref}`
    const expiryDate =
      parsed.data.expiryDate || new Date(Date.now() + 365 * 86_400_000 * 1.5).toISOString().slice(0, 10)

    await inventoryService.stockIn(
      {
        medicineId: Number(order.medicine_id),
        batchNumber,
        expiryDate,
        quantity: Number(order.quantity),
        supplierSource: String(order.supplier_name || 'MHO Supplier'),
        referenceType: 'DELIVERY_RECEIPT',
        referenceId: String(order.po_ref),
        reasonNotes: `Received PO ${order.po_ref}`,
      },
      { userId: req.user!.id, fullName: req.user!.fullName, role: req.user!.role }
    )
    await execSql(
      `UPDATE supply_orders
       SET status = 'DELIVERED', batch_number = ?, expiry_date = ?, delivered_at = UTC_TIMESTAMP(), row_version = row_version + 1
       WHERE id = ?`,
      [batchNumber, expiryDate, orderId]
    )
  } else {
    let supName = order.supplier_name
    if (parsed.data.supplierId) {
      const sup = await queryRows<RowDataPacket[]>('SELECT name FROM suppliers WHERE id = ?', [parsed.data.supplierId])
      if (sup[0]) supName = sup[0].name
    }
    await execSql(
      'UPDATE supply_orders SET status = ?, supplier_id = COALESCE(?, supplier_id), supplier_name = ?, row_version = row_version + 1 WHERE id = ?',
      [parsed.data.status, parsed.data.supplierId || null, supName, orderId]
    )
  }

  res.json({ ok: true })
})
