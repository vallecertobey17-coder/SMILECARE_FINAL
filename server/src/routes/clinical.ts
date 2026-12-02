import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows } from '../db.js'
import { requireAuth, requireRole, writeSecurityAudit } from '../middleware/auth.js'

export const clinicalRouter = Router()

/* ============================================================================
 * CONSULTATIONS
 * Matrix: RESIDENT R(Own) | ADMIN CRUD | DOCTOR CRUD | PHARMACIST — | ROLLING_BOTIKA_STAFF CRUD
 * ============================================================================ */
clinicalRouter.get(
  '/consultations',
  requireAuth,
  requireRole('RESIDENT', 'ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const search = String(req.query.search || '').trim()
    const barangay = String(req.query.barangay || '').trim()
    const type = String(req.query.type || '').trim()
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)))
    const offset = Math.max(0, Number(req.query.offset || 0))

    const clauses = ['1=1']
    const params: unknown[] = []

    if (req.user!.role === 'RESIDENT') {
      if (!req.user!.residentId) {
        res.json({ total: 0, items: [] })
        return
      }
      clauses.push('c.resident_id = ?')
      params.push(req.user!.residentId)
    }
    if (barangay) {
      clauses.push('c.barangay = ?')
      params.push(barangay)
    }
    if (type) {
      clauses.push('c.consultation_type = ?')
      params.push(type)
    }
    if (search) {
      clauses.push('(r.full_name LIKE ? OR r.qr_code_id LIKE ? OR c.assessment LIKE ? OR c.provider_name LIKE ?)')
      const s = `%${search}%`
      params.push(s, s, s, s)
    }

    const rows = await queryRows<RowDataPacket[]>(
      `SELECT c.*, r.full_name AS resident_name, r.qr_code_id
       FROM consultations c
       JOIN residents r ON r.id = c.resident_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY c.consultation_date DESC, c.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )

    res.json({ total: rows.length, items: rows })
  }
)

const ConsultationSchema = z.object({
  residentId: z.number().int().positive(),
  consultationType: z.string().min(2).max(80),
  consultationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  barangay: z.string().min(2).max(80),
  providerName: z.string().min(2).max(160),
  bpSystolic: z.number().int().min(40).max(300).nullable().optional(),
  bpDiastolic: z.number().int().min(20).max(200).nullable().optional(),
  bloodSugarMgdl: z.number().int().min(20).max(900).nullable().optional(),
  temperatureC: z.number().min(30).max(45).nullable().optional(),
  weightKg: z.number().min(1).max(350).nullable().optional(),
  chiefComplaint: z.string().max(255).nullable().optional(),
  assessment: z.string().min(2).max(2000),
  recommendation: z.string().max(2000).nullable().optional(),
  followUpDate: z.string().nullable().optional(),
})

clinicalRouter.post(
  '/consultations',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const parsed = ConsultationSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid consultation fields.' })
      return
    }
    const d = parsed.data
    if (/dental|tooth|teeth/i.test(d.consultationType)) {
      res.status(400).json({ error: 'DOMAIN_GUARDRAIL', message: 'Dental services are outside SMILECare Rolling Botika scope.' })
      return
    }

    const ins = await execSql(
      `INSERT INTO consultations
       (resident_id, consultation_type, consultation_date, barangay, provider_name, recorded_by_user_id,
        bp_systolic, bp_diastolic, blood_sugar_mgdl, temperature_c, weight_kg, chief_complaint, assessment, recommendation, follow_up_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.residentId,
        d.consultationType,
        d.consultationDate,
        d.barangay,
        d.providerName,
        req.user!.id,
        d.bpSystolic ?? null,
        d.bpDiastolic ?? null,
        d.bloodSugarMgdl ?? null,
        d.temperatureC ?? null,
        d.weightKg ?? null,
        d.chiefComplaint ?? null,
        d.assessment,
        d.recommendation ?? null,
        d.followUpDate || null,
      ]
    )

    await writeSecurityAudit({
      userId: req.user!.id,
      actorName: req.user!.fullName,
      actorRole: req.user!.role,
      eventType: 'CREATE',
      resourceType: 'consultation',
      resourceId: String(ins.insertId),
      ipAddress: req.ip,
      details: `Recorded consultation (${d.consultationType}) for resident #${d.residentId}`,
    })

    res.status(201).json({ id: ins.insertId })
  }
)

clinicalRouter.patch(
  '/consultations/:id',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const id = Number(req.params.id)
    const parsed = ConsultationSchema.partial().safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid consultation update.' })
      return
    }
    const d = parsed.data
    await execSql(
      `UPDATE consultations
       SET consultation_type = COALESCE(?, consultation_type),
           consultation_date = COALESCE(?, consultation_date),
           barangay = COALESCE(?, barangay),
           provider_name = COALESCE(?, provider_name),
           bp_systolic = COALESCE(?, bp_systolic),
           bp_diastolic = COALESCE(?, bp_diastolic),
           blood_sugar_mgdl = COALESCE(?, blood_sugar_mgdl),
           temperature_c = COALESCE(?, temperature_c),
           weight_kg = COALESCE(?, weight_kg),
           chief_complaint = COALESCE(?, chief_complaint),
           assessment = COALESCE(?, assessment),
           recommendation = COALESCE(?, recommendation),
           follow_up_date = COALESCE(?, follow_up_date),
           row_version = row_version + 1
       WHERE id = ?`,
      [
        d.consultationType ?? null,
        d.consultationDate ?? null,
        d.barangay ?? null,
        d.providerName ?? null,
        d.bpSystolic ?? null,
        d.bpDiastolic ?? null,
        d.bloodSugarMgdl ?? null,
        d.temperatureC ?? null,
        d.weightKg ?? null,
        d.chiefComplaint ?? null,
        d.assessment ?? null,
        d.recommendation ?? null,
        d.followUpDate ?? null,
        id,
      ]
    )
    res.json({ ok: true })
  }
)

clinicalRouter.delete(
  '/consultations/:id',
  requireAuth,
  requireRole('ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const id = Number(req.params.id)
    await execSql('DELETE FROM consultations WHERE id = ?', [id])
    res.json({ ok: true })
  }
)

/* ============================================================================
 * VACCINATIONS
 * Matrix: RESIDENT R(Own) | ADMIN CRUD | DOCTOR CRUD | PHARMACIST — | ROLLING_BOTIKA_STAFF R
 * ============================================================================ */
clinicalRouter.get(
  '/vaccinations',
  requireAuth,
  requireRole('RESIDENT', 'ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const search = String(req.query.search || '').trim()
    const barangay = String(req.query.barangay || '').trim()
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)))
    const offset = Math.max(0, Number(req.query.offset || 0))

    const clauses = ['1=1']
    const params: unknown[] = []

    if (req.user!.role === 'RESIDENT') {
      if (!req.user!.residentId) {
        res.json({ total: 0, items: [] })
        return
      }
      clauses.push('v.resident_id = ?')
      params.push(req.user!.residentId)
    }
    if (barangay) {
      clauses.push('v.barangay = ?')
      params.push(barangay)
    }
    if (search) {
      clauses.push('(r.full_name LIKE ? OR r.qr_code_id LIKE ? OR v.vaccine_name LIKE ? OR v.lot_number LIKE ?)')
      const s = `%${search}%`
      params.push(s, s, s, s)
    }

    const rows = await queryRows<RowDataPacket[]>(
      `SELECT v.*, r.full_name AS resident_name, r.qr_code_id
       FROM vaccinations v
       JOIN residents r ON r.id = v.resident_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY v.vaccination_date DESC, v.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )

    res.json({ total: rows.length, items: rows })
  }
)

const VaccinationSchema = z.object({
  residentId: z.number().int().positive(),
  vaccineName: z.string().min(2).max(120),
  doseNumber: z.string().min(1).max(32),
  lotNumber: z.string().min(1).max(64),
  site: z.string().max(64).nullable().optional(),
  vaccinationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nextDueDate: z.string().nullable().optional(),
  barangay: z.string().min(2).max(80),
  administeredBy: z.string().min(2).max(160),
  notes: z.string().max(1000).nullable().optional(),
})

clinicalRouter.post('/vaccinations', requireAuth, requireRole('ADMIN', 'DOCTOR'), async (req, res) => {
  const parsed = VaccinationSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid vaccination fields.' })
    return
  }
  const d = parsed.data
  const ins = await execSql(
    `INSERT INTO vaccinations
     (resident_id, vaccine_name, dose_number, lot_number, site, vaccination_date, next_due_date, barangay, administered_by, recorded_by_user_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.residentId,
      d.vaccineName,
      d.doseNumber,
      d.lotNumber,
      d.site ?? 'Left deltoid',
      d.vaccinationDate,
      d.nextDueDate || null,
      d.barangay,
      d.administeredBy,
      req.user!.id,
      d.notes ?? null,
    ]
  )
  res.status(201).json({ id: ins.insertId })
})

clinicalRouter.patch('/vaccinations/:id', requireAuth, requireRole('ADMIN', 'DOCTOR'), async (req, res) => {
  const id = Number(req.params.id)
  const parsed = VaccinationSchema.partial().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid vaccination update.' })
    return
  }
  const d = parsed.data
  await execSql(
    `UPDATE vaccinations
     SET vaccine_name = COALESCE(?, vaccine_name),
         dose_number = COALESCE(?, dose_number),
         lot_number = COALESCE(?, lot_number),
         site = COALESCE(?, site),
         vaccination_date = COALESCE(?, vaccination_date),
         next_due_date = COALESCE(?, next_due_date),
         barangay = COALESCE(?, barangay),
         administered_by = COALESCE(?, administered_by),
         notes = COALESCE(?, notes),
         row_version = row_version + 1
     WHERE id = ?`,
    [
      d.vaccineName ?? null,
      d.doseNumber ?? null,
      d.lotNumber ?? null,
      d.site ?? null,
      d.vaccinationDate ?? null,
      d.nextDueDate ?? null,
      d.barangay ?? null,
      d.administeredBy ?? null,
      d.notes ?? null,
      id,
    ]
  )
  res.json({ ok: true })
})

clinicalRouter.delete('/vaccinations/:id', requireAuth, requireRole('ADMIN', 'DOCTOR'), async (req, res) => {
  const id = Number(req.params.id)
  await execSql('DELETE FROM vaccinations WHERE id = ?', [id])
  res.json({ ok: true })
})
