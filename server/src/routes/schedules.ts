import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows } from '../db.js'
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.js'
import { cacheService } from '../services/cacheService.js'
import { notificationService } from '../services/notificationService.js'

export const schedulesRouter = Router()

const osmTileCache = new Map<string, { buf: Buffer; expiresAt: number }>()

// Compliant Server-Cached OpenStreetMap Tile Proxy (eliminates browser Referer/User-Agent blocks)
schedulesRouter.get('/map-tile/:z/:x/:yPng', async (req, res) => {
  const z = Number(req.params.z)
  const x = Number(req.params.x)
  const yRaw = String(req.params.yPng || '').replace(/\.png$/i, '')
  const y = Number(yRaw)
  if (!Number.isInteger(z) || z < 0 || z > 19 || !Number.isInteger(x) || x < 0 || !Number.isInteger(y) || y < 0) {
    res.status(400).end()
    return
  }

  const key = `${z}/${x}/${y}`
  const hit = osmTileCache.get(key)
  if (hit && hit.expiresAt > Date.now()) {
    res.setHeader('Content-Type', 'image/png')
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable')
    res.send(hit.buf)
    return
  }

  try {
    const upstream = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, {
      headers: {
        'User-Agent': 'SMILECare-Taytay-MHO/2.0 (+https://github.com/vallecertobey17-coder/SMILECARE_REDESIGN)',
        Accept: 'image/png,image/*;q=0.8',
      },
      signal: AbortSignal.timeout(7000),
    })
    if (!upstream.ok || upstream.headers.get('x-blocked')) {
      res.status(502).end()
      return
    }
    const buf = Buffer.from(await upstream.arrayBuffer())
    if (osmTileCache.size >= 500) {
      const oldest = osmTileCache.keys().next().value
      if (oldest) osmTileCache.delete(oldest)
    }
    osmTileCache.set(key, { buf, expiresAt: Date.now() + 7 * 24 * 3600 * 1000 })
    res.setHeader('Content-Type', 'image/png')
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable')
    res.send(buf)
  } catch {
    res.status(502).end()
  }
})

// Public / Resident Cached Rolling Botika Units + Schedules + Unit Stock Counts
schedulesRouter.get('/public', optionalAuth, async (_req, res) => {
  const cacheKey = 'public:schedules:overview'
  const cached = await cacheService.get<unknown>(cacheKey)
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
    res.json(cached)
    return
  }

  const [units, schedules, unitStocks] = await Promise.all([
    queryRows<RowDataPacket[]>('SELECT * FROM rolling_botika_units ORDER BY kind DESC, name ASC'),
    queryRows<RowDataPacket[]>('SELECT * FROM schedules ORDER BY schedule_date ASC, start_time ASC'),
    queryRows<RowDataPacket[]>(
      `SELECT unit_id, medicine_id, SUM(quantity_available) AS qty
       FROM medicine_batches
       WHERE expiry_date > CURDATE() AND quantity_available > 0
       GROUP BY unit_id, medicine_id`
    ),
  ])

  const stockMap: Record<string, Record<number, number>> = {}
  for (const r of unitStocks) {
    const uid = String(r.unit_id)
    if (!stockMap[uid]) stockMap[uid] = {}
    stockMap[uid][Number(r.medicine_id)] = Number(r.qty)
  }

  const payload = {
    units: units.map((u) => ({
      ...u,
      latitude: Number(u.latitude),
      longitude: Number(u.longitude),
      services: typeof u.services_json === 'string' ? JSON.parse(u.services_json) : u.services_json || [],
      stockByMedicine: stockMap[String(u.id)] || {},
    })),
    schedules,
    updatedAt: new Date().toISOString(),
  }

  await cacheService.set(cacheKey, payload, 30)
  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
  res.json(payload)
})

// Open-Meteo Weather Integration for Taytay, Rizal (14.5575° N, 121.1324° E) with resilient cache fallback
schedulesRouter.get('/weather', async (_req, res) => {
  const cacheKey = 'public:weather:taytay'
  const cached = await cacheService.get<unknown>(cacheKey)
  if (cached) {
    res.json(cached)
    return
  }

  const lat = 14.5575
  const lon = 121.1324
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4500)
    const resp = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,uv_index&timezone=Asia%2FManila`,
      { signal: controller.signal }
    )
    clearTimeout(timer)
    if (resp.ok) {
      const json = (await resp.json()) as { current?: Record<string, number> }
      const c = json.current || {}
      const payload = {
        location: 'Taytay, Rizal',
        coordinates: { latitude: lat, longitude: lon },
        temperatureC: Number(c.temperature_2m ?? 30),
        apparentTemperatureC: Number(c.apparent_temperature ?? 34),
        humidityPercent: Number(c.relative_humidity_2m ?? 72),
        windKmh: Number(c.wind_speed_10m ?? 11),
        weatherCode: Number(c.weather_code ?? 1),
        uvIndex: Number(c.uv_index ?? 6),
        source: 'open-meteo-live',
        fetchedAt: new Date().toISOString(),
      }
      await cacheService.set(cacheKey, payload, 900)
      res.json(payload)
      return
    }
  } catch {
    // Graceful fallback when upstream Open-Meteo is unreachable
  }

  res.json({
    location: 'Taytay, Rizal',
    coordinates: { latitude: lat, longitude: lon },
    temperatureC: 30.4,
    apparentTemperatureC: 34.2,
    humidityPercent: 74,
    windKmh: 10.5,
    weatherCode: 2,
    uvIndex: 6.2,
    source: 'cached-fallback',
    fetchedAt: new Date().toISOString(),
  })
})

// Schedules CRUD (Matrix: ADMIN CRUD, DOCTOR CRUD)
schedulesRouter.post('/', requireAuth, requireRole('ADMIN', 'DOCTOR'), async (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(160),
    category: z.string().min(2).max(80),
    barangay: z.string().min(2).max(80),
    location: z.string().min(2).max(190),
    unitId: z.string().max(40).optional(),
    scheduleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().max(10),
    endTime: z.string().max(10),
    capacity: z.number().int().min(1).max(1000),
    doctorName: z.string().max(160).optional(),
    notes: z.string().max(500).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid schedule input.' })
    return
  }
  const d = parsed.data
  if (/dental|tooth/i.test(d.name + ' ' + d.category)) {
    res.status(400).json({ error: 'DOMAIN_GUARDRAIL', message: 'Dental schedules are outside SMILECare Rolling Botika scope.' })
    return
  }
  const ins = await execSql(
    `INSERT INTO schedules (name, category, barangay, location, unit_id, schedule_date, start_time, end_time, capacity, doctor_name, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.name,
      d.category,
      d.barangay,
      d.location,
      d.unitId || 'unit-sj',
      d.scheduleDate,
      d.startTime,
      d.endTime,
      d.capacity,
      d.doctorName || null,
      d.notes || null,
    ]
  )
  await cacheService.invalidatePrefix('public:schedules')

  // Notify residents in that barangay that Rolling Botika is scheduled
  const resUsers = await queryRows<(RowDataPacket & { id: number })[]>(
    `SELECT u.id FROM users u
     JOIN residents r ON r.id = u.resident_id
     WHERE r.barangay = ? AND u.is_active = 1`,
    [d.barangay]
  )
  for (const ru of resUsers) {
    await notificationService.dispatch({
      userId: ru.id,
      category: 'ANNOUNCEMENT',
      title: `Rolling Botika Coming to Brgy. ${d.barangay}`,
      body: `${d.name} at ${d.location} on ${d.scheduleDate} (${d.startTime}–${d.endTime}).`,
      actionUrl: '/#my-schedule',
    })
  }

  res.status(201).json({ id: ins.insertId })
})

schedulesRouter.patch('/:id', requireAuth, requireRole('ADMIN', 'DOCTOR'), async (req, res) => {
  const id = Number(req.params.id)
  const schema = z.object({
    name: z.string().max(160).optional(),
    category: z.string().max(80).optional(),
    barangay: z.string().max(80).optional(),
    location: z.string().max(190).optional(),
    scheduleDate: z.string().optional(),
    startTime: z.string().max(10).optional(),
    endTime: z.string().max(10).optional(),
    capacity: z.number().int().min(1).optional(),
    doctorName: z.string().max(160).nullable().optional(),
    status: z.enum(['SCHEDULED', 'ONGOING', 'COMPLETED', 'CANCELLED']).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid schedule update.' })
    return
  }
  const d = parsed.data
  await execSql(
    `UPDATE schedules
     SET name = COALESCE(?, name),
         category = COALESCE(?, category),
         barangay = COALESCE(?, barangay),
         location = COALESCE(?, location),
         schedule_date = COALESCE(?, schedule_date),
         start_time = COALESCE(?, start_time),
         end_time = COALESCE(?, end_time),
         capacity = COALESCE(?, capacity),
         doctor_name = COALESCE(?, doctor_name),
         status = COALESCE(?, status),
         row_version = row_version + 1
     WHERE id = ?`,
    [
      d.name ?? null,
      d.category ?? null,
      d.barangay ?? null,
      d.location ?? null,
      d.scheduleDate ?? null,
      d.startTime ?? null,
      d.endTime ?? null,
      d.capacity ?? null,
      d.doctorName ?? null,
      d.status ?? null,
      id,
    ]
  )
  await cacheService.invalidatePrefix('public:schedules')
  res.json({ ok: true })
})

schedulesRouter.delete('/:id', requireAuth, requireRole('ADMIN', 'DOCTOR'), async (req, res) => {
  await execSql('DELETE FROM schedules WHERE id = ?', [Number(req.params.id)])
  await cacheService.invalidatePrefix('public:schedules')
  res.json({ ok: true })
})

// Rolling Botika Unit Status Management (ADMIN, PHARMACIST, ROLLING_BOTIKA_STAFF)
schedulesRouter.patch(
  '/units/:unitId',
  requireAuth,
  requireRole('ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const unitId = String(req.params.unitId)
    const schema = z.object({
      status: z.enum(['OPEN', 'IN_PROGRESS', 'PAUSED', 'CLOSED']).optional(),
      barangay: z.string().max(80).optional(),
      location: z.string().max(190).optional(),
      openUntil: z.string().max(16).optional(),
      operatingHours: z.string().max(64).optional(),
    })
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid unit update.' })
      return
    }
    const d = parsed.data
    await execSql(
      `UPDATE rolling_botika_units
       SET status = COALESCE(?, status),
           barangay = COALESCE(?, barangay),
           location = COALESCE(?, location),
           open_until = COALESCE(?, open_until),
           operating_hours = COALESCE(?, operating_hours),
           row_version = row_version + 1
       WHERE id = ?`,
      [d.status ?? null, d.barangay ?? null, d.location ?? null, d.openUntil ?? null, d.operatingHours ?? null, unitId]
    )
    await cacheService.invalidatePrefix('public:schedules')
    res.json({ ok: true })
  }
)

/* ============================================================================
 * APPOINTMENTS
 * ============================================================================ */
schedulesRouter.get('/appointments', requireAuth, async (req, res) => {
  const clauses = ['1=1']
  const params: unknown[] = []

  if (req.user!.role === 'RESIDENT') {
    if (!req.user!.residentId) {
      res.json({ items: [] })
      return
    }
    clauses.push('a.resident_id = ?')
    params.push(req.user!.residentId)
  }

  const rows = await queryRows<RowDataPacket[]>(
    `SELECT a.*, r.full_name AS resident_name, r.qr_code_id, r.contact_number
     FROM appointments a
     JOIN residents r ON r.id = a.resident_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY a.appointment_date DESC, a.id DESC
     LIMIT 200`,
    params
  )

  res.json({
    items: rows.map((r) => ({
      ...r,
      requestedMedicines:
        typeof r.requested_medicines_json === 'string' ? JSON.parse(r.requested_medicines_json) : r.requested_medicines_json || [],
    })),
  })
})

schedulesRouter.post('/appointments', requireAuth, requireRole('RESIDENT', 'ADMIN', 'DOCTOR'), async (req, res) => {
  const schema = z.object({
    residentId: z.number().int().positive().optional(),
    scheduleId: z.number().int().positive().optional(),
    serviceName: z.string().min(2).max(160),
    barangay: z.string().min(2).max(80),
    location: z.string().min(2).max(190),
    appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    timeSlot: z.string().max(32).optional(),
    doctorName: z.string().max(160).optional(),
    requestedMedicines: z
      .array(z.object({ medicineId: z.number().int().positive(), label: z.string(), qty: z.number().int().positive() }))
      .optional(),
    notes: z.string().max(500).optional(),
  })

  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid appointment data.' })
    return
  }
  const d = parsed.data
  const targetResidentId = req.user!.role === 'RESIDENT' ? req.user!.residentId : d.residentId
  if (!targetResidentId) {
    res.status(400).json({ error: 'MISSING_RESIDENT', message: 'Resident ID is required.' })
    return
  }

  const resRows = await queryRows<RowDataPacket[]>('SELECT verification_status, contact_number FROM residents WHERE id = ?', [
    targetResidentId,
  ])
  if (resRows.length === 0) {
    res.status(404).json({ error: 'RESIDENT_NOT_FOUND', message: 'Resident not found.' })
    return
  }
  if (req.user!.role === 'RESIDENT' && resRows[0].verification_status !== 'APPROVED') {
    res.status(403).json({
      error: 'VERIFICATION_REQUIRED',
      message: 'Your Taytay Resident ID must be verified before pre-booking appointments.',
    })
    return
  }

  const apptRef = `APT-${Date.now().toString(36).toUpperCase().slice(-6)}`
  const initialStatus = req.user!.role === 'RESIDENT' ? 'PENDING' : 'CONFIRMED'

  const ins = await execSql(
    `INSERT INTO appointments
     (appt_ref, resident_id, schedule_id, service_name, barangay, location, appointment_date, time_slot, doctor_name, requested_medicines_json, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      apptRef,
      targetResidentId,
      d.scheduleId || null,
      d.serviceName,
      d.barangay,
      d.location,
      d.appointmentDate,
      d.timeSlot || '09:00 - 09:30',
      d.doctorName || null,
      d.requestedMedicines ? JSON.stringify(d.requestedMedicines) : null,
      initialStatus,
      d.notes || null,
    ]
  )

  if (d.scheduleId) {
    await execSql('UPDATE schedules SET booked_count = booked_count + 1 WHERE id = ?', [d.scheduleId])
    await cacheService.invalidatePrefix('public:schedules')
  }

  if (req.user!.role === 'RESIDENT') {
    await notificationService.dispatch({
      userId: req.user!.id,
      category: 'APPOINTMENT',
      title: `Appointment Request Submitted (${apptRef})`,
      body: `${d.serviceName} on ${d.appointmentDate} at ${d.location}.`,
      actionUrl: '/#my-booking',
      smsPhone: resRows[0].contact_number ? String(resRows[0].contact_number) : null,
    })
  }

  res.status(201).json({ id: ins.insertId, apptRef, status: initialStatus })
})

schedulesRouter.patch('/appointments/:id', requireAuth, async (req, res) => {
  const apptId = Number(req.params.id)
  const rows = await queryRows<RowDataPacket[]>(
    `SELECT a.*, u.id AS resident_user_id, r.contact_number
     FROM appointments a
     JOIN residents r ON r.id = a.resident_id
     LEFT JOIN users u ON u.resident_id = a.resident_id
     WHERE a.id = ? LIMIT 1`,
    [apptId]
  )
  if (rows.length === 0) {
    res.status(404).json({ error: 'APPOINTMENT_NOT_FOUND', message: 'Appointment not found.' })
    return
  }
  const appt = rows[0]

  if (req.user!.role === 'RESIDENT') {
    if (req.user!.residentId !== Number(appt.resident_id)) {
      res.status(403).json({ error: 'IDOR_FORBIDDEN', message: 'Cannot modify another resident appointment.' })
      return
    }
    if (req.body?.status !== 'CANCELLED') {
      res.status(403).json({ error: 'FORBIDDEN_STATUS', message: 'Residents can only cancel their own appointments.' })
      return
    }
  }

  const schema = z.object({
    status: z.enum(['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']).optional(),
    doctorName: z.string().max(160).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
    // Pharmacist decides how much of each requested medicine the resident may get (0 = not approved).
    approvedMedicines: z
      .array(z.object({ medicineId: z.coerce.number().int().positive(), approvedQty: z.coerce.number().int().min(0).max(1000) }))
      .max(30)
      .optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid appointment update.' })
    return
  }

  type ReqMed = { medicineId: number; label: string; qty: number; approvedQty?: number }
  const rawMeds = appt.requested_medicines_json
  const requested: ReqMed[] = (typeof rawMeds === 'string' ? JSON.parse(rawMeds) : rawMeds) || []
  let medsJson: string | null = null
  let approvedTotal = 0

  if (parsed.data.approvedMedicines) {
    if (req.user!.role !== 'PHARMACIST' && req.user!.role !== 'ADMIN') {
      res.status(403).json({ error: 'FORBIDDEN_ROLE', message: 'Only the pharmacist can approve medicine quantities.' })
      return
    }
    if (requested.length === 0) {
      res.status(400).json({ error: 'NO_MEDICINES', message: 'This request has no medicines to approve.' })
      return
    }
    const byId = new Map(parsed.data.approvedMedicines.map((m) => [m.medicineId, m.approvedQty]))
    for (const m of requested) {
      const q = byId.get(Number(m.medicineId))
      if (q === undefined) {
        res.status(400).json({ error: 'APPROVAL_INCOMPLETE', message: `Set an approved quantity for ${m.label}.` })
        return
      }
      if (q > Number(m.qty)) {
        res.status(400).json({ error: 'APPROVAL_EXCEEDS_REQUEST', message: `${m.label}: approved quantity cannot be more than the ${m.qty} requested.` })
        return
      }
      approvedTotal += q
    }
    medsJson = JSON.stringify(requested.map((m) => ({ ...m, approvedQty: byId.get(Number(m.medicineId)) })))
  }

  // A medicine-only request is confirmed only once the pharmacist has set the quantities.
  const medsApproved = requested.length > 0 && requested.every((m) => typeof m.approvedQty === 'number')
  if (parsed.data.status === 'CONFIRMED' && requested.length > 0 && !appt.schedule_id && !medsJson && !medsApproved) {
    res.status(400).json({ error: 'APPROVAL_REQUIRED', message: 'Set the approved medicine quantities before confirming this request.' })
    return
  }
  if (medsJson && approvedTotal === 0 && parsed.data.status === 'CONFIRMED') {
    res.status(400).json({ error: 'NOTHING_APPROVED', message: 'No medicine was approved. Cancel the request instead.' })
    return
  }

  await execSql(
    `UPDATE appointments
     SET status = COALESCE(?, status),
         doctor_name = COALESCE(?, doctor_name),
         notes = COALESCE(?, notes),
         requested_medicines_json = COALESCE(?, requested_medicines_json),
         row_version = row_version + 1
     WHERE id = ?`,
    [parsed.data.status ?? null, parsed.data.doctorName ?? null, parsed.data.notes ?? null, medsJson, apptId]
  )

  if (appt.resident_user_id && medsJson) {
    const approvedList = JSON.parse(medsJson) as ReqMed[]
    await notificationService.dispatch({
      userId: Number(appt.resident_user_id),
      category: 'APPOINTMENT',
      title: `Medicine request reviewed: ${appt.appt_ref}`,
      body: `The pharmacist reviewed your request: ${approvedList.map((m) => (m.approvedQty ? `${m.label} × ${m.approvedQty}${Number(m.approvedQty) < Number(m.qty) ? ` (asked ${m.qty})` : ''}` : `${m.label} not approved`)).join(', ')}. Pickup at ${appt.location}.`,
      actionUrl: '/#my-booking',
      smsPhone: appt.contact_number ? String(appt.contact_number) : null,
    })
  } else if (appt.resident_user_id && parsed.data.status) {
    await notificationService.dispatch({
      userId: Number(appt.resident_user_id),
      category: 'APPOINTMENT',
      title: `Appointment ${parsed.data.status}: ${appt.appt_ref}`,
      body: `${appt.service_name} (${appt.appointment_date} • ${appt.location}) is now ${parsed.data.status}.`,
      actionUrl: '/#my-booking',
      smsPhone: appt.contact_number ? String(appt.contact_number) : null,
    })
  }

  res.json({ ok: true })
})

/* ============================================================================
 * E-PILA DIGITAL QUEUE
 * ============================================================================ */
schedulesRouter.get('/queue', optionalAuth, async (req, res) => {
  const unitId = String(req.query.unitId || '').trim()
  const queueDate = String(req.query.date || new Date().toISOString().slice(0, 10))

  const clauses = ['queue_date = ?']
  const params: unknown[] = [queueDate]
  if (unitId) {
    clauses.push('unit_id = ?')
    params.push(unitId)
  }

  const tickets = await queryRows<RowDataPacket[]>(
    `SELECT * FROM epila_tickets
     WHERE ${clauses.join(' AND ')}
     ORDER BY
       CASE status WHEN 'SERVING' THEN 0 WHEN 'CALLING' THEN 1 WHEN 'WAITING' THEN 2 ELSE 3 END,
       CASE priority_lane WHEN 'NONE' THEN 1 ELSE 0 END,
       sort_order ASC, id ASC`,
    params
  )

  // Public unauthenticated display (#display) masks full names to initials for RA 10173 privacy!
  const items = tickets.map((t) => {
    const isOwner = req.user?.role === 'RESIDENT' && req.user?.residentId === Number(t.resident_id)
    const isStaff = req.user && req.user.role !== 'RESIDENT'
    const displayName =
      isOwner || isStaff
        ? t.resident_name
        : String(t.resident_name)
            .split(' ')
            .map((part) => (part ? part[0] + '.' : ''))
            .join(' ')
    return {
      ...t,
      resident_name: displayName,
    }
  })

  res.json({ queueDate, items })
})

schedulesRouter.post(
  '/queue/join',
  requireAuth,
  requireRole('RESIDENT', 'ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const schema = z.object({
      residentId: z.number().int().positive().optional(),
      residentName: z.string().min(2).max(160).optional(),
      unitId: z.string().min(1).max(40),
      purpose: z.string().min(2).max(120),
      priorityLane: z.enum(['NONE', 'SENIOR', 'PWD', 'PREGNANT']).optional(),
    })

    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid queue request.' })
      return
    }
    const d = parsed.data
    const queueDate = new Date().toISOString().slice(0, 10)

    const unitRows = await queryRows<RowDataPacket[]>('SELECT * FROM rolling_botika_units WHERE id = ? LIMIT 1', [d.unitId])
    if (unitRows.length === 0) {
      res.status(404).json({ error: 'UNIT_NOT_FOUND', message: 'Selected Rolling Botika unit not found.' })
      return
    }
    const unit = unitRows[0]
    if (unit.status === 'CLOSED') {
      res.status(400).json({ error: 'UNIT_CLOSED', message: `${unit.name} is currently closed for E-Pila.` })
      return
    }

    const resId = req.user!.role === 'RESIDENT' ? req.user!.residentId : d.residentId || null
    const resName = req.user!.role === 'RESIDENT' ? req.user!.fullName : d.residentName || 'Walk-in Resident'

    if (req.user!.role === 'RESIDENT' && resId) {
      const existingActive = await queryRows<RowDataPacket[]>(
        `SELECT ticket_number FROM epila_tickets
         WHERE resident_id = ? AND queue_date = ? AND status IN ('WAITING','CALLING','SERVING') LIMIT 1`,
        [resId, queueDate]
      )
      if (existingActive.length > 0) {
        res.status(409).json({
          error: 'ALREADY_IN_QUEUE',
          message: `You already hold active E-Pila ticket ${existingActive[0].ticket_number} today.`,
        })
        return
      }
    }

    const countRows = await queryRows<(RowDataPacket & { m: number })[]>(
      'SELECT COALESCE(MAX(sort_order), 0) AS m FROM epila_tickets WHERE unit_id = ? AND queue_date = ?',
      [d.unitId, queueDate]
    )
    const nextOrder = Number(countRows[0]?.m ?? 0) + 1
    const prefix = d.priorityLane && d.priorityLane !== 'NONE' ? 'P' : 'A'
    const ticketNumber = `${prefix}-${String(nextOrder).padStart(3, '0')}`
    const lane = /medicine|botika|dispens/i.test(d.purpose)
      ? 'Pharmacy'
      : /vaccin|immun/i.test(d.purpose)
        ? 'Vaccination'
        : /screen|sugar|bp|vision/i.test(d.purpose)
          ? 'Screening'
          : 'Consultation'

    const ins = await execSql(
      `INSERT INTO epila_tickets
       (ticket_number, resident_id, resident_name, unit_id, unit_name, barangay, purpose, lane, priority_lane, status, sort_order, queue_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?)`,
      [
        ticketNumber,
        resId,
        resName,
        d.unitId,
        unit.name,
        unit.barangay,
        d.purpose,
        lane,
        d.priorityLane || 'NONE',
        nextOrder,
        queueDate,
      ]
    )

    res.status(201).json({ id: ins.insertId, ticketNumber, status: 'WAITING', sortOrder: nextOrder })
  }
)

// Call Next Ticket in E-Pila + Real-Time Resident Web Push & SMS Notifications
schedulesRouter.post(
  '/queue/:unitId/call-next',
  requireAuth,
  requireRole('ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'),
  async (req, res) => {
    const unitId = String(req.params.unitId)
    const laneFilter = String(req.body?.lane || '').trim()
    const queueDate = new Date().toISOString().slice(0, 10)

    // Complete any currently SERVING/CALLING ticket first
    const currentServing = await queryRows<RowDataPacket[]>(
      `SELECT id FROM epila_tickets WHERE unit_id = ? AND queue_date = ? AND status IN ('SERVING','CALLING')`,
      [unitId, queueDate]
    )
    if (currentServing.length > 0) {
      await execSql(
        `UPDATE epila_tickets SET status = 'COMPLETED', completed_at = UTC_TIMESTAMP(), row_version = row_version + 1
         WHERE unit_id = ? AND queue_date = ? AND status IN ('SERVING','CALLING')`,
        [unitId, queueDate]
      )
      await execSql('UPDATE rolling_botika_units SET served_today = served_today + ? WHERE id = ?', [currentServing.length, unitId])
    }

    const waitingClauses = ["unit_id = ? AND queue_date = ? AND status = 'WAITING'"]
    const waitingParams: unknown[] = [unitId, queueDate]
    if (laneFilter) {
      waitingClauses.push('lane = ?')
      waitingParams.push(laneFilter)
    }

    const waiting = await queryRows<RowDataPacket[]>(
      `SELECT t.*, u.id AS resident_user_id, r.contact_number
       FROM epila_tickets t
       LEFT JOIN residents r ON r.id = t.resident_id
       LEFT JOIN users u ON u.resident_id = t.resident_id
       WHERE ${waitingClauses.join(' AND ')}
       ORDER BY CASE t.priority_lane WHEN 'NONE' THEN 1 ELSE 0 END, t.sort_order ASC, t.id ASC`,
      waitingParams
    )

    if (waiting.length === 0) {
      await execSql('UPDATE rolling_botika_units SET now_serving_number = NULL WHERE id = ?', [unitId])
      await cacheService.invalidatePrefix('public:schedules')
      res.json({ called: null, message: 'No waiting tickets in queue.' })
      return
    }

    const nextTicket = waiting[0]
    await execSql(
      `UPDATE epila_tickets SET status = 'SERVING', called_at = UTC_TIMESTAMP(), row_version = row_version + 1 WHERE id = ?`,
      [nextTicket.id]
    )
    await execSql("UPDATE rolling_botika_units SET now_serving_number = ?, status = 'IN_PROGRESS' WHERE id = ?", [
      nextTicket.ticket_number,
      unitId,
    ])
    await cacheService.invalidatePrefix('public:schedules')

    // Notify resident now being served
    if (nextTicket.resident_user_id) {
      await notificationService.dispatch({
        userId: Number(nextTicket.resident_user_id),
        category: 'EPILA_QUEUE',
        title: `Now Serving Ticket ${nextTicket.ticket_number}!`,
        body: `Please proceed to ${nextTicket.unit_name} (${nextTicket.lane} counter).`,
        actionUrl: '/#my-booking',
        smsPhone: nextTicket.contact_number ? String(nextTicket.contact_number) : null,
      })
    }

    // Notify up to 2 upcoming residents whose turn is approaching
    for (let i = 1; i <= Math.min(2, waiting.length - 1); i++) {
      const up = waiting[i]
      if (up.resident_user_id) {
        await notificationService.dispatch({
          userId: Number(up.resident_user_id),
          category: 'EPILA_QUEUE',
          title: `E-Pila Turn Approaching (${up.ticket_number})`,
          body: `You are #${i} in line at ${up.unit_name}. Please be ready near the service area.`,
          actionUrl: '/#my-booking',
          smsPhone: up.contact_number ? String(up.contact_number) : null,
        })
      }
    }

    res.json({ called: { ...nextTicket, status: 'SERVING' } })
  }
)

schedulesRouter.patch('/queue/tickets/:ticketId', requireAuth, async (req, res) => {
  const ticketId = Number(req.params.ticketId)
  const rows = await queryRows<RowDataPacket[]>('SELECT * FROM epila_tickets WHERE id = ? LIMIT 1', [ticketId])
  if (rows.length === 0) {
    res.status(404).json({ error: 'TICKET_NOT_FOUND', message: 'Queue ticket not found.' })
    return
  }
  const t = rows[0]

  if (req.user!.role === 'RESIDENT') {
    if (req.user!.residentId !== Number(t.resident_id) || req.body?.status !== 'CANCELLED') {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Residents may only leave their own queue ticket.' })
      return
    }
    await execSql("UPDATE epila_tickets SET status = 'CANCELLED', row_version = row_version + 1 WHERE id = ?", [ticketId])
    res.json({ ok: true })
    return
  }

  if (!['ADMIN', 'PHARMACIST', 'ROLLING_BOTIKA_STAFF'].includes(req.user!.role)) {
    res.status(403).json({ error: 'FORBIDDEN_ROLE', message: 'Not permitted to manage E-Pila queue.' })
    return
  }

  const schema = z.object({
    status: z.enum(['WAITING', 'CALLING', 'SERVING', 'COMPLETED', 'NO_SHOW', 'CANCELLED']),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid ticket status required.' })
    return
  }

  if (parsed.data.status === 'COMPLETED') {
    await execSql(
      "UPDATE epila_tickets SET status = 'COMPLETED', completed_at = UTC_TIMESTAMP(), row_version = row_version + 1 WHERE id = ?",
      [ticketId]
    )
    await execSql('UPDATE rolling_botika_units SET served_today = served_today + 1, now_serving_number = NULL WHERE id = ?', [
      t.unit_id,
    ])
  } else if (parsed.data.status === 'NO_SHOW' && Number(t.recall_count) === 0) {
    // First missed call pushes back 3 spots & increments recall_count; second marks NO_SHOW
    await execSql(
      "UPDATE epila_tickets SET status = 'WAITING', recall_count = 1, priority_lane = 'NONE', sort_order = sort_order + 3, row_version = row_version + 1 WHERE id = ?",
      [ticketId]
    )
    await execSql('UPDATE rolling_botika_units SET now_serving_number = NULL WHERE id = ?', [t.unit_id])
  } else {
    await execSql('UPDATE epila_tickets SET status = ?, row_version = row_version + 1 WHERE id = ?', [
      parsed.data.status,
      ticketId,
    ])
    if (parsed.data.status === 'NO_SHOW' || parsed.data.status === 'CANCELLED') {
      await execSql('UPDATE rolling_botika_units SET now_serving_number = NULL WHERE id = ?', [t.unit_id])
    }
  }

  await cacheService.invalidatePrefix('public:schedules')
  res.json({ ok: true })
})
