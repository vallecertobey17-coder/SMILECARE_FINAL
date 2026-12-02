import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { closePool, execSql, pool, queryRows, runMigrations } from '../db.js'
import { computeBatchStatus } from '../services/inventoryService.js'

function offsetDays(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export async function seedDatabase() {
  await runMigrations()

  const existingUsers = await queryRows<(RowDataPacket & { cnt: number })[]>('SELECT COUNT(*) AS cnt FROM users')
  if (Number(existingUsers[0]?.cnt ?? 0) > 0) {
    console.log('[seed] Database already seeded. Skipping duplicate seed.')
    return
  }

  const defaultPwHash = await bcrypt.hash('SmileCare2026', 12)

  // 1. Seed Taytay Residents across all 5 barangays
  const residentsSeed = [
    {
      qr: 'SC-TAY-2026-018429',
      name: 'AJ F. Alanzalon',
      email: 'aj@smilecare.demo',
      barangay: 'San Juan',
      birth: '1999-05-14',
      sex: 'Male',
      phone: '09171234501',
      address: 'Blk 4 Lot 12, San Juan, Taytay, Rizal',
      prio: 'NONE',
      status: 'APPROVED',
      walkin: 0,
    },
    {
      qr: 'SC-TAY-2026-018430',
      name: 'Maria Clara Dela Cruz',
      email: 'maria@smilecare.demo',
      barangay: 'Dolores',
      birth: '1958-11-03',
      sex: 'Female',
      phone: '09182345602',
      address: '45 Rizal Ave., Brgy. Dolores, Taytay, Rizal',
      prio: 'SENIOR',
      status: 'APPROVED',
      walkin: 0,
    },
    {
      qr: 'SC-TAY-2026-018431',
      name: 'Roberto Mendoza',
      email: 'roberto@smilecare.demo',
      barangay: 'Sta. Ana',
      birth: '1984-02-19',
      sex: 'Male',
      phone: '09193456703',
      address: 'Lupang Arenda Phase 2, Brgy. Sta. Ana, Taytay, Rizal',
      prio: 'NONE',
      status: 'PENDING',
      walkin: 0,
    },
    {
      qr: 'SC-TAY-2026-018432',
      name: 'Lorna P. Bautista',
      email: 'lorna.bautista@example.ph',
      barangay: 'San Isidro',
      birth: '1961-08-22',
      sex: 'Female',
      phone: '09178881204',
      address: 'Purok 3, Brgy. San Isidro, Taytay, Rizal',
      prio: 'SENIOR',
      status: 'APPROVED',
      walkin: 0,
    },
    {
      qr: 'SC-TAY-2026-018433',
      name: 'Elena R. Villanueva',
      email: 'elena.v@example.ph',
      barangay: 'Muzon',
      birth: '1996-04-10',
      sex: 'Female',
      phone: '09205554305',
      address: '18 National Rd., Brgy. Muzon, Taytay, Rizal',
      prio: 'PREGNANT',
      status: 'APPROVED',
      walkin: 0,
    },
    {
      qr: 'SC-TAY-2026-018434',
      name: 'Ramoncito G. Pascual',
      email: null,
      barangay: 'San Juan',
      birth: '1972-09-30',
      sex: 'Male',
      phone: '09164449906',
      address: 'Floodway East, Brgy. San Juan, Taytay, Rizal',
      prio: 'PWD',
      status: 'APPROVED',
      walkin: 1,
    },
  ]

  const resIds: number[] = []
  for (const r of residentsSeed) {
    const ins: ResultSetHeader = await execSql(
      `INSERT INTO residents
       (qr_code_id, full_name, email, barangay, birthdate, sex, contact_number, address, senior_pwd_pregnant,
        verification_status, id_document_name, is_walkin, privacy_consent_at, registered_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Taytay_Voter_ID.jpg', ?, UTC_TIMESTAMP(), ?)`,
      [r.qr, r.name, r.email, r.barangay, r.birth, r.sex, r.phone, r.address, r.prio, r.status, r.walkin, offsetDays(-30)]
    )
    resIds.push(ins.insertId)
  }

  // 2. Seed Users across all 5 authoritative roles (RESIDENT, ADMIN, DOCTOR, PHARMACIST, ROLLING_BOTIKA_STAFF)
  const usersSeed = [
    {
      username: 'aj',
      email: 'aj@smilecare.demo',
      name: 'AJ F. Alanzalon',
      role: 'RESIDENT',
      title: null,
      barangay: 'San Juan',
      resId: resIds[0],
    },
    {
      username: 'maria',
      email: 'maria@smilecare.demo',
      name: 'Maria Clara Dela Cruz',
      role: 'RESIDENT',
      title: null,
      barangay: 'Dolores',
      resId: resIds[1],
    },
    {
      username: 'roberto',
      email: 'roberto@smilecare.demo',
      name: 'Roberto Mendoza',
      role: 'RESIDENT',
      title: null,
      barangay: 'Sta. Ana',
      resId: resIds[2],
    },
    {
      username: 'admin',
      email: 'admin@smilecare.demo',
      name: 'Dr. Juan Santos',
      role: 'ADMIN',
      title: 'Municipal Health Officer',
      barangay: 'Dolores',
      resId: null,
    },
    {
      username: 'doctor',
      email: 'doctor@smilecare.demo',
      name: 'Dr. Barbara Pegg',
      role: 'DOCTOR',
      title: 'Municipal Health Physician',
      barangay: 'San Juan',
      resId: null,
    },
    {
      username: 'pharmacist',
      email: 'pharmacist@smilecare.demo',
      name: 'Ana Reyes, RPh',
      role: 'PHARMACIST',
      title: 'Chief Municipal Pharmacist',
      barangay: 'Dolores',
      resId: null,
    },
    {
      username: 'botika',
      email: 'botika@smilecare.demo',
      name: 'Mark Villanueva',
      role: 'ROLLING_BOTIKA_STAFF',
      title: 'Rolling Botika Field Coordinator',
      barangay: 'San Juan',
      resId: null,
    },
  ]

  const userIdsByRole: Record<string, number> = {}
  for (const u of usersSeed) {
    const ins = await execSql(
      `INSERT INTO users (username, email, password_hash, full_name, role, title, barangay, resident_id, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [u.username, u.email, defaultPwHash, u.name, u.role, u.title, u.barangay, u.resId]
    )
    if (!userIdsByRole[u.role]) userIdsByRole[u.role] = ins.insertId
  }

  // 3. Seed Rolling Botika Units & Health Centers (Strictly non-dental primary care)
  const unitsSeed = [
    {
      id: 'central',
      name: 'Taytay Municipal Health Office (Central)',
      kind: 'Central',
      barangay: 'Dolores',
      location: 'MHO Compound, Town Center, Brgy. Dolores',
      lat: 14.5575,
      lon: 121.1324,
      hours: '08:00 - 17:00',
      until: '17:00',
      status: 'OPEN',
      served: 48,
      nowServing: 'A-012',
      services: ['Free Consultation', 'Medicine Distribution', 'Vaccination & Immunization', 'Rapid Blood Sugar Screening'],
    },
    {
      id: 'unit-sj',
      name: 'Rolling Botika Van 1 • San Juan',
      kind: 'Rolling Botika',
      barangay: 'San Juan',
      location: 'San Juan Covered Court',
      lat: 14.5529,
      lon: 121.1362,
      hours: '08:00 - 15:00',
      until: '15:00',
      status: 'IN_PROGRESS',
      served: 64,
      nowServing: 'P-004',
      services: ['Medicine Distribution', 'Free Consultation', 'Blood Pressure & Vital Signs Screening', 'Rapid Blood Sugar Screening'],
    },
    {
      id: 'unit-sta',
      name: 'Rolling Botika Van 2 • Sta. Ana',
      kind: 'Rolling Botika',
      barangay: 'Sta. Ana',
      location: 'Lupang Arenda Multi-Purpose Hall',
      lat: 14.5398,
      lon: 121.1194,
      hours: '08:00 - 15:00',
      until: '15:00',
      status: 'OPEN',
      served: 29,
      nowServing: 'A-007',
      services: ['Medicine Distribution', 'Free Consultation', 'Vaccination & Immunization'],
    },
    {
      id: 'unit-si',
      name: 'Brgy. San Isidro Health Station',
      kind: 'Health Center',
      barangay: 'San Isidro',
      location: 'San Isidro Barangay Health Station',
      lat: 14.5688,
      lon: 121.1408,
      hours: '08:00 - 16:00',
      until: '16:00',
      status: 'OPEN',
      served: 19,
      nowServing: null,
      services: ['Free Consultation', 'Maternal & Child Immunization', 'Vision & Vital Signs Screening'],
    },
    {
      id: 'unit-muz',
      name: 'Rolling Botika • Muzon Stop',
      kind: 'Rolling Botika',
      barangay: 'Muzon',
      location: 'Muzon Barangay Covered Court',
      lat: 14.5416,
      lon: 121.1474,
      hours: '08:00 - 13:00',
      until: '13:00',
      status: 'CLOSED',
      served: 0,
      nowServing: null,
      services: ['Medicine Distribution', 'Blood Pressure & Vital Signs Screening', 'Vision & Vital Signs Screening'],
    },
  ]

  for (const u of unitsSeed) {
    await execSql(
      `INSERT INTO rolling_botika_units
       (id, name, kind, barangay, location, latitude, longitude, operating_hours, open_until, status, services_json, served_today, now_serving_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [u.id, u.name, u.kind, u.barangay, u.location, u.lat, u.lon, u.hours, u.until, u.status, JSON.stringify(u.services), u.served, u.nowServing]
    )
  }

  // 4. Seed Suppliers
  const sup1 = await execSql(
    `INSERT INTO suppliers (name, contact_person, phone, email, address, lead_time_days)
     VALUES ('Rizal Provincial Pharma Distributors', 'Engr. Noel Ramos', '09175001122', 'orders@rizalpharma.ph', 'Cainta-Taytay Corridor, Rizal', 5)`
  )
  await execSql(
    `INSERT INTO suppliers (name, contact_person, phone, email, address, lead_time_days)
     VALUES ('DOH Region IV-A Essential Meds Depot', 'Ms. Clarissa Lim, RPh', '09186003344', 'supply.calabarzon@doh.gov.ph', 'Calamba / Rizal Regional Hub', 7)`
  )

  // 5. Seed Medicines with ABC-VEN Classification
  const medsSeed = [
    { generic: 'Losartan Potassium', brand: 'Lifezar', form: 'tablet', strength: '50mg', cat: 'Antihypertensive', abc: 'A', ven: 'V', unit: 'tablets', reorder: 300, purpose: 'Blood pressure maintenance for hypertension', guide: 'Taken once daily as prescribed by an MHO physician.' },
    { generic: 'Amlodipine Besilate', brand: 'Norvasc-Gen', form: 'tablet', strength: '5mg', cat: 'Antihypertensive', abc: 'A', ven: 'V', unit: 'tablets', reorder: 250, purpose: 'Hypertension and angina management', guide: 'Taken once daily at the same time; monitor blood pressure.' },
    { generic: 'Metformin HCl', brand: 'Glucophage-Gen', form: 'tablet', strength: '500mg', cat: 'Antidiabetic', abc: 'A', ven: 'V', unit: 'tablets', reorder: 300, purpose: 'Type 2 diabetes blood glucose control', guide: 'Take with meals to reduce stomach upset, strictly per prescription.' },
    { generic: 'Paracetamol', brand: 'Biogesic-Gen', form: 'tablet', strength: '500mg', cat: 'Analgesic / Antipyretic', abc: 'B', ven: 'E', unit: 'tablets', reorder: 400, purpose: 'Fever and mild-to-moderate pain relief', guide: 'Every 4–6 hours as needed; do not exceed 4,000mg in 24 hours.' },
    { generic: 'Amoxicillin Trihydrate', brand: 'Himox-Gen', form: 'capsule', strength: '500mg', cat: 'Antibiotic', abc: 'A', ven: 'V', unit: 'capsules', reorder: 200, purpose: 'Bacterial respiratory and primary-care infections', guide: 'Requires doctor prescription; complete the full prescribed course.' },
    { generic: 'Ascorbic Acid (Vitamin C)', brand: 'Celin-Gen', form: 'tablet', strength: '500mg', cat: 'Vitamins & Nutrition', abc: 'C', ven: 'N', unit: 'tablets', reorder: 250, purpose: 'Immune support and vitamin C deficiency prevention', guide: 'Once daily with water after meals.' },
    { generic: 'Oral Rehydration Salts (ORS)', brand: 'Hydrite-Gen', form: 'sachet', strength: '20.5g', cat: 'Electrolyte Replacement', abc: 'B', ven: 'V', unit: 'sachets', reorder: 150, purpose: 'Fluid and electrolyte replacement during dehydration', guide: 'Dissolve 1 sachet in 1 liter of clean drinking water.' },
    { generic: 'Salbutamol Sulfate', brand: 'Ventolin-Gen', form: 'inhaler', strength: '100mcg/dose', cat: 'Bronchodilator', abc: 'A', ven: 'V', unit: 'inhalers', reorder: 40, purpose: 'Acute bronchospasm and asthma relief', guide: 'Use inhalation technique instructed by physician or pharmacist.' },
    { generic: 'Cetirizine Dihydrochloride', brand: 'Virlix-Gen', form: 'tablet', strength: '10mg', cat: 'Antihistamine', abc: 'C', ven: 'E', unit: 'tablets', reorder: 150, purpose: 'Allergic rhinitis and urticaria relief', guide: 'Once daily; may cause mild drowsiness.' },
    { generic: 'Ferrous Sulfate + Folic Acid', brand: 'HemaFolic', form: 'tablet', strength: '60mg/400mcg', cat: 'Maternal & Prenatals', abc: 'B', ven: 'E', unit: 'tablets', reorder: 200, purpose: 'Maternal iron-deficiency anemia prevention', guide: 'Once daily as advised during prenatal consultations.' },
  ]

  const medIds: number[] = []
  for (const m of medsSeed) {
    const ins = await execSql(
      `INSERT INTO medicines (generic_name, brand_name, dosage_form, strength, category, abc_class, ven_class, unit, reorder_level, purpose, usage_guidance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [m.generic, m.brand, m.form, m.strength, m.cat, m.abc, m.ven, m.unit, m.reorder, m.purpose, m.guide]
    )
    medIds.push(ins.insertId)
  }

  // 6. Seed Multi-Batch FEFO Inventory + Initial Immutable Ledger Entries
  const pharmUserId = userIdsByRole.PHARMACIST
  const botikaUserId = userIdsByRole.ROLLING_BOTIKA_STAFF

  const batchesSeed = [
    // Losartan: 2 batches (1 near-expiry 28d -> FEFO priority! 1 long-expiry 420d) + Van 1 batch
    { medIdx: 0, lot: 'LOS-2026-A1', exp: offsetDays(28), qty: 180, init: 200, unitId: 'central', loc: 'Shelf A-01 (FEFO Front)' },
    { medIdx: 0, lot: 'LOS-2027-B4', exp: offsetDays(420), qty: 650, init: 650, unitId: 'central', loc: 'Shelf A-02' },
    { medIdx: 0, lot: 'LOS-2026-A1', exp: offsetDays(28), qty: 120, init: 150, unitId: 'unit-sj', loc: 'Van 1 Bin A' },
    // Amlodipine: Low stock (140 <= 250 reorder) + 1 quarantined EXPIRED batch (-15d) to demonstrate FEFO quarantine!
    { medIdx: 1, lot: 'AML-2025-EXP', exp: offsetDays(-15), qty: 45, init: 100, unitId: 'central', loc: 'Quarantine Bin Q-1' },
    { medIdx: 1, lot: 'AML-2027-C2', exp: offsetDays(310), qty: 140, init: 200, unitId: 'central', loc: 'Shelf A-04' },
    // Metformin: 55-day near-expiry batch + long batch
    { medIdx: 2, lot: 'MET-2026-N2', exp: offsetDays(55), qty: 220, init: 250, unitId: 'central', loc: 'Shelf B-01' },
    { medIdx: 2, lot: 'MET-2027-K9', exp: offsetDays(480), qty: 500, init: 500, unitId: 'central', loc: 'Shelf B-02' },
    { medIdx: 2, lot: 'MET-2026-N2', exp: offsetDays(55), qty: 90, init: 100, unitId: 'unit-sj', loc: 'Van 1 Bin B' },
    // Paracetamol: Healthy stock across Central, Van 1, Van 2
    { medIdx: 3, lot: 'PAR-2027-P1', exp: offsetDays(365), qty: 900, init: 1000, unitId: 'central', loc: 'Shelf C-01' },
    { medIdx: 3, lot: 'PAR-2027-P1', exp: offsetDays(365), qty: 240, init: 300, unitId: 'unit-sj', loc: 'Van 1 Bin C' },
    { medIdx: 3, lot: 'PAR-2027-P1', exp: offsetDays(365), qty: 180, init: 200, unitId: 'unit-sta', loc: 'Van 2 Bin C' },
    // Amoxicillin: Low stock alert (95 <= 200 reorder)
    { medIdx: 4, lot: 'AMX-2027-M3', exp: offsetDays(290), qty: 95, init: 200, unitId: 'central', loc: 'Shelf D-01' },
    // Ascorbic Acid: Healthy + 78d near-expiry lot
    { medIdx: 5, lot: 'ASC-2026-V1', exp: offsetDays(78), qty: 310, init: 350, unitId: 'central', loc: 'Shelf E-01' },
    { medIdx: 5, lot: 'ASC-2027-V8', exp: offsetDays(510), qty: 800, init: 800, unitId: 'central', loc: 'Shelf E-02' },
    // ORS: Low stock (85 <= 150 reorder)
    { medIdx: 6, lot: 'ORS-2027-H2', exp: offsetDays(340), qty: 85, init: 200, unitId: 'central', loc: 'Shelf F-01' },
    // Salbutamol Inhaler: Healthy
    { medIdx: 7, lot: 'SAL-2027-S4', exp: offsetDays(275), qty: 62, init: 75, unitId: 'central', loc: 'Cold/Dry Cabinet 2' },
    // Cetirizine
    { medIdx: 8, lot: 'CET-2027-Z1', exp: offsetDays(400), qty: 410, init: 450, unitId: 'central', loc: 'Shelf C-04' },
    // Ferrous + Folic
    { medIdx: 9, lot: 'FER-2027-F6', exp: offsetDays(380), qty: 520, init: 550, unitId: 'central', loc: 'Shelf E-05' },
  ]

  const batchIds: number[] = []
  for (const b of batchesSeed) {
    const st = computeBatchStatus(b.exp, b.qty)
    const ins = await execSql(
      `INSERT INTO medicine_batches
       (medicine_id, batch_number, expiry_date, quantity_available, initial_quantity, supplier_source, storage_location, unit_id, status)
       VALUES (?, ?, ?, ?, ?, 'Rizal Provincial Pharma Distributors', ?, ?, ?)`,
      [medIds[b.medIdx], b.lot, b.exp, b.qty, b.init, b.loc, b.unitId, st]
    )
    batchIds.push(ins.insertId)

    // Record initial STOCK_IN ledger entry
    await execSql(
      `INSERT INTO inventory_ledger
       (ledger_id, medicine_id, batch_id, action_type, quantity_delta, balance_before, balance_after,
        reference_type, reference_id, reason_notes, performed_by_user_id, performed_by_name, performed_by_role, source_mode, idempotency_key)
       VALUES (?, ?, ?, 'STOCK_IN', ?, 0, ?, 'DELIVERY_RECEIPT', ?, 'Initial MHO verified batch receipt', ?, 'Ana Reyes, RPh', 'PHARMACIST', 'ONLINE', ?)`,
      [crypto.randomUUID(), medIds[b.medIdx], ins.insertId, b.init, b.init, `DR-${b.lot}`, pharmUserId, crypto.randomUUID()]
    )

    // If initial > current qty, record a historical DISPENSE_OUT or EXPIRED_DISPOSAL so ledger math balances 100%!
    if (b.init > b.qty) {
      const diff = b.init - b.qty
      const isExp = b.lot.includes('EXP')
      await execSql(
        `INSERT INTO inventory_ledger
         (ledger_id, medicine_id, batch_id, action_type, quantity_delta, balance_before, balance_after,
          reference_type, reference_id, reason_notes, performed_by_user_id, performed_by_name, performed_by_role, source_mode, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ONLINE', ?)`,
        [
          crypto.randomUUID(),
          medIds[b.medIdx],
          ins.insertId,
          isExp ? 'EXPIRED_DISPOSAL' : 'DISPENSE_OUT',
          -diff,
          b.init,
          b.qty,
          isExp ? 'MANUAL_AUDIT' : 'DISPENSING_TX',
          isExp ? 'QA-EXP-01' : 'SC-HIST-001',
          isExp ? 'Quarantined expired lot disposal' : 'Rolling Botika barangay outreach dispensing',
          isExp ? pharmUserId : botikaUserId,
          isExp ? 'Ana Reyes, RPh' : 'Mark Villanueva',
          isExp ? 'PHARMACIST' : 'ROLLING_BOTIKA_STAFF',
          crypto.randomUUID(),
        ]
      )
    }
  }

  // Record sample historical dispensing_transactions (32 days ago so AJ can also test live dispensing without hitting 25-day cooldown immediately, plus 1 recent claim 5 days ago on Maria to demonstrate cooldown warning!)
  await pool.query(
    `INSERT INTO dispensing_transactions
     (tx_ref, resident_id, medicine_id, batch_id, quantity_dispensed, prescribed_by, dispensed_by_user_id, dispensed_by_name, unit_id, barangay_location, notes, source_mode, idempotency_key, created_at)
     VALUES
     ('SC-HIST-001', ?, ?, ?, 30, 'Dr. Barbara Pegg', ?, 'Mark Villanueva', 'unit-sj', 'San Juan', '30-day hypertension maintenance', 'ONLINE', ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL 32 DAY)),
     ('SC-HIST-002', ?, ?, ?, 30, 'Dr. Barbara Pegg', ?, 'Ana Reyes, RPh', 'central', 'Dolores', 'Senior citizen maintenance pack', 'ONLINE', ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL 5 DAY))`,
    [
      resIds[0],
      medIds[0],
      batchIds[2],
      botikaUserId,
      crypto.randomUUID(),
      resIds[1],
      medIds[0],
      batchIds[0],
      pharmUserId,
      crypto.randomUUID(),
    ]
  )

  // Seed 1 pending Supply Order
  await execSql(
    `INSERT INTO supply_orders (po_ref, medicine_id, medicine_label, quantity, unit, supplier_id, supplier_name, requested_by, status, notes)
     VALUES ('PO-2026-AMX01', ?, 'Amoxicillin Trihydrate 500mg', 500, 'capsules', ?, 'Rizal Provincial Pharma Distributors', 'Dr. Barbara Pegg', 'REQUESTED', 'Restock for upcoming Sta. Ana & San Juan Rolling Botika outreach')`,
    [medIds[4], sup1.insertId]
  )

  // 7. Seed Schedules (Strictly Primary Care, Screening, Vaccination, Medicine Distribution — zero dental)
  const schedulesSeed = [
    { name: 'Rolling Botika Outreach & Medicine Distribution', cat: 'Medicine Distribution', brgy: 'San Juan', loc: 'San Juan Covered Court', unit: 'unit-sj', date: offsetDays(0), start: '08:00', end: '15:00', cap: 80, booked: 34, doc: 'Dr. Barbara Pegg', status: 'ONGOING' },
    { name: 'Primary Care & Hypertension Consultation', cat: 'Free Consultation', brgy: 'Sta. Ana', loc: 'Lupang Arenda Multi-Purpose Hall', unit: 'unit-sta', date: offsetDays(1), start: '08:00', end: '14:00', cap: 60, booked: 22, doc: 'Dr. Barbara Pegg', status: 'SCHEDULED' },
    { name: 'Rapid Blood Sugar & Vital Signs Screening', cat: 'Rapid Blood Sugar Screening', brgy: 'Dolores', loc: 'Dolores Municipal Plaza', unit: 'central', date: offsetDays(2), start: '07:30', end: '12:00', cap: 70, booked: 19, doc: 'Dr. Juan Santos', status: 'SCHEDULED' },
    { name: 'Community Immunization & Senior Flu Drive', cat: 'Vaccination & Immunization', brgy: 'San Isidro', loc: 'San Isidro Barangay Health Station', unit: 'unit-si', date: offsetDays(4), start: '08:00', end: '15:00', cap: 90, booked: 41, doc: 'Dr. Barbara Pegg', status: 'SCHEDULED' },
    { name: 'Rolling Botika & Vision/Vital Signs Screening', cat: 'Vision & Vital Signs Screening', brgy: 'Muzon', loc: 'Muzon Barangay Covered Court', unit: 'unit-muz', date: offsetDays(6), start: '08:00', end: '13:00', cap: 60, booked: 15, doc: 'Dr. Juan Santos', status: 'SCHEDULED' },
  ]

  const schedIds: number[] = []
  for (const s of schedulesSeed) {
    const ins = await execSql(
      `INSERT INTO schedules (name, category, barangay, location, unit_id, schedule_date, start_time, end_time, capacity, booked_count, doctor_name, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [s.name, s.cat, s.brgy, s.loc, s.unit, s.date, s.start, s.end, s.cap, s.booked, s.doc, s.status]
    )
    schedIds.push(ins.insertId)
  }

  // 8. Seed Appointments & Live E-Pila Tickets
  await execSql(
    `INSERT INTO appointments (appt_ref, resident_id, schedule_id, service_name, barangay, location, appointment_date, time_slot, doctor_name, status)
     VALUES
     ('APT-SJ101', ?, ?, 'Primary Care & Hypertension Consultation', 'Sta. Ana', 'Lupang Arenda Multi-Purpose Hall', ?, '09:30 - 10:00', 'Dr. Barbara Pegg', 'CONFIRMED'),
     ('APT-DL102', ?, ?, 'Rapid Blood Sugar & Vital Signs Screening', 'Dolores', 'Dolores Municipal Plaza', ?, '08:30 - 09:00', 'Dr. Juan Santos', 'PENDING')`,
    [resIds[0], schedIds[1], offsetDays(1), resIds[1], schedIds[2], offsetDays(2)]
  )

  const today = offsetDays(0)
  await execSql(
    `INSERT INTO epila_tickets
     (ticket_number, resident_id, resident_name, unit_id, unit_name, barangay, purpose, lane, priority_lane, status, sort_order, queue_date)
     VALUES
     ('P-004', ?, 'Maria Clara Dela Cruz', 'unit-sj', 'Rolling Botika Van 1 • San Juan', 'San Juan', 'Medicine Distribution', 'Pharmacy', 'SENIOR', 'SERVING', 1, ?),
     ('P-005', ?, 'Elena R. Villanueva', 'unit-sj', 'Rolling Botika Van 1 • San Juan', 'San Juan', 'Free Consultation', 'Consultation', 'PREGNANT', 'WAITING', 2, ?),
     ('A-018', ?, 'AJ F. Alanzalon', 'unit-sj', 'Rolling Botika Van 1 • San Juan', 'San Juan', 'Free Consultation', 'Consultation', 'NONE', 'WAITING', 3, ?),
     ('A-007', ?, 'Ramoncito G. Pascual', 'unit-sta', 'Rolling Botika Van 2 • Sta. Ana', 'Sta. Ana', 'Medicine Distribution', 'Pharmacy', 'PWD', 'SERVING', 1, ?)`,
    [resIds[1], today, resIds[4], today, resIds[0], today, resIds[5], today]
  )

  // 9. Seed Consultations & Vaccinations
  await execSql(
    `INSERT INTO consultations
     (resident_id, consultation_type, consultation_date, barangay, provider_name, recorded_by_user_id, bp_systolic, bp_diastolic, blood_sugar_mgdl, temperature_c, weight_kg, chief_complaint, assessment, recommendation, follow_up_date)
     VALUES
     (?, 'Free Consultation', ?, 'San Juan', 'Dr. Barbara Pegg', ?, 138, 88, 104, 36.6, 68.5, 'Occasional morning headache', 'Stage 1 elevated blood pressure; fasting glucose normal', 'Continue low-sodium diet, daily BP log, Losartan 50mg OD', ?),
     (?, 'Rapid Blood Sugar Screening', ?, 'Dolores', 'Dr. Barbara Pegg', ?, 146, 92, 134, 36.5, 59.0, 'Routine senior citizen check', 'Elevated fasting blood glucose and Stage 2 hypertension', 'Continue Metformin 500mg and Losartan 50mg; follow-up in 2 weeks', ?),
     (?, 'Vision & Vital Signs Screening', ?, 'San Isidro', 'Dr. Juan Santos', ?, 122, 78, 96, 36.7, 61.2, 'Routine wellness check', 'Stable vital signs; mild presbyopia', 'Reading glasses referral; annual wellness screening', NULL)`,
    [
      resIds[0],
      offsetDays(-14),
      userIdsByRole.DOCTOR,
      offsetDays(14),
      resIds[1],
      offsetDays(-7),
      userIdsByRole.DOCTOR,
      offsetDays(7),
      resIds[3],
      offsetDays(-5),
      userIdsByRole.ADMIN,
    ]
  )

  await execSql(
    `INSERT INTO vaccinations
     (resident_id, vaccine_name, dose_number, lot_number, site, vaccination_date, next_due_date, barangay, administered_by, recorded_by_user_id, notes)
     VALUES
     (?, 'Influenza Quadrivalent (2026)', 'Annual Dose', 'FLU-26-881', 'Left deltoid', ?, ?, 'San Juan', 'Dr. Barbara Pegg', ?, 'No adverse reaction observed after 15-min monitoring'),
     (?, 'Pneumococcal Conjugate (PCV13)', 'Dose 1', 'PCV-26-412', 'Right deltoid', ?, NULL, 'Dolores', 'Dr. Barbara Pegg', ?, 'Senior citizen immunization drive'),
     (?, 'Tetanus Diphtheria (Td)', 'Dose 2', 'TD-26-109', 'Left deltoid', ?, ?, 'Muzon', 'Dr. Barbara Pegg', ?, 'Maternal prenatal protection')`,
    [
      resIds[0],
      offsetDays(-45),
      offsetDays(320),
      userIdsByRole.DOCTOR,
      resIds[1],
      offsetDays(-20),
      userIdsByRole.DOCTOR,
      resIds[4],
      offsetDays(-10),
      offsetDays(20),
      userIdsByRole.DOCTOR,
    ]
  )

  // 10. Seed Pinned Announcements (with our curated WebP community healthcare imagery!)
  await execSql(
    `INSERT INTO announcements
     (title, summary, body, category, barangay, image_url, cta_label, cta_route, is_pinned, published_date, author_name)
     VALUES
     ('Rolling Botika Now Serving Brgy. San Juan & Sta. Ana', 'Free primary-care consultations, blood pressure & blood sugar checks, and FEFO-verified maintenance medicines closer to your home.', 'The Taytay Municipal Health Office Rolling Botika vans are deployed today at San Juan Covered Court and Lupang Arenda Multi-Purpose Hall (8:00 AM – 3:00 PM). Bring your verified SMILECare QR Health ID and latest prescription to join E-Pila with zero long waiting lines.', 'SCHEDULE', 'San Juan', '/images/rolling-botika-outreach.webp', 'Check Schedule & Map', 'my-schedule', 1, ?, 'Taytay Municipal Health Office'),
     ('Free Hypertension & Diabetes Screening Week', 'Early detection and maintenance medicine refills under Taytay Serbisyong May Ngiti! public health program.', 'Residents aged 40 and above, Senior Citizens, and PWDs are invited to visit any Rolling Botika stop or Barangay Health Station for free blood pressure monitoring, rapid fasting blood sugar screening, and physician consultation.', 'PROGRAM', NULL, '/images/community-consultation.webp', 'Book Consultation', 'my-booking', 1, ?, 'Dr. Juan Santos, MHO'),
     ('Community Senior & Maternal Immunization Drive', 'Free Influenza, Pneumococcal, and Prenatal Td vaccines at Brgy. San Isidro Health Station.', 'Protect your family this season. Pre-register through SMILECare Appointment & E-Pila to reserve your vaccination slot and automatically record your digital immunization history.', 'ADVISORY', 'San Isidro', '/images/vaccination-drive.webp', 'Reserve Slot', 'my-booking', 1, ?, 'Taytay Municipal Health Office')`,
    [offsetDays(0), offsetDays(-1), offsetDays(-3)]
  )

  // 11. Seed Non-Dental MHO Knowledge Base
  await execSql(
    `INSERT INTO knowledge_base (category, question, answer, keywords)
     VALUES
     ('Rolling Botika', 'What services are offered by Taytay Rolling Botika?', 'Taytay Rolling Botika is a mobile public healthcare and pharmacy initiative of the Municipal Health Office (MHO) under Serbisyong May Ngiti! It provides free primary-care medical consultations, blood pressure & vital signs checks, rapid blood sugar screenings, community vaccinations, and free essential maintenance medicines.', 'what is rolling botika, services, ano ang rolling botika'),
     ('Medicines & FEFO', 'How do I claim free maintenance medicines?', 'Present your verified SMILECare QR Health ID and a valid MHO or government physician prescription at the Central MHO Dispensary or any active Rolling Botika van. All medicines follow strict WHO/FDA First-Expiry, First-Out (FEFO) quality checks.', 'claim medicine, free medicine, losartan, amlodipine, metformin, prescription'),
     ('E-Pila Queue', 'How does priority queuing work in E-Pila?', 'Senior Citizens, Persons with Disability (PWDs), and Pregnant women receive Priority Lane tickets (P-###) and are automatically called ahead in accordance with Philippine law.', 'priority, senior, pwd, pregnant, epila, queue'),
     ('Verification', 'How long does Resident ID verification take?', 'Upload a clear photo of any government-issued ID or Barangay Certificate showing your Taytay, Rizal address. MHO administrators review and approve verifications within 1 business day.', 'verify, id, pending, barangay certificate')`
  )

  // 12. Seed initial notification for Admin/Pharmacist about Amlodipine & Amoxicillin low stock
  await execSql(
    `INSERT INTO notifications (user_id, role_target, category, title, body, action_url)
     VALUES
     (NULL, 'PHARMACIST', 'LOW_STOCK', 'Low Stock Alert: Amoxicillin 500mg & Amlodipine 5mg', 'Amoxicillin (95 caps) and Amlodipine (140 tabs) are below MHO reorder thresholds. Review pending PO-2026-AMX01.', '/#inventory'),
     (NULL, 'ADMIN', 'NEAR_EXPIRY', 'FEFO Watchlist: Losartan Batch LOS-2026-A1', 'Batch LOS-2026-A1 expires in 28 days and is automatically prioritized first in FEFO dispensing.', '/#inventory')`
  )

  console.log('[seed] Taytay MHO SMILECare database seeded successfully!')
}

const isMain = process.argv[1]?.endsWith('seed.js') || process.argv[1]?.endsWith('seed.ts')
if (isMain) {
  seedDatabase()
    .then(() => closePool())
    .catch((err) => {
      console.error('[seed] Failed:', err)
      process.exit(1)
    })
}
