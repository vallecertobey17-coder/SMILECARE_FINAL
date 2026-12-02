import crypto from 'node:crypto'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows } from '../db.js'
import { sha256Hex, writeSecurityAudit, type AuthUser } from '../middleware/auth.js'
import { DomainError, inventoryService } from './inventoryService.js'
import { notificationService } from './notificationService.js'

export interface SyncMutationItem {
  idempotency_key: string
  entity_type: 'DISPENSING' | 'STOCK_IN' | 'RESIDENT' | 'CONSULTATION' | 'VACCINATION' | 'QUEUE' | 'MEDICINE'
  entity_id: string
  base_version?: number
  operation_type: 'DELTA_DISPENSE' | 'DELTA_STOCK_IN' | 'CREATE' | 'UPDATE'
  payload: Record<string, unknown>
  payload_sha256: string
  client_timestamp: string
  device_id: string
  user_id?: number
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']'
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return '{' + keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',') + '}'
}

export class SyncService {
  async processBatch(items: SyncMutationItem[], currentUser: AuthUser, ipAddress?: string) {
    // Re-verify live active status and authoritative role from MySQL at sync time
    const liveUsers = await queryRows<(RowDataPacket & { id: number; is_active: number; role: string; full_name: string })[]>(
      'SELECT id, is_active, role, full_name FROM users WHERE id = ? LIMIT 1',
      [currentUser.id]
    )
    if (liveUsers.length === 0 || !liveUsers[0].is_active) {
      await writeSecurityAudit({
        userId: currentUser.id,
        actorName: currentUser.fullName,
        actorRole: currentUser.role,
        eventType: 'ACCOUNT_REVOKED_SYNC_BLOCKED',
        resourceType: 'sync_batch',
        ipAddress,
        details: 'Revoked/inactive account attempted to push offline sync batch.',
      })
      throw new DomainError('ACCOUNT_REVOKED_OFFLINE', 'Sync rejected: your staff account has been deactivated.', 403)
    }

    const liveRole = liveUsers[0].role as AuthUser['role']
    const results: Record<string, unknown>[] = []

    for (const item of items) {
      // 1. Check idempotency key first so retries are 100% deduplicated
      const existing = await queryRows<(RowDataPacket & { response_json: string })[]>(
        'SELECT response_json FROM processed_sync_keys WHERE idempotency_key = ? LIMIT 1',
        [item.idempotency_key]
      )
      if (existing.length > 0) {
        const parsed = typeof existing[0].response_json === 'string'
          ? JSON.parse(existing[0].response_json)
          : existing[0].response_json
        results.push({ ...parsed, idempotency_key: item.idempotency_key, deduplicated: true })
        continue
      }

      // 2. Verify SHA-256 payload authenticity
      const expectedCanonicalHash = sha256Hex(canonicalJson(item.payload))
      const expectedRawHash = sha256Hex(JSON.stringify(item.payload))
      if (item.payload_sha256 !== expectedCanonicalHash && item.payload_sha256 !== expectedRawHash) {
        await writeSecurityAudit({
          userId: currentUser.id,
          actorName: currentUser.fullName,
          actorRole: liveRole,
          eventType: 'SYNC_PAYLOAD_HASH_MISMATCH',
          resourceType: item.entity_type,
          resourceId: item.entity_id,
          ipAddress,
          details: `SHA-256 mismatch on idempotency_key ${item.idempotency_key}`,
        })
        results.push({
          idempotency_key: item.idempotency_key,
          status: 'FAILED',
          statusCode: 400,
          error: 'PAYLOAD_HASH_MISMATCH',
          message: 'Payload SHA-256 integrity check failed.',
        })
        continue
      }

      try {
        const resItem = await this.executeSingleMutation(item, { ...currentUser, role: liveRole })
        await execSql(
          'INSERT INTO processed_sync_keys (idempotency_key, user_id, entity_type, operation_type, response_json) VALUES (?, ?, ?, ?, ?)',
          [item.idempotency_key, currentUser.id, item.entity_type, item.operation_type, JSON.stringify(resItem)]
        )
        results.push(resItem)
      } catch (err: unknown) {
        if (err instanceof DomainError) {
          results.push({
            idempotency_key: item.idempotency_key,
            status: 'FAILED',
            statusCode: err.statusCode,
            error: err.code,
            message: err.message,
          })
        } else {
          results.push({
            idempotency_key: item.idempotency_key,
            status: 'FAILED',
            statusCode: 500,
            error: 'SYNC_EXECUTION_ERROR',
            message: err instanceof Error ? err.message : 'Unexpected sync error',
          })
        }
      }
    }

    return results
  }

  private async executeSingleMutation(item: SyncMutationItem, user: AuthUser): Promise<Record<string, unknown>> {
    // Role enforcement at sync time
    if (item.operation_type === 'DELTA_DISPENSE') {
      if (!['ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'].includes(user.role)) {
        throw new DomainError('FORBIDDEN_ROLE', `Role ${user.role} cannot sync medicine dispensings.`, 403)
      }
      const p = item.payload as {
        residentId: number
        lines: { medicineId: number; quantity: number }[]
        unitId?: string
        barangayLocation?: string
        prescribedBy?: string
        notes?: string
      }

      const out = await inventoryService.dispenseFefo(
        {
          residentId: Number(p.residentId),
          lines: p.lines.map((l) => ({ medicineId: Number(l.medicineId), quantity: Math.abs(Number(l.quantity)) })),
          unitId: p.unitId || 'central',
          barangayLocation: p.barangayLocation || 'Rolling Botika Field Sync',
          prescribedBy: p.prescribedBy,
          notes: p.notes,
          idempotencyKey: item.idempotency_key,
          allowPartialReconciliation: true,
        },
        {
          userId: user.id,
          fullName: user.fullName,
          role: user.role,
          sourceMode: 'OFFLINE_SYNCED',
          clientDeviceId: item.device_id,
        }
      )

      if (out.shortfalls.length > 0) {
        const conflictId = crypto.randomUUID()
        await execSql(
          `INSERT INTO sync_conflicts
           (conflict_id, idempotency_key, entity_type, entity_id, conflict_reason, server_snapshot_json, incoming_payload_json, submitted_by_user_id, submitted_by_name, device_id, status)
           VALUES (?, ?, 'DISPENSING', ?, 'STOCK_RECONCILIATION_REQUIRED', ?, ?, ?, ?, ?, 'OPEN')`,
          [
            conflictId,
            item.idempotency_key,
            String(out.txRef),
            JSON.stringify({ receiptsApplied: out.receipts, shortfalls: out.shortfalls }),
            JSON.stringify(item.payload),
            user.id,
            user.fullName,
            item.device_id,
          ]
        )
        await notificationService.dispatch({
          roleTargets: ['ADMIN', 'PHARMACIST'],
          category: 'SYNC_CONFLICT',
          title: 'Offline Stock Reconciliation Required',
          body: `Offline dispense from device ${item.device_id} exceeded remaining shelf stock (${out.shortfalls.map((s) => `${s.medicineName} short by ${s.shortfallQty}`).join(', ')}).`,
          actionUrl: '/#sync-conflicts',
          metadata: { conflictId, shortfalls: out.shortfalls },
        })
        return {
          idempotency_key: item.idempotency_key,
          status: 'CONFLICT',
          statusCode: 409,
          conflict_reason: 'STOCK_RECONCILIATION_REQUIRED',
          conflict_id: conflictId,
          txRef: out.txRef,
          receipts: out.receipts,
          shortfalls: out.shortfalls,
        }
      }

      return {
        idempotency_key: item.idempotency_key,
        status: 'SYNCED',
        statusCode: 200,
        txRef: out.txRef,
        receipts: out.receipts,
      }
    }

    if (item.operation_type === 'DELTA_STOCK_IN') {
      if (!['ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'].includes(user.role)) {
        throw new DomainError('FORBIDDEN_ROLE', `Role ${user.role} cannot sync stock additions.`, 403)
      }
      const p = item.payload as {
        medicineId: number
        batchNumber: string
        expiryDate: string
        quantity: number
        supplierSource?: string
        storageLocation?: string
        unitId?: string
        reasonNotes?: string
      }
      const out = await inventoryService.stockIn(
        {
          medicineId: Number(p.medicineId),
          batchNumber: String(p.batchNumber),
          expiryDate: String(p.expiryDate),
          quantity: Math.abs(Number(p.quantity)),
          supplierSource: p.supplierSource,
          storageLocation: p.storageLocation,
          unitId: p.unitId,
          reasonNotes: p.reasonNotes,
          idempotencyKey: item.idempotency_key,
        },
        {
          userId: user.id,
          fullName: user.fullName,
          role: user.role,
          sourceMode: 'OFFLINE_SYNCED',
          clientDeviceId: item.device_id,
        }
      )
      return {
        idempotency_key: item.idempotency_key,
        status: 'SYNCED',
        statusCode: 200,
        ledgerId: out.ledgerId,
        balanceAfter: out.balanceAfter,
      }
    }

    if (item.operation_type === 'UPDATE' && item.entity_type === 'RESIDENT') {
      if (!['ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF', 'RESIDENT'].includes(user.role)) {
        throw new DomainError('FORBIDDEN_ROLE', 'Not permitted to update resident.', 403)
      }
      const targetId = Number(item.entity_id)
      if (user.role === 'RESIDENT' && user.residentId !== targetId) {
        throw new DomainError('IDOR_FORBIDDEN', 'Cannot modify another resident record.', 403)
      }
      const baseVersion = Number(item.base_version ?? 1)
      const p = item.payload as {
        fullName?: string
        barangay?: string
        contactNumber?: string
        address?: string
      }

      const upd = await execSql(
        `UPDATE residents
         SET full_name = COALESCE(?, full_name),
             barangay = COALESCE(?, barangay),
             contact_number = COALESCE(?, contact_number),
             address = COALESCE(?, address),
             row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
        [p.fullName ?? null, p.barangay ?? null, p.contactNumber ?? null, p.address ?? null, targetId, baseVersion]
      )

      if (upd.affectedRows === 0) {
        return await this.recordOccConflict('RESIDENT', String(targetId), 'residents', targetId, item, user)
      }
      return { idempotency_key: item.idempotency_key, status: 'SYNCED', statusCode: 200, newVersion: baseVersion + 1 }
    }

    if (item.operation_type === 'UPDATE' && item.entity_type === 'MEDICINE') {
      if (!['ADMIN', 'PHARMACIST'].includes(user.role)) {
        throw new DomainError('FORBIDDEN_ROLE', 'Not permitted to update medicine metadata.', 403)
      }
      const targetId = Number(item.entity_id)
      const baseVersion = Number(item.base_version ?? 1)
      const p = item.payload as {
        genericName?: string
        reorderLevel?: number
        purpose?: string
        usageGuidance?: string
      }

      const upd = await execSql(
        `UPDATE medicines
         SET generic_name = COALESCE(?, generic_name),
             reorder_level = COALESCE(?, reorder_level),
             purpose = COALESCE(?, purpose),
             usage_guidance = COALESCE(?, usage_guidance),
             row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
        [p.genericName ?? null, p.reorderLevel ?? null, p.purpose ?? null, p.usageGuidance ?? null, targetId, baseVersion]
      )
      if (upd.affectedRows === 0) {
        return await this.recordOccConflict('MEDICINE', String(targetId), 'medicines', targetId, item, user)
      }
      return { idempotency_key: item.idempotency_key, status: 'SYNCED', statusCode: 200, newVersion: baseVersion + 1 }
    }

    if (item.operation_type === 'CREATE' && item.entity_type === 'CONSULTATION') {
      if (!['ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'].includes(user.role)) {
        throw new DomainError('FORBIDDEN_ROLE', 'Role cannot create consultations.', 403)
      }
      const p = item.payload as Record<string, unknown>
      const ins = await execSql(
        `INSERT INTO consultations
         (resident_id, consultation_type, consultation_date, barangay, provider_name, recorded_by_user_id,
          bp_systolic, bp_diastolic, blood_sugar_mgdl, chief_complaint, assessment, recommendation, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(p.residentId),
          String(p.consultationType || 'Free Consultation'),
          String(p.consultationDate || new Date().toISOString().slice(0, 10)),
          String(p.barangay || 'San Juan'),
          String(p.providerName || user.fullName),
          user.id,
          p.bpSystolic ? Number(p.bpSystolic) : null,
          p.bpDiastolic ? Number(p.bpDiastolic) : null,
          p.bloodSugarMgdl ? Number(p.bloodSugarMgdl) : null,
          p.chiefComplaint ? String(p.chiefComplaint) : null,
          String(p.assessment || 'Recorded offline'),
          p.recommendation ? String(p.recommendation) : null,
          item.idempotency_key,
        ]
      )
      return { idempotency_key: item.idempotency_key, status: 'SYNCED', statusCode: 201, createdId: ins.insertId }
    }

    if (item.operation_type === 'CREATE' && item.entity_type === 'VACCINATION') {
      if (!['ADMIN', 'DOCTOR'].includes(user.role)) {
        throw new DomainError('FORBIDDEN_ROLE', 'Role cannot create vaccinations.', 403)
      }
      const p = item.payload as Record<string, unknown>
      const ins = await execSql(
        `INSERT INTO vaccinations
         (resident_id, vaccine_name, dose_number, lot_number, site, vaccination_date, next_due_date, barangay, administered_by, recorded_by_user_id, notes, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(p.residentId),
          String(p.vaccineName),
          String(p.doseNumber || 'Dose 1'),
          String(p.lotNumber || 'LOT-OFFLINE'),
          p.site ? String(p.site) : 'Left deltoid',
          String(p.vaccinationDate || new Date().toISOString().slice(0, 10)),
          p.nextDueDate ? String(p.nextDueDate) : null,
          String(p.barangay || 'San Juan'),
          String(p.administeredBy || user.fullName),
          user.id,
          p.notes ? String(p.notes) : null,
          item.idempotency_key,
        ]
      )
      return { idempotency_key: item.idempotency_key, status: 'SYNCED', statusCode: 201, createdId: ins.insertId }
    }

    if (item.operation_type === 'CREATE' && item.entity_type === 'QUEUE') {
      const p = item.payload as Record<string, unknown>
      const queueDate = String(p.queueDate || new Date().toISOString().slice(0, 10))
      const unitId = String(p.unitId || 'unit-sj')
      const [maxRows] = await queryRows<(RowDataPacket & { m: number })[]>([
        'SELECT COALESCE(MAX(sort_order), 0) AS m FROM epila_tickets WHERE unit_id = ? AND queue_date = ?',
      ].join(' '), [unitId, queueDate])
      const nextSort = Number(maxRows[0]?.m ?? 0) + 1
      const ticketNumber = String(p.ticketNumber || `Q-${String(nextSort).padStart(3, '0')}`)
      const ins = await execSql(
        `INSERT INTO epila_tickets
         (ticket_number, resident_id, resident_name, unit_id, unit_name, barangay, purpose, lane, priority_lane, status, sort_order, queue_date, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?, ?)`,
        [
          ticketNumber,
          p.residentId ? Number(p.residentId) : user.residentId,
          String(p.residentName || user.fullName),
          unitId,
          String(p.unitName || 'Rolling Botika'),
          String(p.barangay || 'San Juan'),
          String(p.purpose || 'Free Consultation'),
          String(p.lane || 'Consultation'),
          String(p.priorityLane || 'NONE'),
          nextSort,
          queueDate,
          item.idempotency_key,
        ]
      )
      return { idempotency_key: item.idempotency_key, status: 'SYNCED', statusCode: 201, createdId: ins.insertId, ticketNumber }
    }

    throw new DomainError('UNSUPPORTED_SYNC_OP', `Unsupported sync operation ${item.operation_type} on ${item.entity_type}.`)
  }

  private async recordOccConflict(
    entityType: string,
    entityId: string,
    tableName: 'residents' | 'medicines',
    numericId: number,
    item: SyncMutationItem,
    user: AuthUser
  ) {
    const serverRows = await queryRows<RowDataPacket[]>(`SELECT * FROM ${tableName} WHERE id = ? LIMIT 1`, [numericId])
    const snapshot = serverRows[0] || { deleted: true }
    const conflictId = crypto.randomUUID()

    await execSql(
      `INSERT INTO sync_conflicts
       (conflict_id, idempotency_key, entity_type, entity_id, conflict_reason, server_snapshot_json, incoming_payload_json, submitted_by_user_id, submitted_by_name, device_id, status)
       VALUES (?, ?, ?, ?, 'ROW_VERSION_MISMATCH', ?, ?, ?, ?, ?, 'OPEN')`,
      [
        conflictId,
        item.idempotency_key,
        entityType,
        entityId,
        JSON.stringify(snapshot),
        JSON.stringify(item.payload),
        user.id,
        user.fullName,
        item.device_id,
      ]
    )

    await notificationService.dispatch({
      roleTargets: ['ADMIN'],
      category: 'SYNC_CONFLICT',
      title: `Sync Conflict Detected (${entityType} #${entityId})`,
      body: `Offline edit from ${user.fullName} (base v${item.base_version}) conflicted with newer server row v${snapshot.row_version ?? 'N/A'}.`,
      actionUrl: '/#sync-conflicts',
      metadata: { conflictId, entityType, entityId },
    })

    return {
      idempotency_key: item.idempotency_key,
      status: 'CONFLICT',
      statusCode: 409,
      conflict_reason: 'ROW_VERSION_MISMATCH',
      conflict_id: conflictId,
      server_snapshot: snapshot,
    }
  }

  async resolveConflict(
    conflictId: string,
    resolution: {
      action: 'KEEP_SERVER' | 'APPLY_INCOMING' | 'MANUAL_MERGE'
      mergedPayload?: Record<string, unknown>
      notes?: string
    },
    adminUser: AuthUser
  ) {
    const rows = await queryRows<RowDataPacket[]>('SELECT * FROM sync_conflicts WHERE conflict_id = ? LIMIT 1', [conflictId])
    if (rows.length === 0) {
      throw new DomainError('CONFLICT_NOT_FOUND', 'Sync conflict record not found.', 404)
    }
    const c = rows[0]
    if (c.status !== 'OPEN') {
      throw new DomainError('CONFLICT_ALREADY_RESOLVED', 'This sync conflict has already been resolved.')
    }

    const incoming = typeof c.incoming_payload_json === 'string' ? JSON.parse(c.incoming_payload_json) : c.incoming_payload_json
    const payloadToApply = resolution.action === 'MANUAL_MERGE' ? (resolution.mergedPayload || incoming) : incoming

    if (resolution.action === 'APPLY_INCOMING' || resolution.action === 'MANUAL_MERGE') {
      if (c.entity_type === 'RESIDENT') {
        await execSql(
          `UPDATE residents
           SET full_name = COALESCE(?, full_name),
               barangay = COALESCE(?, barangay),
               contact_number = COALESCE(?, contact_number),
               address = COALESCE(?, address),
               row_version = row_version + 1
           WHERE id = ?`,
          [
            payloadToApply.fullName ?? payloadToApply.full_name ?? null,
            payloadToApply.barangay ?? null,
            payloadToApply.contactNumber ?? payloadToApply.contact_number ?? null,
            payloadToApply.address ?? null,
            Number(c.entity_id),
          ]
        )
      } else if (c.entity_type === 'MEDICINE') {
        await execSql(
          `UPDATE medicines
           SET generic_name = COALESCE(?, generic_name),
               reorder_level = COALESCE(?, reorder_level),
               purpose = COALESCE(?, purpose),
               usage_guidance = COALESCE(?, usage_guidance),
               row_version = row_version + 1
           WHERE id = ?`,
          [
            payloadToApply.genericName ?? payloadToApply.generic_name ?? null,
            payloadToApply.reorderLevel ?? payloadToApply.reorder_level ?? null,
            payloadToApply.purpose ?? null,
            payloadToApply.usageGuidance ?? payloadToApply.usage_guidance ?? null,
            Number(c.entity_id),
          ]
        )
      }
    }

    const nextStatus =
      resolution.action === 'KEEP_SERVER'
        ? 'RESOLVED_KEEP_SERVER'
        : resolution.action === 'APPLY_INCOMING'
          ? 'RESOLVED_APPLY_INCOMING'
          : 'RESOLVED_MERGED'

    await execSql(
      `UPDATE sync_conflicts
       SET status = ?, resolution_notes = ?, resolved_by = ?, resolved_at = UTC_TIMESTAMP()
       WHERE conflict_id = ?`,
      [nextStatus, resolution.notes || `Resolved via ${resolution.action}`, adminUser.id, conflictId]
    )

    await writeSecurityAudit({
      userId: adminUser.id,
      actorName: adminUser.fullName,
      actorRole: adminUser.role,
      eventType: 'SYNC_CONFLICT_RESOLVED',
      resourceType: String(c.entity_type),
      resourceId: String(c.entity_id),
      details: `Conflict ${conflictId} resolved as ${nextStatus}`,
    })

    return { conflictId, status: nextStatus }
  }
}

export const syncService = new SyncService()
