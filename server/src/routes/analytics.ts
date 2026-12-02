import { Router } from 'express'
import type { RowDataPacket } from 'mysql2/promise'
import { queryRows } from '../db.js'
import { requireAuth, requireRole } from '../middleware/auth.js'

export const analyticsRouter = Router()

analyticsRouter.use(requireAuth)

// Matrix: ADMIN (Full + Traffic), DOCTOR (Health Analytics), PHARMACIST (Inventory Analytics)
// RESIDENT and ROLLING_BOTIKA_STAFF receive 403 Forbidden
analyticsRouter.get('/overview', requireRole('ADMIN', 'DOCTOR', 'PHARMACIST'), async (req, res) => {
  const role = req.user!.role
  const includeHealth = role === 'ADMIN' || role === 'DOCTOR'
  const includeInventory = role === 'ADMIN' || role === 'PHARMACIST'

  let healthData = null
  if (includeHealth) {
    const [byBarangay, consultTypes, highRiskRows, vaccSummary, deploymentDemand] = await Promise.all([
      queryRows<RowDataPacket[]>(
        `SELECT r.barangay,
                COUNT(DISTINCT r.id) AS registered_residents,
                SUM(CASE WHEN r.verification_status = 'APPROVED' THEN 1 ELSE 0 END) AS verified_residents,
                SUM(CASE WHEN r.senior_pwd_pregnant != 'NONE' THEN 1 ELSE 0 END) AS priority_residents,
                (SELECT COUNT(*) FROM consultations c WHERE c.barangay = r.barangay) AS consultations_count,
                (SELECT COUNT(*) FROM consultations c WHERE c.barangay = r.barangay AND (c.bp_systolic >= 140 OR c.bp_diastolic >= 90)) AS elevated_bp_count,
                (SELECT COUNT(*) FROM consultations c WHERE c.barangay = r.barangay AND c.blood_sugar_mgdl >= 126) AS elevated_sugar_count,
                (SELECT COUNT(*) FROM vaccinations v WHERE v.barangay = r.barangay) AS vaccinations_count
         FROM residents r
         GROUP BY r.barangay
         ORDER BY registered_residents DESC`
      ),
      queryRows<RowDataPacket[]>(
        `SELECT consultation_type, COUNT(*) AS count
         FROM consultations
         GROUP BY consultation_type
         ORDER BY count DESC`
      ),
      queryRows<RowDataPacket[]>(
        `SELECT COUNT(*) AS total_consults,
                SUM(CASE WHEN bp_systolic >= 140 OR bp_diastolic >= 90 THEN 1 ELSE 0 END) AS high_bp,
                SUM(CASE WHEN blood_sugar_mgdl >= 126 THEN 1 ELSE 0 END) AS high_sugar
         FROM consultations`
      ),
      queryRows<RowDataPacket[]>(
        `SELECT vaccine_name, COUNT(*) AS doses_administered
         FROM vaccinations
         GROUP BY vaccine_name
         ORDER BY doses_administered DESC`
      ),
      queryRows<RowDataPacket[]>(
        `SELECT barangay,
                COUNT(*) AS pending_requests
         FROM appointments
         WHERE status IN ('PENDING','CONFIRMED')
         GROUP BY barangay`
      ),
    ])

    const reqByBrgy = new Map<string, number>()
    for (const d of deploymentDemand) reqByBrgy.set(String(d.barangay), Number(d.pending_requests))

    const deploymentRecommendations = byBarangay
      .map((b) => {
        const pending = reqByBrgy.get(String(b.barangay)) || 0
        const chronicSignal = Number(b.elevated_bp_count || 0) * 2 + Number(b.elevated_sugar_count || 0) * 2
        const priorityPop = Number(b.priority_residents || 0) * 1.5
        const score = Math.round(pending * 4 + chronicSignal + priorityPop + Number(b.registered_residents || 0))
        return {
          barangay: b.barangay,
          score,
          pendingRequests: pending,
          elevatedBp: Number(b.elevated_bp_count || 0),
          elevatedSugar: Number(b.elevated_sugar_count || 0),
          priorityResidents: Number(b.priority_residents || 0),
          recommendedFocus:
            Number(b.elevated_bp_count || 0) > Number(b.elevated_sugar_count || 0)
              ? 'Hypertension Maintenance & Primary Consultations'
              : 'Metabolic Blood Sugar Screening & Essential Medicines',
        }
      })
      .sort((a, b) => b.score - a.score)

    healthData = {
      byBarangay,
      consultTypes,
      vitalsSummary: highRiskRows[0] || { total_consults: 0, high_bp: 0, high_sugar: 0 },
      vaccSummary,
      deploymentRecommendations,
    }
  }

  let inventoryData = null
  if (includeInventory) {
    const [abcVenMatrix, movementVelocity, expiryWatchlist, ledgerActionBreakdown] = await Promise.all([
      queryRows<RowDataPacket[]>(
        `SELECT m.id, m.generic_name, m.strength, m.abc_class, m.ven_class, m.unit, m.reorder_level,
                COALESCE(SUM(CASE WHEN b.expiry_date > CURDATE() AND b.quantity_available > 0 THEN b.quantity_available ELSE 0 END), 0) AS available_stock
         FROM medicines m
         LEFT JOIN medicine_batches b ON b.medicine_id = m.id
         WHERE m.is_active = 1
         GROUP BY m.id
         ORDER BY m.abc_class ASC, m.ven_class ASC, m.generic_name ASC`
      ),
      queryRows<RowDataPacket[]>(
        `SELECT m.id, m.generic_name, m.strength, m.abc_class, m.ven_class, m.unit,
                COALESCE(SUM(CASE WHEN l.action_type = 'DISPENSE_OUT' AND l.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY) THEN ABS(l.quantity_delta) ELSE 0 END), 0) AS dispensed_30d,
                COUNT(DISTINCT CASE WHEN l.action_type = 'DISPENSE_OUT' THEN l.ledger_id END) AS dispense_events
         FROM medicines m
         LEFT JOIN inventory_ledger l ON l.medicine_id = m.id
         WHERE m.is_active = 1
         GROUP BY m.id
         ORDER BY dispensed_30d DESC`
      ),
      queryRows<RowDataPacket[]>(
        `SELECT b.id AS batch_id, b.batch_number, b.expiry_date, b.quantity_available, b.unit_id, b.storage_location,
                DATEDIFF(b.expiry_date, CURDATE()) AS days_until_expiry,
                m.generic_name, m.strength, m.unit, m.abc_class, m.ven_class
         FROM medicine_batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.quantity_available > 0 AND DATEDIFF(b.expiry_date, CURDATE()) <= 90
         ORDER BY b.expiry_date ASC`
      ),
      queryRows<RowDataPacket[]>(
        `SELECT action_type,
                COUNT(*) AS tx_count,
                SUM(ABS(quantity_delta)) AS total_units
         FROM inventory_ledger
         GROUP BY action_type`
      ),
    ])

    inventoryData = {
      abcVenMatrix,
      movementVelocity: movementVelocity.map((mv) => ({
        ...mv,
        velocityClass:
          Number(mv.dispensed_30d) >= 50 ? 'FAST_MOVING' : Number(mv.dispensed_30d) >= 15 ? 'MODERATE' : 'SLOW_MOVING',
      })),
      expiryWatchlist: expiryWatchlist.map((ew) => ({
        ...ew,
        windowBucket:
          Number(ew.days_until_expiry) <= 0
            ? 'EXPIRED'
            : Number(ew.days_until_expiry) <= 30
              ? '30_DAYS'
              : Number(ew.days_until_expiry) <= 60
                ? '60_DAYS'
                : '90_DAYS',
      })),
      ledgerActionBreakdown,
    }
  }

  res.json({
    roleScope: role,
    health: healthData,
    inventory: inventoryData,
    generatedAt: new Date().toISOString(),
  })
})
