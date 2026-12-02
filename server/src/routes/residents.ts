import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows, withTransaction } from '../db.js'
import {
  requireAuth,
  requireRole,
  requireSelfResidentOrRoles,
  signQrToken,
  verifySignedOrPlainQr,
  writeSecurityAudit,
} from '../middleware/auth.js'
import { notificationService } from '../services/notificationService.js'

export const residentsRouter = Router()

residentsRouter.use(requireAuth)

// Staff masterlist view: ADMIN (CRUD), DOCTOR (R), PHARMACIST (CR), ROLLING_BOTIKA_STAFF (CR)
residentsRouter.get('/', requireRole('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'), async (req, res) => {
  const search = String(req.query.search || '').trim()
  const barangay = String(req.query.barangay || '').trim()
  const status = String(req.query.status || '').trim()
  const walkin = String(req.query.walkin || '').trim()
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)))
  const offset = Math.max(0, Number(req.query.offset || 0))

  const clauses = ['1=1']
  const params: unknown[] = []

  if (barangay) {
    clauses.push('barangay = ?')
    params.push(barangay)
  }
  if (status) {
    clauses.push('verification_status = ?')
    params.push(status)
  }
  if (walkin === 'true' || walkin === '1') {
    clauses.push('is_walkin = 1')
  }
  if (search) {
    clauses.push('(full_name LIKE ? OR qr_code_id LIKE ? OR email LIKE ? OR contact_number LIKE ?)')
    const like = `%${search}%`
    params.push(like, like, like, like)
  }

  const countRows = await queryRows<(RowDataPacket & { cnt: number })[]>(
    `SELECT COUNT(*) AS cnt FROM residents WHERE ${clauses.join(' AND ')}`,
    params
  )

  const rows = await queryRows<RowDataPacket[]>(
    `SELECT r.id, r.qr_code_id, r.full_name, r.email, r.barangay, r.birthdate, r.sex, r.contact_number, r.address,
            r.senior_pwd_pregnant, r.verification_status, r.remarks, r.id_document_name, r.is_walkin, r.registered_date,
            r.row_version, r.created_at,
            (SELECT u.id FROM users u WHERE u.resident_id = r.id LIMIT 1) AS account_user_id,
            (SELECT u.locked_at FROM users u WHERE u.resident_id = r.id LIMIT 1) AS account_locked_at,
            (SELECT u.locked_reason FROM users u WHERE u.resident_id = r.id LIMIT 1) AS account_locked_reason
     FROM residents r
     WHERE ${clauses.map((c) => c.replace(/\b(barangay|verification_status|is_walkin|full_name|qr_code_id|email|contact_number)\b/g, 'r.$1')).join(' AND ')}
     ORDER BY r.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  )

  res.json({
    total: Number(countRows[0]?.cnt ?? 0),
    limit,
    offset,
    items: rows.map((r) => ({
      ...r,
      signedQrPayload: signQrToken(String(r.qr_code_id), Number(r.id)),
    })),
  })
})

// Optical / Handheld QR Lookup for MHO Staff
residentsRouter.get('/lookup/qr', requireRole('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'), async (req, res) => {
  const code = String(req.query.code || '').trim()
  if (!code) {
    res.status(400).json({ error: 'MISSING_QR_CODE', message: 'Provide a QR payload or Health ID.' })
    return
  }

  const { qrCodeId, signatureValid } = verifySignedOrPlainQr(code)
  const rows = await queryRows<RowDataPacket[]>(
    `SELECT * FROM residents WHERE qr_code_id = ? OR full_name = ? LIMIT 1`,
    [qrCodeId, qrCodeId]
  )
  if (rows.length === 0) {
    res.status(404).json({ error: 'RESIDENT_NOT_FOUND', message: `No resident found matching QR/Health ID "${qrCodeId}".` })
    return
  }

  const resident = rows[0]
  const [recentDispensings, recentConsults] = await Promise.all([
    queryRows<RowDataPacket[]>(
      `SELECT d.tx_ref, d.quantity_dispensed, d.barangay_location, d.created_at, m.generic_name, m.strength, m.unit
       FROM dispensing_transactions d
       JOIN medicines m ON m.id = d.medicine_id
       WHERE d.resident_id = ?
       ORDER BY d.created_at DESC LIMIT 10`,
      [resident.id]
    ),
    queryRows<RowDataPacket[]>(
      `SELECT id, consultation_type, consultation_date, bp_systolic, bp_diastolic, blood_sugar_mgdl, assessment, provider_name
       FROM consultations
       WHERE resident_id = ?
       ORDER BY consultation_date DESC LIMIT 5`,
      [resident.id]
    ),
  ])

  res.json({
    resident: {
      ...resident,
      signedQrPayload: signQrToken(String(resident.qr_code_id), Number(resident.id)),
    },
    signatureValid,
    recentDispensings,
    recentConsults,
  })
})

// Walk-in / Staff Resident Registration: ADMIN, PHARMACIST, ROLLING_BOTIKA_STAFF
residentsRouter.post('/', requireRole('ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'), async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(160),
    barangay: z.string().min(2).max(80),
    birthdate: z.string().optional(),
    sex: z.string().max(16).optional(),
    contactNumber: z.string().max(40).optional(),
    address: z.string().max(255).optional(),
    email: z.string().email().optional().or(z.literal('')),
    seniorPwdPregnant: z.enum(['NONE', 'SENIOR', 'PWD', 'PREGNANT']).optional(),
    isWalkin: z.boolean().optional(),
    autoApprove: z.boolean().optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid resident fields.' })
    return
  }

  const d = parsed.data
  const year = new Date().getUTCFullYear()
  const verStatus = d.autoApprove || req.user!.role === 'ADMIN' || d.isWalkin ? 'APPROVED' : 'PENDING'

  const created = await withTransaction(async (conn) => {
    const [maxRows] = await conn.query<RowDataPacket[]>('SELECT COALESCE(MAX(id), 0) AS max_id FROM residents FOR UPDATE')
    const seq = 18500 + Number(maxRows[0]?.max_id ?? 0) + 1
    const qrCodeId = `SC-TAY-${year}-${String(seq).padStart(6, '0')}`

    const [ins] = await conn.execute(
      `INSERT INTO residents
       (qr_code_id, full_name, email, barangay, birthdate, sex, contact_number, address, senior_pwd_pregnant,
        verification_status, is_walkin, privacy_consent_at, registered_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), CURDATE())`,
      [
        qrCodeId,
        d.fullName.trim(),
        d.email ? d.email.trim().toLowerCase() : null,
        d.barangay,
        d.birthdate || null,
        d.sex || null,
        d.contactNumber || null,
        d.address || null,
        d.seniorPwdPregnant || 'NONE',
        verStatus,
        d.isWalkin ? 1 : 0,
      ]
    )
    const newId = (ins as { insertId: number }).insertId
    const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM residents WHERE id = ?', [newId])
    return rows[0]
  })

  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: 'CREATE',
    resourceType: 'resident',
    resourceId: String(created.id),
    ipAddress: req.ip,
    details: `Registered resident ${created.full_name} (${created.qr_code_id})`,
  })

  res.status(201).json({
    resident: {
      ...created,
      signedQrPayload: signQrToken(String(created.qr_code_id), Number(created.id)),
    },
  })
})

// Single Resident Profile & History (Strict IDOR protection for RESIDENT role)
residentsRouter.get(
  '/:id',
  requireSelfResidentOrRoles('ADMIN', 'DOCTOR', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const targetId = Number(req.params.id)
    const rows = await queryRows<RowDataPacket[]>('SELECT * FROM residents WHERE id = ? LIMIT 1', [targetId])
    if (rows.length === 0) {
      res.status(404).json({ error: 'RESIDENT_NOT_FOUND', message: 'Resident record not found.' })
      return
    }
    const resident = rows[0]

    // Per 5-role matrix: RESIDENT (Own), ADMIN (All), DOCTOR (All) see full clinical history; PHARMACIST/BOTIKA see profile + dispensing
    const includeClinical = ['RESIDENT', 'ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'].includes(req.user!.role)

    const [dispensings, consultations, vaccinations] = await Promise.all([
      queryRows<RowDataPacket[]>(
        `SELECT d.*, m.generic_name, m.strength, m.dosage_form, m.unit, b.batch_number, b.expiry_date
         FROM dispensing_transactions d
         JOIN medicines m ON m.id = d.medicine_id
         JOIN medicine_batches b ON b.id = d.batch_id
         WHERE d.resident_id = ?
         ORDER BY d.created_at DESC`,
        [targetId]
      ),
      includeClinical
        ? queryRows<RowDataPacket[]>(
            'SELECT * FROM consultations WHERE resident_id = ? ORDER BY consultation_date DESC, id DESC',
            [targetId]
          )
        : Promise.resolve([]),
      includeClinical
        ? queryRows<RowDataPacket[]>(
            'SELECT * FROM vaccinations WHERE resident_id = ? ORDER BY vaccination_date DESC, id DESC',
            [targetId]
          )
        : Promise.resolve([]),
    ])

    res.json({
      resident: {
        ...resident,
        signedQrPayload: signQrToken(String(resident.qr_code_id), Number(resident.id)),
      },
      dispensings,
      consultations,
      vaccinations,
    })
  }
)

// Update Own Resident Profile (RESIDENT) or Masterlist Edit (ADMIN)
residentsRouter.patch('/:id', requireSelfResidentOrRoles('ADMIN'), async (req, res) => {
  const targetId = Number(req.params.id)
  const schema = z.object({
    fullName: z.string().min(2).max(160).optional(),
    barangay: z.string().min(2).max(80).optional(),
    birthdate: z.string().nullable().optional(),
    sex: z.string().max(16).nullable().optional(),
    contactNumber: z.string().max(40).nullable().optional(),
    address: z.string().max(255).nullable().optional(),
    seniorPwdPregnant: z.enum(['NONE', 'SENIOR', 'PWD', 'PREGNANT']).optional(),
    idDocumentName: z.string().max(190).optional(),
    idDocumentData: z.string().optional(),
    rowVersion: z.number().int().optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid update payload.' })
    return
  }

  const d = parsed.data
  const currentRows = await queryRows<RowDataPacket[]>('SELECT * FROM residents WHERE id = ? LIMIT 1', [targetId])
  if (currentRows.length === 0) {
    res.status(404).json({ error: 'RESIDENT_NOT_FOUND', message: 'Resident not found.' })
    return
  }
  const cur = currentRows[0]
  if (d.rowVersion !== undefined && Number(cur.row_version) !== d.rowVersion) {
    res.status(409).json({
      error: 'ROW_VERSION_CONFLICT',
      message: 'This resident profile was modified by another session. Reload to view latest data.',
      serverSnapshot: cur,
    })
    return
  }

  // If a verified RESIDENT changes their legal name or barangay, reset verification to PENDING for MHO review
  let nextStatus = String(cur.verification_status)
  if (
    req.user!.role === 'RESIDENT' &&
    cur.verification_status === 'APPROVED' &&
    ((d.fullName && d.fullName.trim() !== cur.full_name) || (d.barangay && d.barangay !== cur.barangay))
  ) {
    nextStatus = 'PENDING'
  }
  if (req.user!.role === 'RESIDENT' && d.idDocumentName && cur.verification_status === 'REJECTED') {
    nextStatus = 'PENDING'
  }

  await execSql(
    `UPDATE residents
     SET full_name = COALESCE(?, full_name),
         barangay = COALESCE(?, barangay),
         birthdate = COALESCE(?, birthdate),
         sex = COALESCE(?, sex),
         contact_number = COALESCE(?, contact_number),
         address = COALESCE(?, address),
         senior_pwd_pregnant = COALESCE(?, senior_pwd_pregnant),
         id_document_name = COALESCE(?, id_document_name),
         id_document_data = COALESCE(?, id_document_data),
         verification_status = ?,
         row_version = row_version + 1
     WHERE id = ?`,
    [
      d.fullName?.trim() ?? null,
      d.barangay ?? null,
      d.birthdate ?? null,
      d.sex ?? null,
      d.contactNumber ?? null,
      d.address ?? null,
      d.seniorPwdPregnant ?? null,
      d.idDocumentName ?? null,
      d.idDocumentData ?? null,
      nextStatus,
      targetId,
    ]
  )

  if (d.fullName && req.user!.role === 'RESIDENT') {
    await execSql('UPDATE users SET full_name = ?, barangay = COALESCE(?, barangay) WHERE id = ?', [
      d.fullName.trim(),
      d.barangay ?? null,
      req.user!.id,
    ])
  }

  const updated = (await queryRows<RowDataPacket[]>('SELECT * FROM residents WHERE id = ?', [targetId]))[0]
  res.json({
    resident: {
      ...updated,
      signedQrPayload: signQrToken(String(updated.qr_code_id), Number(updated.id)),
    },
  })
})

// Admin Resident Verification (Approve / Reject)
residentsRouter.patch('/:id/verify', requireRole('ADMIN'), async (req, res) => {
  const targetId = Number(req.params.id)
  const schema = z.object({
    status: z.enum(['APPROVED', 'REJECTED', 'PENDING']),
    remarks: z.string().max(500).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid verification status required.' })
    return
  }

  await execSql('UPDATE residents SET verification_status = ?, remarks = ?, row_version = row_version + 1 WHERE id = ?', [
    parsed.data.status,
    parsed.data.remarks || null,
    targetId,
  ])

  const linkedUsers = await queryRows<(RowDataPacket & { id: number })[]>('SELECT id FROM users WHERE resident_id = ? LIMIT 1', [targetId])
  if (linkedUsers.length > 0) {
    await notificationService.dispatch({
      userId: linkedUsers[0].id,
      category: 'SYSTEM',
      title: parsed.data.status === 'APPROVED' ? 'Resident Account Verified!' : 'Resident Verification Update',
      body:
        parsed.data.status === 'APPROVED'
          ? 'Your Taytay SMILECare Digital Health ID is now verified. You can pre-book appointments and join E-Pila queues.'
          : `Verification status: ${parsed.data.status}. ${parsed.data.remarks || 'Please review your ID document.'}`,
      actionUrl: '/#my-profile',
    })
  }

  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: 'VERIFY_RESIDENT',
    resourceType: 'resident',
    resourceId: String(targetId),
    ipAddress: req.ip,
    details: `Set resident #${targetId} verification to ${parsed.data.status}`,
  })

  const updated = (await queryRows<RowDataPacket[]>('SELECT * FROM residents WHERE id = ?', [targetId]))[0]
  res.json({ resident: updated })
})

// Lost-phone protection: lock (or unlock) the resident's online account without touching health records
residentsRouter.patch('/:id/account-lock', requireRole('ADMIN'), async (req, res) => {
  const residentId = Number(req.params.id)
  const parsed = z
    .object({ locked: z.boolean(), reason: z.string().trim().max(250).optional() })
    .safeParse(req.body)
  if (!parsed.success || !Number.isFinite(residentId)) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid lock request.' })
    return
  }
  const accounts = await queryRows<RowDataPacket[]>('SELECT id, full_name FROM users WHERE resident_id = ? LIMIT 1', [residentId])
  const account = accounts[0]
  if (!account) {
    res.status(404).json({ error: 'NO_ONLINE_ACCOUNT', message: 'This resident has no online account (walk-in record only).' })
    return
  }
  const { locked } = parsed.data
  const reason = parsed.data.reason || (locked ? 'Locked by MHO' : null)
  if (locked) {
    await execSql(
      `UPDATE users SET is_active = 0, locked_at = UTC_TIMESTAMP(), locked_reason = ?, locked_by = ?,
              sessions_revoked_at = UTC_TIMESTAMP(), row_version = row_version + 1
       WHERE id = ?`,
      [reason, req.user!.id, account.id]
    )
    await execSql('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [account.id])
  } else {
    await execSql(
      `UPDATE users SET is_active = 1, locked_at = NULL, locked_reason = NULL, locked_by = NULL, row_version = row_version + 1
       WHERE id = ?`,
      [account.id]
    )
  }
  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: locked ? 'ACCOUNT_LOCKED' : 'ACCOUNT_UNLOCKED',
    resourceType: 'resident',
    resourceId: String(residentId),
    ipAddress: req.ip,
    details: locked ? `Locked online account of ${account.full_name}: ${reason}` : `Unlocked online account of ${account.full_name}`,
  })
  res.json({ ok: true, locked })
})

residentsRouter.delete('/:id', requireRole('ADMIN'), async (req, res) => {
  const targetId = Number(req.params.id)
  try {
    await execSql('DELETE FROM residents WHERE id = ?', [targetId])
    await writeSecurityAudit({
      userId: req.user!.id,
      actorName: req.user!.fullName,
      actorRole: req.user!.role,
      eventType: 'DELETE',
      resourceType: 'resident',
      resourceId: String(targetId),
      ipAddress: req.ip,
      details: `Deleted resident #${targetId}`,
    })
    res.json({ ok: true })
  } catch {
    res.status(409).json({
      error: 'RESIDENT_HAS_CLINICAL_RECORDS',
      message: 'Cannot delete resident with immutable dispensing/clinical ledger history.',
    })
  }
})
