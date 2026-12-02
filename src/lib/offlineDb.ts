import Dexie, { type Table } from 'dexie'

export interface CachedEntityRecord {
  cacheKey: string
  collection: string
  sensitive: boolean
  rowVersion?: number
  data: unknown
  updatedAt: string
}

export type OutboxEntityType = 'DISPENSING' | 'STOCK_IN' | 'RESIDENT' | 'CONSULTATION' | 'VACCINATION' | 'QUEUE' | 'MEDICINE'
export type OutboxOperationType = 'DELTA_DISPENSE' | 'DELTA_STOCK_IN' | 'CREATE' | 'UPDATE'
export type OutboxStatus = 'PENDING' | 'SYNCING' | 'SYNCED' | 'CONFLICT' | 'FAILED'

export interface OutboxMutationRecord {
  id?: number
  idempotency_key: string
  entity_type: OutboxEntityType
  entity_id: string
  base_version: number
  operation_type: OutboxOperationType
  payload: Record<string, unknown>
  payload_sha256: string
  client_timestamp: string
  device_id: string
  user_id: number
  status: OutboxStatus
  error_message?: string
  conflict_id?: string
}

export class SMILECareDatabase extends Dexie {
  cached_entities!: Table<CachedEntityRecord, string>
  outbox_queue!: Table<OutboxMutationRecord, number>

  constructor() {
    super('SMILECareDB_v1')
    this.version(1).stores({
      cached_entities: 'cacheKey, collection, sensitive, updatedAt',
      outbox_queue: '++id, &idempotency_key, entity_type, status, user_id, client_timestamp',
    })
  }
}

export const offlineDb = new SMILECareDatabase()

const DEVICE_KEY = 'smilecare:device_uuid:v1'

export function getPersistentDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY)
    if (!id) {
      id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch {
    return 'ephemeral-device'
  }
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

export async function computeSha256Hex(payload: Record<string, unknown>): Promise<string> {
  const encoded = new TextEncoder().encode(canonicalJson(payload))
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function enqueueOfflineMutation(params: {
  entityType: OutboxEntityType
  entityId: string
  baseVersion?: number
  operationType: OutboxOperationType
  payload: Record<string, unknown>
  userId: number
}): Promise<OutboxMutationRecord> {
  const idempotency_key =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}-${Math.random().toString(16).slice(2, 10)}`
  const payload_sha256 = await computeSha256Hex(params.payload)

  const record: OutboxMutationRecord = {
    idempotency_key,
    entity_type: params.entityType,
    entity_id: params.entityId,
    base_version: params.baseVersion ?? 1,
    operation_type: params.operationType,
    payload: params.payload,
    payload_sha256,
    client_timestamp: new Date().toISOString(),
    device_id: getPersistentDeviceId(),
    user_id: params.userId,
    status: 'PENDING',
  }

  await offlineDb.outbox_queue.add(record)
  window.dispatchEvent(new CustomEvent('smilecare:outbox-changed'))
  return record
}

export async function getPendingOutboxCount(): Promise<number> {
  try {
    return await offlineDb.outbox_queue.where('status').anyOf(['PENDING', 'SYNCING']).count()
  } catch {
    return 0
  }
}

export async function cacheEntitySnapshot(cacheKey: string, collection: string, data: unknown, sensitive = true) {
  try {
    await offlineDb.cached_entities.put({
      cacheKey,
      collection,
      sensitive,
      data,
      updatedAt: new Date().toISOString(),
    })
  } catch {
    // Ignore quota errors
  }
}

export async function readCachedEntitySnapshot<T>(cacheKey: string): Promise<T | null> {
  try {
    const rec = await offlineDb.cached_entities.get(cacheKey)
    return rec ? (rec.data as T) : null
  } catch {
    return null
  }
}

/**
 * RA 10173 (Philippine Data Privacy Act of 2012) Compliance:
 * Immediately purges all sensitive PII caches, user sessions, and synced records upon sign-out.
 */
export async function clearSensitiveOfflineCache(): Promise<void> {
  try {
    await offlineDb.cached_entities.filter((c) => c.sensitive).delete()
    await offlineDb.outbox_queue.where('status').anyOf(['SYNCED', 'FAILED', 'CONFLICT']).delete()
  } catch {
    // Ignore IndexedDB error if closed
  }
  try {
    // Remove legacy localStorage keys if any existed
    const toRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && (k.startsWith('smilecare:v4:data:') || k.startsWith('smilecare:accounts') || k.startsWith('smilecare:session'))) {
        toRemove.push(k)
      }
    }
    for (const k of toRemove) localStorage.removeItem(k)
    sessionStorage.clear()
  } catch {
    // Ignore storage error
  }
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_SENSITIVE_API_CACHE' })
  }
}

/**
 * Lost-device wipe: removes every record SMILECare saved on this device, including
 * changes still waiting to sync (the account was locked or signed out everywhere).
 */
export async function wipeAllLocalData(): Promise<void> {
  try {
    await offlineDb.cached_entities.clear()
    await offlineDb.outbox_queue.clear()
  } catch {
    // Ignore IndexedDB errors (e.g. private mode)
  }
  try {
    const keep = new Set(['smilecare:device_id', 'smilecare:sidebar_collapsed'])
    for (const store of [localStorage, sessionStorage]) {
      for (let i = store.length - 1; i >= 0; i--) {
        const k = store.key(i)
        if (k && k.startsWith('smilecare:') && !keep.has(k)) store.removeItem(k)
      }
    }
  } catch {
    // Ignore storage errors
  }
  try {
    // Cached API responses kept by the service worker
    const names = await caches.keys()
    await Promise.all(names.filter((n) => /api/i.test(n)).map((n) => caches.delete(n)))
  } catch {
    // Cache API unavailable
  }
}
