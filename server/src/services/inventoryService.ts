import crypto from 'node:crypto'
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { CONFIG } from '../config.js'
import { queryRows, withTransaction } from '../db.js'
import { cacheService } from './cacheService.js'
import { notificationService, type UserRole } from './notificationService.js'

export type BatchStatus = 'ACTIVE' | 'NEAR_EXPIRY' | 'EXPIRED' | 'DEPLETED'
export type LedgerActionType =
  | 'STOCK_IN'
  | 'DISPENSE_OUT'
  | 'ADJUSTMENT_IN'
  | 'ADJUSTMENT_OUT'
  | 'EXPIRED_DISPOSAL'
  | 'DAMAGED_WRITEOFF'
  | 'RETURN_IN'

export function computeBatchStatus(expiryDateStr: string, qtyAvailable: number): BatchStatus {
  if (qtyAvailable <= 0) return 'DEPLETED'
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const exp = new Date(`${expiryDateStr.slice(0, 10)}T00:00:00Z`)
  const diffDays = Math.floor((exp.getTime() - today.getTime()) / 86_400_000)
  if (diffDays <= 0) return 'EXPIRED'
  if (diffDays <= 90) return 'NEAR_EXPIRY'
  return 'ACTIVE'
}

export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
    public details?: Record<string, unknown>
  ) {
    super(message)
  }
}

export interface ActorContext {
  userId: number
  fullName: string
  role: UserRole
  sourceMode?: 'ONLINE' | 'OFFLINE_SYNCED'
  clientDeviceId?: string | null
}

export interface StockInInput {
  medicineId: number
  batchNumber: string
  expiryDate: string // YYYY-MM-DD
  quantity: number
  supplierSource?: string
  storageLocation?: string
  unitId?: string
  referenceType?: string
  referenceId?: string
  reasonNotes?: string
  idempotencyKey?: string
}

export interface DispenseLineInput {
  medicineId: number
  quantity: number
}

export interface DispenseFefoInput {
  residentId: number
  lines: DispenseLineInput[]
  unitId?: string
  barangayLocation: string
  prescribedBy?: string
  notes?: string
  overrideCooldown?: boolean
  overrideReason?: string
  idempotencyKey?: string
  allowPartialReconciliation?: boolean
}

export interface LedgerReceiptEntry {
  ledgerId: string
  medicineId: number
  medicineName: string
  batchId: number
  batchNumber: string
  expiryDate: string
  quantityDelta: number
  balanceBefore: number
  balanceAfter: number
}

export class InventoryService {
  async stockIn(input: StockInInput, actor: ActorContext) {
    if (input.quantity <= 0 || !Number.isInteger(input.quantity)) {
      throw new DomainError('INVALID_QUANTITY', 'Stock-in quantity must be a positive integer.')
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)) {
      throw new DomainError('INVALID_EXPIRY_DATE', 'Expiry date must be in YYYY-MM-DD format.')
    }

    const unitId = input.unitId || 'central'
    const idempKey = input.idempotencyKey || crypto.randomUUID()

    const result = await withTransaction(async (conn) => {
      // Idempotency guard on ledger
      const [dup] = await conn.query<RowDataPacket[]>(
        'SELECT ledger_id, balance_before, balance_after, batch_id, quantity_delta FROM inventory_ledger WHERE idempotency_key = ? LIMIT 1',
        [idempKey]
      )
      if (dup.length > 0) {
        return {
          alreadyProcessed: true,
          ledgerId: String(dup[0].ledger_id),
          batchId: Number(dup[0].batch_id),
          quantityDelta: Number(dup[0].quantity_delta),
          balanceBefore: Number(dup[0].balance_before),
          balanceAfter: Number(dup[0].balance_after),
          medicineName: '',
          unit: 'units',
        }
      }

      const [meds] = await conn.query<RowDataPacket[]>(
        'SELECT id, generic_name, strength, unit FROM medicines WHERE id = ? FOR UPDATE',
        [input.medicineId]
      )
      if (meds.length === 0) {
        throw new DomainError('MEDICINE_NOT_FOUND', 'Medicine does not exist.', 404)
      }
      const med = meds[0]

      const [existingBatches] = await conn.query<RowDataPacket[]>(
        'SELECT id, quantity_available, expiry_date FROM medicine_batches WHERE medicine_id = ? AND batch_number = ? AND unit_id = ? FOR UPDATE',
        [input.medicineId, input.batchNumber.trim(), unitId]
      )

      let batchId: number
      let balanceBefore = 0
      let balanceAfter = input.quantity
      const effectiveExpiry = existingBatches[0] ? String(existingBatches[0].expiry_date).slice(0, 10) : input.expiryDate
      const status = computeBatchStatus(effectiveExpiry, balanceAfter)

      if (existingBatches.length > 0) {
        batchId = Number(existingBatches[0].id)
        balanceBefore = Number(existingBatches[0].quantity_available)
        balanceAfter = balanceBefore + input.quantity
        const nextStatus = computeBatchStatus(effectiveExpiry, balanceAfter)
        await conn.execute(
          `UPDATE medicine_batches
           SET quantity_available = ?, initial_quantity = initial_quantity + ?, status = ?,
               supplier_source = COALESCE(?, supplier_source),
               storage_location = COALESCE(?, storage_location),
               row_version = row_version + 1
           WHERE id = ?`,
          [balanceAfter, input.quantity, nextStatus, input.supplierSource || null, input.storageLocation || null, batchId]
        )
      } else {
        const [ins] = await conn.execute<ResultSetHeader>(
          `INSERT INTO medicine_batches
           (medicine_id, batch_number, expiry_date, quantity_available, initial_quantity, supplier_source, storage_location, unit_id, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.medicineId,
            input.batchNumber.trim(),
            input.expiryDate,
            input.quantity,
            input.quantity,
            input.supplierSource || 'MHO Procurement',
            input.storageLocation || (unitId === 'central' ? 'Central Dispensary' : unitId),
            unitId,
            status,
          ]
        )
        batchId = ins.insertId
      }

      const ledgerId = crypto.randomUUID()
      await conn.execute(
        `INSERT INTO inventory_ledger
         (ledger_id, medicine_id, batch_id, action_type, quantity_delta, balance_before, balance_after,
          reference_type, reference_id, reason_notes, performed_by_user_id, performed_by_name, performed_by_role,
          source_mode, client_device_id, idempotency_key)
         VALUES (?, ?, ?, 'STOCK_IN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ledgerId,
          input.medicineId,
          batchId,
          input.quantity,
          balanceBefore,
          balanceAfter,
          input.referenceType || 'DELIVERY_RECEIPT',
          input.referenceId || input.batchNumber.trim(),
          input.reasonNotes || `Stock-in to ${unitId}`,
          actor.userId,
          actor.fullName,
          actor.role,
          actor.sourceMode || 'ONLINE',
          actor.clientDeviceId || null,
          idempKey,
        ]
      )

      return {
        alreadyProcessed: false,
        ledgerId,
        batchId,
        quantityDelta: input.quantity,
        balanceBefore,
        balanceAfter,
        medicineName: `${med.generic_name} ${med.strength}`,
        unit: String(med.unit),
      }
    })

    await cacheService.invalidatePrefix('public:medicines')

    if (!result.alreadyProcessed) {
      await notificationService.dispatch({
        roleTargets: ['ADMIN', 'PHARMACIST'],
        category: 'STOCK_MOVEMENT',
        title: `Stock Added: +${result.quantityDelta} ${result.medicineName}`,
        body: `Batch #${input.batchNumber} updated (${result.balanceBefore} → ${result.balanceAfter} ${result.unit}) by ${actor.fullName}.`,
        actionUrl: '/#inventory',
        metadata: { ledgerId: result.ledgerId, batchId: result.batchId, delta: result.quantityDelta },
      })
    }

    return result
  }

  async adjustBatch(
    params: {
      batchId: number
      actionType: Exclude<LedgerActionType, 'STOCK_IN' | 'DISPENSE_OUT'>
      quantity: number // absolute positive integer; sign inferred from actionType
      reasonNotes: string
      idempotencyKey?: string
    },
    actor: ActorContext
  ) {
    if (params.quantity <= 0 || !Number.isInteger(params.quantity)) {
      throw new DomainError('INVALID_QUANTITY', 'Adjustment quantity must be a positive integer.')
    }
    if (!params.reasonNotes || params.reasonNotes.trim().length < 3) {
      throw new DomainError('REASON_REQUIRED', 'Please provide an audit reason for the stock adjustment.')
    }

    const isPositive = params.actionType === 'ADJUSTMENT_IN' || params.actionType === 'RETURN_IN'
    const delta = isPositive ? params.quantity : -params.quantity
    const idempKey = params.idempotencyKey || crypto.randomUUID()

    const out = await withTransaction(async (conn) => {
      const [batches] = await conn.query<RowDataPacket[]>(
        `SELECT b.*, m.generic_name, m.strength, m.unit, m.reorder_level
         FROM medicine_batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.id = ? FOR UPDATE`,
        [params.batchId]
      )
      if (batches.length === 0) {
        throw new DomainError('BATCH_NOT_FOUND', 'Medicine batch not found.', 404)
      }
      const b = batches[0]
      const balanceBefore = Number(b.quantity_available)
      const balanceAfter = balanceBefore + delta
      if (balanceAfter < 0) {
        throw new DomainError(
          'NEGATIVE_STOCK_FORBIDDEN',
          `Cannot deduct ${params.quantity} from batch ${b.batch_number} (only ${balanceBefore} available).`
        )
      }

      const nextStatus = computeBatchStatus(String(b.expiry_date), balanceAfter)
      await conn.execute(
        'UPDATE medicine_batches SET quantity_available = ?, status = ?, row_version = row_version + 1 WHERE id = ?',
        [balanceAfter, nextStatus, params.batchId]
      )

      const ledgerId = crypto.randomUUID()
      await conn.execute(
        `INSERT INTO inventory_ledger
         (ledger_id, medicine_id, batch_id, action_type, quantity_delta, balance_before, balance_after,
          reference_type, reference_id, reason_notes, performed_by_user_id, performed_by_name, performed_by_role,
          source_mode, client_device_id, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'MANUAL_AUDIT', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ledgerId,
          Number(b.medicine_id),
          params.batchId,
          params.actionType,
          delta,
          balanceBefore,
          balanceAfter,
          String(b.batch_number),
          params.reasonNotes.trim(),
          actor.userId,
          actor.fullName,
          actor.role,
          actor.sourceMode || 'ONLINE',
          actor.clientDeviceId || null,
          idempKey,
        ]
      )

      const [sumRows] = await conn.query<RowDataPacket[]>(
        `SELECT COALESCE(SUM(quantity_available), 0) AS total_avail
         FROM medicine_batches
         WHERE medicine_id = ? AND expiry_date > CURDATE() AND status IN ('ACTIVE', 'NEAR_EXPIRY')`,
        [Number(b.medicine_id)]
      )

      return {
        ledgerId,
        medicineId: Number(b.medicine_id),
        medicineLabel: `${b.generic_name} ${b.strength}`,
        unit: String(b.unit),
        batchNumber: String(b.batch_number),
        delta,
        balanceBefore,
        balanceAfter,
        totalValidAvailable: Number(sumRows[0]?.total_avail ?? 0),
        reorderLevel: Number(b.reorder_level),
      }
    })

    await cacheService.invalidatePrefix('public:medicines')

    await notificationService.dispatch({
      roleTargets: ['ADMIN', 'PHARMACIST'],
      category: 'STOCK_MOVEMENT',
      title: `Stock ${out.delta >= 0 ? 'Increased' : 'Deducted'} (${params.actionType}): ${out.delta >= 0 ? '+' : ''}${out.delta} ${out.medicineLabel}`,
      body: `Batch #${out.batchNumber}: ${out.balanceBefore} → ${out.balanceAfter} ${out.unit}. Reason: ${params.reasonNotes}`,
      actionUrl: '/#inventory',
      metadata: { ledgerId: out.ledgerId, delta: out.delta, actionType: params.actionType },
    })

    if (out.delta < 0 && out.totalValidAvailable <= out.reorderLevel) {
      await notificationService.dispatch({
        roleTargets: ['ADMIN', 'PHARMACIST'],
        category: 'LOW_STOCK',
        title: `Low Stock Alert: ${out.medicineLabel}`,
        body: `Total unexpired stock is down to ${out.totalValidAvailable} ${out.unit} (reorder threshold: ${out.reorderLevel}).`,
        actionUrl: '/#inventory',
      })
    }

    return out
  }

  async transferBetweenUnits(
    params: { medicineId: number; fromUnitId: string; toUnitId: string; quantity: number },
    actor: ActorContext
  ) {
    if (params.fromUnitId === params.toUnitId) {
      throw new DomainError('SAME_UNIT', 'Source and destination units must be different.')
    }
    if (params.quantity <= 0 || !Number.isInteger(params.quantity)) {
      throw new DomainError('INVALID_QUANTITY', 'Transfer quantity must be a positive integer.')
    }

    const txRef = `TRF-${Date.now().toString(36).toUpperCase()}`

    const out = await withTransaction(async (conn) => {
      const [batches] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM medicine_batches
         WHERE medicine_id = ? AND unit_id = ? AND expiry_date > CURDATE() AND quantity_available > 0
         ORDER BY expiry_date ASC, id ASC FOR UPDATE`,
        [params.medicineId, params.fromUnitId]
      )
      const totalAvail = batches.reduce((s, b) => s + Number(b.quantity_available), 0)
      if (totalAvail < params.quantity) {
        throw new DomainError(
          'INSUFFICIENT_STOCK',
          `Only ${totalAvail} unexpired units available at ${params.fromUnitId} for transfer.`
        )
      }

      let remaining = params.quantity
      const movements: { batchNumber: string; qty: number }[] = []

      for (const srcBatch of batches) {
        if (remaining <= 0) break
        const avail = Number(srcBatch.quantity_available)
        const take = Math.min(avail, remaining)
        const afterSrc = avail - take
        const srcStatus = computeBatchStatus(String(srcBatch.expiry_date), afterSrc)

        await conn.execute(
          'UPDATE medicine_batches SET quantity_available = ?, status = ?, row_version = row_version + 1 WHERE id = ?',
          [afterSrc, srcStatus, srcBatch.id]
        )
        await conn.execute(
          `INSERT INTO inventory_ledger
           (ledger_id, medicine_id, batch_id, action_type, quantity_delta, balance_before, balance_after,
            reference_type, reference_id, reason_notes, performed_by_user_id, performed_by_name, performed_by_role, source_mode)
           VALUES (?, ?, ?, 'ADJUSTMENT_OUT', ?, ?, ?, 'UNIT_TRANSFER', ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            params.medicineId,
            srcBatch.id,
            -take,
            avail,
            afterSrc,
            txRef,
            `Transferred ${take} from ${params.fromUnitId} to ${params.toUnitId}`,
            actor.userId,
            actor.fullName,
            actor.role,
            actor.sourceMode || 'ONLINE',
          ]
        )

        // Upsert corresponding batch in destination unit preserving FEFO expiry_date
        const [destRows] = await conn.query<RowDataPacket[]>(
          'SELECT id, quantity_available FROM medicine_batches WHERE medicine_id = ? AND batch_number = ? AND unit_id = ? FOR UPDATE',
          [params.medicineId, srcBatch.batch_number, params.toUnitId]
        )
        let destBatchId: number
        let destBefore = 0
        let destAfter = take
        const destStatus = computeBatchStatus(String(srcBatch.expiry_date), destAfter)

        if (destRows.length > 0) {
          destBatchId = Number(destRows[0].id)
          destBefore = Number(destRows[0].quantity_available)
          destAfter = destBefore + take
          await conn.execute(
            'UPDATE medicine_batches SET quantity_available = ?, status = ?, row_version = row_version + 1 WHERE id = ?',
            [destAfter, computeBatchStatus(String(srcBatch.expiry_date), destAfter), destBatchId]
          )
        } else {
          const [ins] = await conn.execute<ResultSetHeader>(
            `INSERT INTO medicine_batches
             (medicine_id, batch_number, expiry_date, quantity_available, initial_quantity, supplier_source, storage_location, unit_id, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              params.medicineId,
              srcBatch.batch_number,
              String(srcBatch.expiry_date).slice(0, 10),
              take,
              take,
              srcBatch.supplier_source,
              params.toUnitId,
              params.toUnitId,
              destStatus,
            ]
          )
          destBatchId = ins.insertId
        }

        await conn.execute(
          `INSERT INTO inventory_ledger
           (ledger_id, medicine_id, batch_id, action_type, quantity_delta, balance_before, balance_after,
            reference_type, reference_id, reason_notes, performed_by_user_id, performed_by_name, performed_by_role, source_mode)
           VALUES (?, ?, ?, 'STOCK_IN', ?, ?, ?, 'UNIT_TRANSFER', ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            params.medicineId,
            destBatchId,
            take,
            destBefore,
            destAfter,
            txRef,
            `Received ${take} at ${params.toUnitId} from ${params.fromUnitId}`,
            actor.userId,
            actor.fullName,
            actor.role,
            actor.sourceMode || 'ONLINE',
          ]
        )

        movements.push({ batchNumber: String(srcBatch.batch_number), qty: take })
        remaining -= take
      }

      return { txRef, movements }
    })

    await cacheService.invalidatePrefix('public:medicines')
    return out
  }

  /**
   * Strict Atomic FEFO (First Expiry, First Out) Dispensing Engine
   * Locks unexpired batches ordered by `expiry_date ASC` inside a MySQL transaction.
   */
  async dispenseFefo(input: DispenseFefoInput, actor: ActorContext) {
    if (!input.lines || input.lines.length === 0) {
      throw new DomainError('EMPTY_DISPENSE_LINES', 'At least one medicine item is required.')
    }
    for (const l of input.lines) {
      if (!Number.isInteger(l.quantity) || l.quantity <= 0) {
        throw new DomainError('INVALID_QUANTITY', 'Every dispensed medicine quantity must be a positive integer.')
      }
    }

    const unitId = input.unitId || 'central'
    const baseIdemp = input.idempotencyKey || crypto.randomUUID()

    const outcome = await withTransaction(async (conn: PoolConnection) => {
      // Check idempotency across dispensing_transactions
      const [existingTx] = await conn.query<RowDataPacket[]>(
        'SELECT tx_ref FROM dispensing_transactions WHERE idempotency_key = ? LIMIT 1',
        [`${baseIdemp}:0`]
      )
      if (existingTx.length > 0) {
        return {
          alreadyProcessed: true,
          txRef: String(existingTx[0].tx_ref),
          residentName: '',
          receipts: [] as LedgerReceiptEntry[],
          shortfalls: [] as { medicineId: number; medicineName: string; requestedQty: number; allocatedQty: number; shortfallQty: number }[],
          lowStockAlerts: [] as { medicineName: string; remaining: number; reorderLevel: number; unit: string }[],
          nearExpiryAlerts: [] as { medicineName: string; batchNumber: string; expiryDate: string }[],
        }
      }

      const [resRows] = await conn.query<RowDataPacket[]>(
        'SELECT id, full_name, barangay, verification_status, contact_number FROM residents WHERE id = ? FOR UPDATE',
        [input.residentId]
      )
      if (resRows.length === 0) {
        throw new DomainError('RESIDENT_NOT_FOUND', 'Resident profile does not exist.', 404)
      }
      const resident = resRows[0]
      if (resident.verification_status !== 'APPROVED') {
        throw new DomainError(
          'RESIDENT_NOT_VERIFIED',
          `Resident ${resident.full_name} has verification status ${resident.verification_status}. Verify the resident first before releasing medicines.`
        )
      }

      const d = new Date()
      const stamp = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`
      const txRef = `SC-${stamp}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`

      const receipts: LedgerReceiptEntry[] = []
      const shortfalls: { medicineId: number; medicineName: string; requestedQty: number; allocatedQty: number; shortfallQty: number }[] = []
      const lowStockAlerts: { medicineName: string; remaining: number; reorderLevel: number; unit: string }[] = []
      const nearExpiryAlerts: { medicineName: string; batchNumber: string; expiryDate: string }[] = []

      let allocIdx = 0

      for (const line of input.lines) {
        const [medRows] = await conn.query<RowDataPacket[]>(
          'SELECT id, generic_name, strength, unit, reorder_level FROM medicines WHERE id = ? AND is_active = 1',
          [line.medicineId]
        )
        if (medRows.length === 0) {
          throw new DomainError('MEDICINE_NOT_FOUND', `Medicine #${line.medicineId} not found or inactive.`, 404)
        }
        const med = medRows[0]
        const medLabel = `${med.generic_name} ${med.strength}`

        // Duplicate-claim cooldown check (default 25 days)
        if (actor.sourceMode !== 'OFFLINE_SYNCED') {
          const [recentClaims] = await conn.query<RowDataPacket[]>(
            `SELECT tx_ref, quantity_dispensed, created_at
             FROM dispensing_transactions
             WHERE resident_id = ? AND medicine_id = ?
               AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
             ORDER BY created_at DESC LIMIT 1`,
            [input.residentId, line.medicineId, CONFIG.dispenseCooldownDays]
          )
          if (recentClaims.length > 0 && !input.overrideCooldown) {
            throw new DomainError(
              'COOLDOWN_ACTIVE',
              `${resident.full_name} already claimed ${medLabel} on ${String(recentClaims[0].created_at).slice(0, 10)} (${recentClaims[0].tx_ref}) within the ${CONFIG.dispenseCooldownDays}-day cooldown window. Authorized override + reason required.`,
              409,
              {
                medicineId: line.medicineId,
                medicineName: medLabel,
                lastClaimRef: recentClaims[0].tx_ref,
                lastClaimDate: recentClaims[0].created_at,
                cooldownDays: CONFIG.dispenseCooldownDays,
              }
            )
          }
          if (recentClaims.length > 0 && input.overrideCooldown && (!input.overrideReason || input.overrideReason.trim().length < 4)) {
            throw new DomainError('OVERRIDE_REASON_REQUIRED', 'Please enter a clinical/pharmacist reason to override the duplicate-claim cooldown.')
          }
        }

        // Strict FEFO lock: unexpired (`expiry_date > CURDATE()`), `quantity_available > 0`, ordered by earliest `expiry_date ASC`
        let [batches] = await conn.query<RowDataPacket[]>(
          `SELECT id, batch_number, expiry_date, quantity_available, status
           FROM medicine_batches
           WHERE medicine_id = ? AND unit_id = ? AND expiry_date > CURDATE() AND quantity_available > 0
           ORDER BY expiry_date ASC, id ASC FOR UPDATE`,
          [line.medicineId, unitId]
        )

        // If Rolling Botika unit has no separate batch rows loaded yet, fall back cleanly only if unitId === 'central'
        const totalAvail = batches.reduce((sum, b) => sum + Number(b.quantity_available), 0)

        if (totalAvail < line.quantity && !input.allowPartialReconciliation) {
          // Check if there are expired batches so error message explicitly informs pharmacist why FEFO blocked them
          const [expRows] = await conn.query<RowDataPacket[]>(
            `SELECT COALESCE(SUM(quantity_available), 0) AS expired_qty
             FROM medicine_batches
             WHERE medicine_id = ? AND unit_id = ? AND expiry_date <= CURDATE() AND quantity_available > 0`,
            [line.medicineId, unitId]
          )
          const expiredQty = Number(expRows[0]?.expired_qty ?? 0)
          const expNote = expiredQty > 0 ? ` (${expiredQty} expired ${med.unit} quarantined and excluded by FEFO)` : ''
          throw new DomainError(
            'INSUFFICIENT_STOCK',
            `Insufficient unexpired FEFO stock for ${medLabel} at ${unitId}: requested ${line.quantity}, available ${totalAvail}${expNote}.`
          )
        }

        let remainingToDispense = Math.min(line.quantity, totalAvail)
        const allocatedQty = remainingToDispense

        for (const b of batches) {
          if (remainingToDispense <= 0) break
          const before = Number(b.quantity_available)
          const deduct = Math.min(before, remainingToDispense)
          const after = before - deduct
          const expDate = String(b.expiry_date).slice(0, 10)
          const nextStatus = computeBatchStatus(expDate, after)

          await conn.execute(
            'UPDATE medicine_batches SET quantity_available = ?, status = ?, row_version = row_version + 1 WHERE id = ?',
            [after, nextStatus, b.id]
          )

          const itemIdemp = `${baseIdemp}:${allocIdx}`
          const ledgerId = crypto.randomUUID()

          await conn.execute(
            `INSERT INTO dispensing_transactions
             (tx_ref, resident_id, medicine_id, batch_id, quantity_dispensed, prescribed_by, dispensed_by_user_id,
              dispensed_by_name, unit_id, barangay_location, notes, override_cooldown, override_reason, source_mode, idempotency_key)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              txRef,
              input.residentId,
              line.medicineId,
              b.id,
              deduct,
              input.prescribedBy || null,
              actor.userId,
              actor.fullName,
              unitId,
              input.barangayLocation || String(resident.barangay),
              input.notes || null,
              input.overrideCooldown ? 1 : 0,
              input.overrideReason || null,
              actor.sourceMode || 'ONLINE',
              itemIdemp,
            ]
          )

          await conn.execute(
            `INSERT INTO inventory_ledger
             (ledger_id, medicine_id, batch_id, action_type, quantity_delta, balance_before, balance_after,
              reference_type, reference_id, reason_notes, performed_by_user_id, performed_by_name, performed_by_role,
              source_mode, client_device_id, idempotency_key)
             VALUES (?, ?, ?, 'DISPENSE_OUT', ?, ?, ?, 'DISPENSING_TX', ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              ledgerId,
              line.medicineId,
              b.id,
              -deduct,
              before,
              after,
              txRef,
              input.overrideCooldown
                ? `FEFO dispense to ${resident.full_name} (Cooldown override: ${input.overrideReason})`
                : `FEFO dispense to ${resident.full_name} (${unitId})`,
              actor.userId,
              actor.fullName,
              actor.role,
              actor.sourceMode || 'ONLINE',
              actor.clientDeviceId || null,
              crypto.createHash('md5').update(itemIdemp).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'),
            ]
          )

          receipts.push({
            ledgerId,
            medicineId: line.medicineId,
            medicineName: medLabel,
            batchId: Number(b.id),
            batchNumber: String(b.batch_number),
            expiryDate: expDate,
            quantityDelta: -deduct,
            balanceBefore: before,
            balanceAfter: after,
          })

          if (nextStatus === 'NEAR_EXPIRY') {
            nearExpiryAlerts.push({ medicineName: medLabel, batchNumber: String(b.batch_number), expiryDate: expDate })
          }

          remainingToDispense -= deduct
          allocIdx++
        }

        if (allocatedQty < line.quantity) {
          shortfalls.push({
            medicineId: line.medicineId,
            medicineName: medLabel,
            requestedQty: line.quantity,
            allocatedQty,
            shortfallQty: line.quantity - allocatedQty,
          })
        }

        // Post-dispense total valid stock check for low-stock alert
        const [remRows] = await conn.query<RowDataPacket[]>(
          `SELECT COALESCE(SUM(quantity_available), 0) AS rem
           FROM medicine_batches
           WHERE medicine_id = ? AND expiry_date > CURDATE() AND status IN ('ACTIVE','NEAR_EXPIRY')`,
          [line.medicineId]
        )
        const remainingAllUnits = Number(remRows[0]?.rem ?? 0)
        if (remainingAllUnits <= Number(med.reorder_level)) {
          lowStockAlerts.push({
            medicineName: medLabel,
            remaining: remainingAllUnits,
            reorderLevel: Number(med.reorder_level),
            unit: String(med.unit),
          })
        }
      }

      return {
        alreadyProcessed: false,
        txRef,
        residentName: String(resident.full_name),
        receipts,
        shortfalls,
        lowStockAlerts,
        nearExpiryAlerts,
      }
    })

    await cacheService.invalidatePrefix('public:medicines')

    if (!outcome.alreadyProcessed && outcome.receipts.length > 0) {
      const summary = outcome.receipts
        .map((r) => `${r.quantityDelta} ${r.medicineName} [Batch ${r.batchNumber}: ${r.balanceBefore}→${r.balanceAfter}]`)
        .join('; ')

      await notificationService.dispatch({
        roleTargets: ['ADMIN', 'PHARMACIST'],
        category: 'STOCK_MOVEMENT',
        title: `FEFO Dispense ${outcome.txRef} (${outcome.residentName})`,
        body: `${summary} dispensed by ${actor.fullName}.`,
        actionUrl: '/#dispensing',
        metadata: { txRef: outcome.txRef, receipts: outcome.receipts },
      })

      for (const ls of outcome.lowStockAlerts) {
        await notificationService.dispatch({
          roleTargets: ['ADMIN', 'PHARMACIST'],
          category: 'LOW_STOCK',
          title: `Low Stock Threshold Breached: ${ls.medicineName}`,
          body: `Remaining unexpired stock is ${ls.remaining} ${ls.unit} (reorder level: ${ls.reorderLevel}).`,
          actionUrl: '/#inventory',
        })
      }

      for (const ne of outcome.nearExpiryAlerts) {
        await notificationService.dispatch({
          roleTargets: ['ADMIN', 'PHARMACIST'],
          category: 'NEAR_EXPIRY',
          title: `FEFO Near-Expiry Batch Active: ${ne.medicineName}`,
          body: `Batch #${ne.batchNumber} expires on ${ne.expiryDate} (≤90 days). Prioritize FEFO dispensing.`,
          actionUrl: '/#inventory',
        })
      }
    }

    return outcome
  }

  async getRecentLedger(filters: {
    medicineId?: number
    actionType?: string
    sourceMode?: string
    fromDate?: string
    toDate?: string
    search?: string
    limit?: number
    offset?: number
  }) {
    const clauses: string[] = ['1=1']
    const params: unknown[] = []

    if (filters.medicineId) {
      clauses.push('l.medicine_id = ?')
      params.push(filters.medicineId)
    }
    if (filters.actionType) {
      clauses.push('l.action_type = ?')
      params.push(filters.actionType)
    }
    if (filters.sourceMode) {
      clauses.push('l.source_mode = ?')
      params.push(filters.sourceMode)
    }
    if (filters.fromDate) {
      clauses.push('DATE(l.created_at) >= ?')
      params.push(filters.fromDate)
    }
    if (filters.toDate) {
      clauses.push('DATE(l.created_at) <= ?')
      params.push(filters.toDate)
    }
    if (filters.search) {
      clauses.push('(m.generic_name LIKE ? OR b.batch_number LIKE ? OR l.reference_id LIKE ? OR l.performed_by_name LIKE ? OR l.reason_notes LIKE ?)')
      const s = `%${filters.search}%`
      params.push(s, s, s, s, s)
    }

    const limit = Math.min(500, Math.max(1, filters.limit || 100))
    const offset = Math.max(0, filters.offset || 0)

    const countRows = await queryRows<(RowDataPacket & { cnt: number })[]>(
      `SELECT COUNT(*) AS cnt
       FROM inventory_ledger l
       JOIN medicines m ON m.id = l.medicine_id
       JOIN medicine_batches b ON b.id = l.batch_id
       WHERE ${clauses.join(' AND ')}`,
      params
    )

    const rows = await queryRows<RowDataPacket[]>(
      `SELECT l.*,
              m.generic_name, m.brand_name, m.strength, m.dosage_form, m.unit,
              b.batch_number, b.expiry_date, b.unit_id, b.storage_location
       FROM inventory_ledger l
       JOIN medicines m ON m.id = l.medicine_id
       JOIN medicine_batches b ON b.id = l.batch_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY l.created_at DESC, l.ledger_id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )

    return {
      total: Number(countRows[0]?.cnt ?? 0),
      limit,
      offset,
      items: rows,
    }
  }
}

export const inventoryService = new InventoryService()
