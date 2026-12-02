import http from 'k6/http'
import { check, group, sleep } from 'k6'
import crypto from 'k6/crypto'

/**
 * SMILECare k6 Load & Scalability Test Suite
 * Simulates:
 * 1. `taytay_residents`: Concurrent Taytay residents checking Rolling Botika schedules,
 *    Open-Meteo weather, FEFO medicine availability, and live E-Pila queue status.
 * 2. `rolling_botika_tablets`: Field dispensary vans authenticating and pushing concurrent
 *    offline delta sync batches (`POST /api/v1/sync/batch`) with SHA-256 integrity hashes.
 *
 * Run with:
 *   k6 run -e BASE_URL=http://localhost:4000 loadtests/smilecare-load.js
 */

export const options = {
  scenarios: {
    taytay_residents: {
      executor: 'ramping-vus',
      startVUs: 5,
      stages: [
        { duration: '20s', target: 40 },
        { duration: '40s', target: 80 },
        { duration: '15s', target: 0 },
      ],
      exec: 'residentScenario',
    },
    rolling_botika_tablets: {
      executor: 'constant-vus',
      vus: 6,
      duration: '60s',
      exec: 'botikaSyncScenario',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500', 'p(99)<1000'],
    http_req_failed: ['rate<0.02'],
  },
}

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000'

function canonicalJson(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj)
  if (Array.isArray(obj)) return '[' + obj.map(canonicalJson).join(',') + ']'
  const keys = Object.keys(obj).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}'
}

function uuidV4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export function residentScenario() {
  group('Resident Public & E-Pila Browse', () => {
    const schedRes = http.get(`${BASE_URL}/api/v1/schedules/public`)
    check(schedRes, { 'schedules 200': (r) => r.status === 200 })

    const availRes = http.get(`${BASE_URL}/api/v1/inventory/availability`)
    check(availRes, { 'availability 200': (r) => r.status === 200 })

    const queueRes = http.get(`${BASE_URL}/api/v1/schedules/queue`)
    check(queueRes, { 'epila queue 200': (r) => r.status === 200 })

    const annRes = http.get(`${BASE_URL}/api/v1/announcements`)
    check(annRes, { 'announcements 200': (r) => r.status === 200 })
  })

  sleep(0.5 + Math.random())
}

export function botikaSyncScenario() {
  const loginRes = http.post(
    `${BASE_URL}/api/v1/auth/login`,
    JSON.stringify({
      identifier: 'botika@smilecare.demo',
      password: 'SmileCare2026',
    }),
    { headers: { 'Content-Type': 'application/json' } }
  )

  const okLogin = check(loginRes, { 'tablet login 200': (r) => r.status === 200 })
  if (!okLogin) {
    sleep(1)
    return
  }

  const token = loginRes.json('accessToken')
  const payload = {
    medicineId: 4, // Paracetamol 500mg
    batchNumber: 'PAR-2027-P1',
    expiryDate: '2027-12-01',
    quantity: 5,
    unitId: 'unit-sj',
    reasonNotes: 'k6 concurrent Rolling Botika van delta sync',
  }
  const sha = crypto.sha256(canonicalJson(payload), 'hex')

  const syncRes = http.post(
    `${BASE_URL}/api/v1/sync/batch`,
    JSON.stringify({
      mutations: [
        {
          idempotency_key: uuidV4(),
          entity_type: 'STOCK_IN',
          entity_id: '4',
          base_version: 1,
          operation_type: 'DELTA_STOCK_IN',
          payload,
          payload_sha256: sha,
          client_timestamp: new Date().toISOString(),
          device_id: `k6-van-tablet-${__VU}`,
        },
      ],
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    }
  )

  check(syncRes, {
    'sync batch 200/207': (r) => r.status === 200 || r.status === 207,
  })

  sleep(1 + Math.random())
}
