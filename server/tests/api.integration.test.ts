import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import request from 'supertest'
import type { RowDataPacket } from 'mysql2/promise'
import { createApp } from '../src/app.js'
import { closePool, execSql, queryRows } from '../src/db.js'
import { seedDatabase } from '../src/scripts/seed.js'
import { canonicalJson } from '../src/services/syncService.js'
import { stopTelemetryScheduler } from '../src/middleware/telemetry.js'
import { cacheService } from '../src/services/cacheService.js'

const app = createApp()

function sha256(obj: Record<string, unknown>): string {
  return crypto.createHash('sha256').update(canonicalJson(obj)).digest('hex')
}

function offsetDays(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

describe('SMILECare Full-Stack Integration Suite (RBAC, FEFO Ledger, Offline Sync, Push & Telemetry)', () => {
  let adminToken = ''
  let doctorToken = ''
  let pharmacistToken = ''
  let botikaToken = ''
  let residentAjToken = ''
  let residentAjId = 0
  let residentMariaId = 0

  before(async () => {
    await seedDatabase()
  })

  after(async () => {
    stopTelemetryScheduler()
    await cacheService.close()
    await closePool()
  })

  it('1. Health & Schema Versioning endpoint returns live versions and MySQL connectivity', async () => {
    const res = await request(app).get('/api/v1/health')
    assert.equal(res.status, 200)
    assert.equal(res.body.status, 'ok')
    assert.equal(res.body.dbConnected, true)
    assert.ok(res.body.APP_VERSION)
    assert.ok(res.body.API_VERSION)
    assert.ok(res.body.DB_SCHEMA_VERSION)
    assert.ok(res.body.SW_CACHE_VERSION)
  })

  it('2. Unified Login detects authoritative MySQL roles & issues HttpOnly SameSite=Strict cookies', async () => {
    const unauth = await request(app).get('/api/v1/residents')
    assert.equal(unauth.status, 401)

    const loginRole = async (identifier: string, expectedRole: string) => {
      const r = await request(app).post('/api/v1/auth/login').send({ identifier, password: 'SmileCare2026' })
      assert.equal(r.status, 200, `Login failed for ${identifier}: ${JSON.stringify(r.body)}`)
      assert.equal(r.body.user.role, expectedRole)
      const setCookie = r.headers['set-cookie'] as unknown as string[]
      assert.ok(Array.isArray(setCookie) && setCookie.some((c) => c.includes('smilecare_access=') && c.includes('HttpOnly')))
      return r.body
    }

    const adminLogin = await loginRole('admin@smilecare.demo', 'ADMIN')
    adminToken = adminLogin.accessToken

    const docLogin = await loginRole('doctor@smilecare.demo', 'DOCTOR')
    doctorToken = docLogin.accessToken

    const pharmLogin = await loginRole('pharmacist@smilecare.demo', 'PHARMACIST')
    pharmacistToken = pharmLogin.accessToken

    const botikaLogin = await loginRole('botika@smilecare.demo', 'ROLLING_BOTIKA_STAFF')
    botikaToken = botikaLogin.accessToken

    const ajLogin = await loginRole('aj@smilecare.demo', 'RESIDENT')
    residentAjToken = ajLogin.accessToken
    residentAjId = ajLogin.user.residentId

    const mariaLogin = await loginRole('maria@smilecare.demo', 'RESIDENT')
    residentMariaId = mariaLogin.user.residentId

    // Block self-registration privilege escalation attempt
    const esc = await request(app).post('/api/v1/auth/register-resident').send({
      fullName: 'Attacker',
      email: 'attacker@example.com',
      password: 'Password123!',
      role: 'ADMIN',
    })
    assert.equal(esc.status, 403)
  })

  it('3. Strict 5-Role Permission Matrix & IDOR protection enforce 403 and log security_audit_logs', async () => {
    // Resident can read OWN record
    const own = await request(app)
      .get(`/api/v1/residents/${residentAjId}`)
      .set('Authorization', `Bearer ${residentAjToken}`)
    assert.equal(own.status, 200)
    assert.equal(own.body.resident.id, residentAjId)

    // Resident CANNOT read ANOTHER resident's record (IDOR blocked -> 403)
    const idor = await request(app)
      .get(`/api/v1/residents/${residentMariaId}`)
      .set('Authorization', `Bearer ${residentAjToken}`)
    assert.equal(idor.status, 403)
    assert.equal(idor.body.error, 'IDOR_FORBIDDEN')

    // Pharmacist CANNOT read Consultations or Vaccinations or Admin Staff
    const pharmConsult = await request(app)
      .get('/api/v1/consultations')
      .set('Authorization', `Bearer ${pharmacistToken}`)
    assert.equal(pharmConsult.status, 403)

    const pharmVacc = await request(app)
      .get('/api/v1/vaccinations')
      .set('Authorization', `Bearer ${pharmacistToken}`)
    assert.equal(pharmVacc.status, 403)

    const pharmStaff = await request(app)
      .get('/api/v1/admin/staff')
      .set('Authorization', `Bearer ${pharmacistToken}`)
    assert.equal(pharmStaff.status, 403)

    // Rolling Botika Staff CANNOT access Analytics or Admin Sync Conflicts
    const botikaAnalytics = await request(app)
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${botikaToken}`)
    assert.equal(botikaAnalytics.status, 403)

    // Doctor CAN read Inventory & Dispensing, but CANNOT execute FEFO Dispense
    const docDispense = await request(app)
      .post('/api/v1/dispensing')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        residentId: residentAjId,
        lines: [{ medicineId: 1, quantity: 5 }],
        barangayLocation: 'San Juan',
      })
    assert.equal(docDispense.status, 403)

    // Verify IDOR_BLOCKED & ACCESS_DENIED_403 written to security_audit_logs
    const audits = await queryRows<RowDataPacket[]>(
      "SELECT event_type FROM security_audit_logs WHERE event_type IN ('IDOR_BLOCKED', 'ACCESS_DENIED_403')"
    )
    assert.ok(audits.length >= 2)
  })

  it('4. Multi-Batch FEFO Dispensing quarantines expired lots, blocks negative stock, checks cooldown, and enforces immutable inventory_ledger triggers', async () => {
    const suffix = Date.now().toString(36)
    // Create dedicated test medicine
    const createMed = await request(app)
      .post('/api/v1/inventory/medicines')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        genericName: `TestCefalexin-${suffix}`,
        dosageForm: 'capsule',
        strength: '500mg',
        abcClass: 'A',
        venClass: 'V',
        unit: 'capsules',
        reorderLevel: 20,
      })
    assert.equal(createMed.status, 201)
    const medId = createMed.body.id as number

    // Insert 1 quarantined EXPIRED batch (50 caps) directly + 2 valid batches via stock-in (15 near-expiry, 40 long-expiry)
    const expIns = await execSql(
      `INSERT INTO medicine_batches (medicine_id, batch_number, expiry_date, quantity_available, initial_quantity, unit_id, status)
       VALUES (?, ?, ?, 50, 50, 'central', 'EXPIRED')`,
      [medId, `EXP-${suffix}`, offsetDays(-10)]
    )
    const expBatchId = expIns.insertId

    const nearIn = await request(app)
      .post('/api/v1/inventory/stock-in')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        medicineId: medId,
        batchNumber: `NEAR-${suffix}`,
        expiryDate: offsetDays(20),
        quantity: 15,
        unitId: 'central',
      })
    assert.equal(nearIn.status, 201)
    const nearBatchId = nearIn.body.batchId as number

    const farIn = await request(app)
      .post('/api/v1/inventory/stock-in')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        medicineId: medId,
        batchNumber: `FAR-${suffix}`,
        expiryDate: offsetDays(300),
        quantity: 40,
        unitId: 'central',
      })
    assert.equal(farIn.status, 201)
    const farBatchId = farIn.body.batchId as number

    // Negative stock prevention: total valid is 15 + 40 = 55 (50 expired excluded!). Requesting 60 MUST fail!
    const overDisp = await request(app)
      .post('/api/v1/dispensing')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        residentId: residentAjId,
        lines: [{ medicineId: medId, quantity: 60 }],
        unitId: 'central',
        barangayLocation: 'Dolores',
      })
    assert.equal(overDisp.status, 400)
    assert.equal(overDisp.body.error, 'INSUFFICIENT_STOCK')

    // Dispense 25 units -> FEFO must take 15 from NEAR (15->0) and 10 from FAR (40->30), leaving EXP untouched at 50!
    const okDisp = await request(app)
      .post('/api/v1/dispensing')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        residentId: residentAjId,
        lines: [{ medicineId: medId, quantity: 25 }],
        unitId: 'central',
        barangayLocation: 'Dolores',
      })
    assert.equal(okDisp.status, 201)
    assert.equal(okDisp.body.receipts.length, 2)
    assert.equal(okDisp.body.receipts[0].batchId, nearBatchId)
    assert.equal(okDisp.body.receipts[0].balanceBefore, 15)
    assert.equal(okDisp.body.receipts[0].balanceAfter, 0)
    assert.equal(okDisp.body.receipts[1].batchId, farBatchId)
    assert.equal(okDisp.body.receipts[1].balanceBefore, 40)
    assert.equal(okDisp.body.receipts[1].balanceAfter, 30)

    const expRow = await queryRows<RowDataPacket[]>('SELECT quantity_available FROM medicine_batches WHERE id = ?', [expBatchId])
    assert.equal(Number(expRow[0].quantity_available), 50, 'Expired batch must remain quarantined at 50')

    // Immediate second dispense for same resident & medicine triggers 25-day COOLDOWN_ACTIVE (409) unless overridden
    const coolBlock = await request(app)
      .post('/api/v1/dispensing')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        residentId: residentAjId,
        lines: [{ medicineId: medId, quantity: 5 }],
        unitId: 'central',
        barangayLocation: 'Dolores',
      })
    assert.equal(coolBlock.status, 409)
    assert.equal(coolBlock.body.error, 'COOLDOWN_ACTIVE')

    const coolOverride = await request(app)
      .post('/api/v1/dispensing')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        residentId: residentAjId,
        lines: [{ medicineId: medId, quantity: 5 }],
        unitId: 'central',
        barangayLocation: 'Dolores',
        overrideCooldown: true,
        overrideReason: 'Authorized physician dosage adjustment',
      })
    assert.equal(coolOverride.status, 201)

    // Verify MySQL engine-level immutability triggers block UPDATE and DELETE on inventory_ledger
    const sampleLedgerId = okDisp.body.receipts[0].ledgerId as string
    await assert.rejects(
      () => execSql('UPDATE inventory_ledger SET quantity_delta = 999 WHERE ledger_id = ?', [sampleLedgerId]),
      /IMMUTABLE_LEDGER_VIOLATION/
    )
    await assert.rejects(
      () => execSql('DELETE FROM inventory_ledger WHERE ledger_id = ?', [sampleLedgerId]),
      /IMMUTABLE_LEDGER_VIOLATION/
    )
  })

  it('5. Offline Delta Sync deduplicates idempotency_key, blocks tampered SHA-256, and flags OCC 409 Conflicts', async () => {
    const idempKey = crypto.randomUUID()
    const stockPayload = {
      medicineId: 1,
      batchNumber: 'SYNC-LOT-01',
      expiryDate: offsetDays(240),
      quantity: 20,
      unitId: 'central',
      reasonNotes: 'Offline Rolling Botika restock sync test',
    }

    // 1st submission applies +20
    const sync1 = await request(app)
      .post('/api/v1/sync/batch')
      .set('Authorization', `Bearer ${botikaToken}`)
      .send({
        mutations: [
          {
            idempotency_key: idempKey,
            entity_type: 'STOCK_IN',
            entity_id: '1',
            base_version: 1,
            operation_type: 'DELTA_STOCK_IN',
            payload: stockPayload,
            payload_sha256: sha256(stockPayload),
            client_timestamp: new Date().toISOString(),
            device_id: 'van-tablet-01',
          },
        ],
      })
    assert.equal(sync1.status, 200)
    assert.equal(sync1.body.results[0].status, 'SYNCED')
    const afterFirst = sync1.body.results[0].balanceAfter as number

    // Replay with exact same idempotency_key -> deduplicated, stock NOT double-added!
    const syncReplay = await request(app)
      .post('/api/v1/sync/batch')
      .set('Authorization', `Bearer ${botikaToken}`)
      .send({
        mutations: [
          {
            idempotency_key: idempKey,
            entity_type: 'STOCK_IN',
            entity_id: '1',
            base_version: 1,
            operation_type: 'DELTA_STOCK_IN',
            payload: stockPayload,
            payload_sha256: sha256(stockPayload),
            client_timestamp: new Date().toISOString(),
            device_id: 'van-tablet-01',
          },
        ],
      })
    assert.equal(syncReplay.status, 200)
    assert.equal(syncReplay.body.results[0].deduplicated, true)

    const verifyBatch = await queryRows<RowDataPacket[]>(
      "SELECT quantity_available FROM medicine_batches WHERE medicine_id = 1 AND batch_number = 'SYNC-LOT-01'"
    )
    assert.equal(Number(verifyBatch[0].quantity_available), afterFirst)

    // Tampered SHA-256 hash rejected
    const badHashSync = await request(app)
      .post('/api/v1/sync/batch')
      .set('Authorization', `Bearer ${botikaToken}`)
      .send({
        mutations: [
          {
            idempotency_key: crypto.randomUUID(),
            entity_type: 'STOCK_IN',
            entity_id: '1',
            operation_type: 'DELTA_STOCK_IN',
            payload: stockPayload,
            payload_sha256: '0'.repeat(64),
            client_timestamp: new Date().toISOString(),
            device_id: 'van-tablet-01',
          },
        ],
      })
    assert.equal(badHashSync.body.results[0].error, 'PAYLOAD_HASH_MISMATCH')

    // OCC 409 Conflict when base_version is stale (0 != current row_version)
    const updPayload = { contactNumber: '09998887777' }
    const occRes = await request(app)
      .post('/api/v1/sync/batch')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        mutations: [
          {
            idempotency_key: crypto.randomUUID(),
            entity_type: 'RESIDENT',
            entity_id: String(residentAjId),
            base_version: 0,
            operation_type: 'UPDATE',
            payload: updPayload,
            payload_sha256: sha256(updPayload),
            client_timestamp: new Date().toISOString(),
            device_id: 'admin-laptop-offline',
          },
        ],
      })
    assert.equal(occRes.status, 207)
    assert.equal(occRes.body.results[0].status, 'CONFLICT')
    assert.equal(occRes.body.results[0].statusCode, 409)
    const conflictId = occRes.body.results[0].conflict_id as string
    assert.ok(conflictId)

    // Admin resolves conflict cleanly
    const resolveRes = await request(app)
      .post(`/api/v1/sync/conflicts/${conflictId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'KEEP_SERVER', notes: 'Verified during automated test' })
    assert.equal(resolveRes.status, 200)
    assert.equal(resolveRes.body.status, 'RESOLVED_KEEP_SERVER')
  })

  it('6. Web Push VAPID subscription & dispatch + Admin Traffic Telemetry & Prometheus metrics succeed', async () => {
    const vapidRes = await request(app).get('/api/v1/notifications/vapid-public-key')
    assert.equal(vapidRes.status, 200)
    assert.ok(vapidRes.body.publicKey.length > 40)

    const subRes = await request(app)
      .post('/api/v1/notifications/subscribe')
      .set('Authorization', `Bearer ${pharmacistToken}`)
      .send({
        endpoint: 'https://push.test.local/pharmacist-device-1',
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
      })
    assert.equal(subRes.status, 201)

    // Trigger stock-in notification fanout to PHARMACIST & ADMIN
    await request(app)
      .post('/api/v1/inventory/stock-in')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        medicineId: 4,
        batchNumber: 'PUSH-VERIFY-LOT',
        expiryDate: offsetDays(300),
        quantity: 25,
      })

    const notifList = await request(app)
      .get('/api/v1/notifications?category=STOCK_MOVEMENT')
      .set('Authorization', `Bearer ${pharmacistToken}`)
    assert.equal(notifList.status, 200)
    assert.ok(notifList.body.items.some((n: { body: string }) => n.body.includes('PUSH-VERIFY-LOT')))

    // Verify Admin Traffic Analytics & Prometheus /metrics
    const trafficRes = await request(app)
      .get('/api/v1/admin/analytics/traffic?range=1h')
      .set('Authorization', `Bearer ${adminToken}`)
    assert.equal(trafficRes.status, 200)
    assert.ok(Number(trafficRes.body.summary.total_requests) >= 10)
    assert.ok(Array.isArray(trafficRes.body.topEndpoints) && trafficRes.body.topEndpoints.length > 0)

    const promRes = await request(app)
      .get('/api/v1/metrics')
      .set('Authorization', `Bearer ${adminToken}`)
    assert.equal(promRes.status, 200)
    assert.ok(promRes.text.includes('smilecare_http_requests_total'))
    assert.ok(promRes.text.includes('smilecare_mysql_pool_connections'))
  })
})
