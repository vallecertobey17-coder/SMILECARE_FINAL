import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  COLLECTIONS,
  type Announcement,
  type Appointment,
  type AuditEntry,
  type CollectionName,
  type Collections,
  type Consultation,
  type Dispensing,
  type KnowledgeEntry,
  type LedgerActionType,
  type Medicine,
  type MedicineBatch,
  type PriorityType,
  type Resident,
  type Service,
  type Staff,
  type Supplier,
  type SupplyOrder,
  type SupportRequest,
  type Ticket,
  type Unit,
  type Vaccination,
} from './types'
import { ApiError, apiRequest } from './api'
import { currentSession, mapAuthoritativeToDisplayRole, mapDisplayToAuthoritativeRole } from './auth'
import { enqueueOfflineMutation, getPendingOutboxCount, offlineDb } from './offlineDb'

type State = { [K in CollectionName]: Collections[K][] }
export type Backend = 'connecting' | 'shared' | 'local'

export interface Actor {
  name: string
  role: string
}

export interface DispenseReceiptItem {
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

export interface Store {
  data: State
  backend: Backend
  loaded: boolean
  stale: boolean
  online: boolean
  syncing: boolean
  pending: number
  conflictCount: number
  readOnly: boolean
  error: string | null
  serverHealth: {
    appVersion: string
    apiVersion: string
    dbSchemaVersion: string
    swCacheVersion: string
    dbConnected: boolean
  } | null
  refreshAll(): Promise<void>
  syncOutboxNow(): Promise<{ synced: number; conflicts: number; failed: number }>
  dispenseFefo(params: {
    residentId: number
    lines: { medicineId: number; quantity: number }[]
    unitId?: string
    barangayLocation: string
    prescribedBy?: string
    notes?: string
    overrideCooldown?: boolean
    overrideReason?: string
  }): Promise<{ txRef: string; receipts: DispenseReceiptItem[]; queuedOffline?: boolean }>
  stockInBatch(params: {
    medicineId: number
    batchNumber: string
    expiryDate: string
    quantity: number
    supplierSource?: string
    storageLocation?: string
    unitId?: string
    reasonNotes?: string
  }): Promise<{ ledgerId: string; balanceBefore: number; balanceAfter: number; queuedOffline?: boolean }>
  adjustBatch(params: {
    batchId: number
    actionType: Exclude<LedgerActionType, 'STOCK_IN' | 'DISPENSE_OUT'>
    quantity: number
    reasonNotes: string
  }): Promise<{ ledgerId: string; delta: number; balanceBefore: number; balanceAfter: number }>
  transferUnitStock(params: {
    medicineId: number
    fromUnitId: string
    toUnitId: string
    quantity: number
  }): Promise<{ txRef: string }>
  callNextEpila(unitId: string, lane?: string): Promise<{ called: unknown }>
  joinEpilaQueue(params: {
    residentId?: number
    residentName?: string
    unitId: string
    purpose: string
    priorityLane?: 'NONE' | 'SENIOR' | 'PWD' | 'PREGNANT'
  }): Promise<{ ticketNumber: string; queuedOffline?: boolean }>
  add<K extends CollectionName>(c: K, row: Omit<Collections[K], 'id'>, opts?: { id?: string; silent?: boolean }): Promise<string>
  update<K extends CollectionName>(c: K, id: string, patch: Partial<Collections[K]>, opts?: { silent?: boolean }): Promise<void>
  remove(c: CollectionName, id: string, opts?: { silent?: boolean }): Promise<void>
  log(action: string, entity: string, summary: string): void
  setActor(a: Actor | null): void
  restore(snapshot: Partial<State>): Promise<number>
  resetLocal(): void
}

const empty = Object.fromEntries(COLLECTIONS.map((c) => [c, []])) as unknown as State
const Ctx = createContext<Store | null>(null)

export const uid = () =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)

// Legacy prototype helper stub kept for backwards-compatible imports
export async function getCapability<T = unknown>(_name: string): Promise<T | null> {
  return null
}

function mapPriorityFromDb(p: string | null | undefined): PriorityType | undefined {
  if (p === 'SENIOR') return 'Senior citizen'
  if (p === 'PWD') return 'PWD'
  if (p === 'PREGNANT') return 'Pregnant'
  return undefined
}

function mapPriorityToDb(p: PriorityType | string | undefined): 'NONE' | 'SENIOR' | 'PWD' | 'PREGNANT' {
  if (!p) return 'NONE'
  if (/senior/i.test(p)) return 'SENIOR'
  if (/pwd/i.test(p)) return 'PWD'
  if (/pregnant/i.test(p)) return 'PREGNANT'
  return 'NONE'
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<State>(empty)
  const [backend, setBackend] = useState<Backend>('connecting')
  const [loaded, setLoaded] = useState(false)
  const [stale, setStale] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [syncing, setSyncing] = useState(false)
  const [pending, setPending] = useState(0)
  const [conflictCount, setConflictCount] = useState(0)
  const [serverHealth, setServerHealth] = useState<Store['serverHealth']>(null)
  const actorRef = useRef<Actor | null>(null)
  const syncingRef = useRef(false)

  const refreshPendingCount = useCallback(async () => {
    const cnt = await getPendingOutboxCount()
    setPending(cnt)
  }, [])

  const refreshAll = useCallback(async () => {
    try {
      const session = currentSession()
      const role = session?.authoritativeRole

      // 1. Health & Public Cached Resources
      const [healthRes, schedPub, annRes, kbRes, queueRes, availRes] = await Promise.all([
        apiRequest<{
          APP_VERSION: string
          API_VERSION: string
          DB_SCHEMA_VERSION: string
          SW_CACHE_VERSION: string
          dbConnected: boolean
        }>('/health', { cacheKey: 'pub:health', cacheSensitive: false }).catch(() => null),
        apiRequest<{ units: Record<string, unknown>[]; schedules: Record<string, unknown>[] }>('/schedules/public', {
          cacheKey: 'pub:schedules',
          cacheSensitive: false,
        }),
        apiRequest<{ items: Record<string, unknown>[] }>('/announcements', {
          cacheKey: 'pub:announcements',
          cacheSensitive: false,
        }),
        apiRequest<{ items: Record<string, unknown>[] }>('/announcements/knowledge', {
          cacheKey: 'pub:kb',
          cacheSensitive: false,
        }),
        apiRequest<{ items: Record<string, unknown>[] }>('/schedules/queue', {
          cacheKey: 'pub:queue',
          cacheSensitive: false,
        }),
        apiRequest<{ items: Record<string, unknown>[] }>('/inventory/availability', {
          cacheKey: 'pub:avail',
          cacheSensitive: false,
        }),
      ])

      if (healthRes) {
        setServerHealth({
          appVersion: healthRes.APP_VERSION,
          apiVersion: healthRes.API_VERSION,
          dbSchemaVersion: healthRes.DB_SCHEMA_VERSION,
          swCacheVersion: healthRes.SW_CACHE_VERSION,
          dbConnected: healthRes.dbConnected,
        })
      }

      // Map public units & schedules
      const tickets: Ticket[] = (queueRes.items || []).map((t) => {
        const code = String(t.ticket_number || 'A-001')
        const num = parseInt(code.replace(/\D/g, ''), 10) || Number(t.sort_order || 1)
        const stRaw = String(t.status || 'WAITING')
        return {
          id: String(t.id),
          numericId: Number(t.id),
          ticketCode: code,
          unitId: String(t.unit_id),
          unitName: String(t.unit_name),
          number: num,
          residentId: t.resident_id ? String(t.resident_id) : '',
          residentName: String(t.resident_name),
          purpose: String(t.purpose),
          service: String(t.lane || 'Consultation') === 'Pharmacy' ? 'Medicine pickup' : String(t.lane || 'Consultation'),
          priority: mapPriorityFromDb(String(t.priority_lane || 'NONE')),
          status: stRaw === 'COMPLETED' ? 'DONE' : (stRaw as Ticket['status']),
          order: Number(t.sort_order || num),
          noShows: Number(t.recall_count || 0),
          calledAt: t.called_at ? String(t.called_at) : undefined,
          doneAt: t.completed_at ? String(t.completed_at) : undefined,
          createdAt: String(t.created_at || new Date().toISOString()),
        }
      })

      const units: Unit[] = (schedPub.units || []).map((u) => {
        const uidStr = String(u.id)
        const waitingCnt = tickets.filter((t) => t.unitId === uidStr && t.status === 'WAITING').length
        const rawStock = (u.stockByMedicine || {}) as Record<string, number>
        const mappedStock: Record<string, number> = {}
        for (const [medId, qty] of Object.entries(rawStock)) {
          mappedStock[String(medId)] = Number(qty)
        }
        const stRaw = String(u.status || 'OPEN')
        return {
          id: uidStr,
          name: String(u.name),
          location: String(u.location),
          barangay: String(u.barangay),
          until: String(u.open_until || '15:00'),
          operatingHours: String(u.operating_hours || '08:00 - 15:00'),
          served: Number(u.served_today || 0),
          queue: waitingCnt,
          nowServingNumber: u.now_serving_number ? String(u.now_serving_number) : null,
          status: stRaw === 'IN_PROGRESS' ? 'IN PROGRESS' : stRaw === 'CLOSED' ? 'CLOSED' : 'OPEN',
          kind: String(u.kind) === 'Rolling Botika' ? 'Rolling Botika' : 'Health Office',
          stock: mappedStock,
          services: Array.isArray(u.services) ? (u.services as string[]) : [],
          coords: [Number(u.latitude || 14.5575), Number(u.longitude || 121.1324)],
        }
      })

      const services: Service[] = (schedPub.schedules || []).map((s) => ({
        id: String(s.id),
        numericId: Number(s.id),
        name: String(s.name),
        category: String(s.category),
        barangay: String(s.barangay),
        location: String(s.location),
        unitId: String(s.unit_id || 'unit-sj'),
        date: String(s.schedule_date).slice(0, 10),
        start: String(s.start_time || '08:00'),
        end: String(s.end_time || '15:00'),
        capacity: Number(s.capacity || 60),
        booked: Number(s.booked_count || 0),
        doctorName: s.doctor_name ? String(s.doctor_name) : undefined,
        status: String(s.status || 'SCHEDULED') as Service['status'],
        rowVersion: Number(s.row_version || 1),
      }))

      const announcements: Announcement[] = (annRes.items || []).map((a) => ({
        id: String(a.id),
        numericId: Number(a.id),
        title: String(a.title),
        summary: a.summary ? String(a.summary) : undefined,
        body: String(a.body),
        category: (String(a.category || 'ADVISORY') === 'SCHEDULE' ? 'ROLLING BOTIKA' : String(a.category)) as Announcement['category'],
        date: String(a.published_date || a.created_at),
        barangay: a.barangay ? String(a.barangay) : undefined,
        author: a.author_name ? String(a.author_name) : 'Municipal Health Office',
        imageUrl: a.image_url ? String(a.image_url) : undefined,
        ctaLabel: a.cta_label ? String(a.cta_label) : undefined,
        ctaRoute: a.cta_route ? String(a.cta_route) : undefined,
        isPinned: Boolean(a.is_pinned),
      }))

      const knowledge: KnowledgeEntry[] = (kbRes.items || []).map((k) => ({
        id: String(k.id),
        numericId: Number(k.id),
        category: String(k.category),
        question: String(k.question),
        answer: String(k.answer),
        keywords: String(k.keywords || ''),
      }))

      // Default medicines from public availability (overridden with full batch breakdown for staff)
      let medicines: Medicine[] = (availRes.items || []).map((m) => ({
        id: String(m.id),
        numericId: Number(m.id),
        name: String(m.genericName),
        brandName: m.brandName ? String(m.brandName) : undefined,
        strength: String(m.strength),
        form: String(m.dosageForm),
        category: m.category ? String(m.category) : undefined,
        stock: Number(m.availableTotal || 0),
        totalAvailable: Number(m.availableTotal || 0),
        unit: String(m.unit),
        expiry: '2027-12',
        reorderLevel: 100,
        purpose: m.purpose ? String(m.purpose) : undefined,
        usage: m.usageGuidance ? String(m.usageGuidance) : undefined,
      }))

      let residents: Resident[] = []
      let dispensings: Dispensing[] = []
      let consultations: Consultation[] = []
      let vaccinations: Vaccination[] = []
      let appointments: Appointment[] = []
      let suppliers: Supplier[] = []
      let orders: SupplyOrder[] = []
      let staff: Staff[] = []
      let audit: AuditEntry[] = []
      let support: SupportRequest[] = []

      if (session && role === 'RESIDENT' && session.numericResidentId) {
        const [ownRes, apptsRes] = await Promise.all([
          apiRequest<{
            resident: Record<string, unknown>
            dispensings: Record<string, unknown>[]
            consultations: Record<string, unknown>[]
            vaccinations: Record<string, unknown>[]
          }>(`/residents/${session.numericResidentId}`, { cacheKey: `res:self:${session.numericResidentId}` }),
          apiRequest<{ items: Record<string, unknown>[] }>('/schedules/appointments', {
            cacheKey: `res:appts:${session.numericResidentId}`,
          }),
        ])

        const r = ownRes.resident
        residents = [
          {
            id: String(r.id),
            numericId: Number(r.id),
            name: String(r.full_name),
            healthId: String(r.qr_code_id),
            signedQrPayload: r.signedQrPayload ? String(r.signedQrPayload) : undefined,
            barangay: String(r.barangay),
            status: String(r.verification_status) as Resident['status'],
            registered: String(r.registered_date).slice(0, 10),
            birthdate: r.birthdate ? String(r.birthdate).slice(0, 10) : undefined,
            sex: r.sex ? String(r.sex) : undefined,
            contact: r.contact_number ? String(r.contact_number) : undefined,
            address: r.address ? String(r.address) : undefined,
            email: r.email ? String(r.email) : undefined,
            priorityCategory: (r.senior_pwd_pregnant as Resident['priorityCategory']) || 'NONE',
            idDocument: r.id_document_name ? String(r.id_document_name) : undefined,
            idDocumentData: r.id_document_data ? String(r.id_document_data) : undefined,
            remarks: r.remarks ? String(r.remarks) : undefined,
            rowVersion: Number(r.row_version || 1),
          },
        ]

        dispensings = mapDispensings(ownRes.dispensings || [])
        consultations = mapConsultations(ownRes.consultations || [], String(r.full_name))
        vaccinations = mapVaccinations(ownRes.vaccinations || [], String(r.full_name))
        appointments = mapAppointments(apptsRes.items || [])
      } else if (session && role && role !== 'RESIDENT') {
        const canConsult = ['ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'].includes(role)
        const canVacc = ['ADMIN', 'DOCTOR', 'ROLLING_BOTIKA_STAFF'].includes(role)
        const isAdmin = role === 'ADMIN'

        const [resList, medList, supList, ordList, dispList, apptList, conList, vacList, staffList, audList, supTktList, confList] =
          await Promise.all([
            apiRequest<{ items: Record<string, unknown>[] }>('/residents?limit=200', { cacheKey: 'staff:residents' }),
            apiRequest<{ items: Record<string, unknown>[] }>('/inventory/medicines', { cacheKey: 'staff:medicines' }),
            apiRequest<{ items: Record<string, unknown>[] }>('/inventory/suppliers', { cacheKey: 'staff:suppliers' }),
            apiRequest<{ items: Record<string, unknown>[] }>('/inventory/orders', { cacheKey: 'staff:orders' }),
            apiRequest<{ items: Record<string, unknown>[] }>('/dispensing?limit=150', { cacheKey: 'staff:dispensing' }),
            apiRequest<{ items: Record<string, unknown>[] }>('/schedules/appointments', { cacheKey: 'staff:appts' }),
            canConsult
              ? apiRequest<{ items: Record<string, unknown>[] }>('/consultations?limit=150', { cacheKey: 'staff:consults' })
              : Promise.resolve({ items: [] }),
            canVacc
              ? apiRequest<{ items: Record<string, unknown>[] }>('/vaccinations?limit=150', { cacheKey: 'staff:vaccs' })
              : Promise.resolve({ items: [] }),
            isAdmin
              ? apiRequest<{ items: Record<string, unknown>[] }>('/admin/staff', { cacheKey: 'admin:staff' })
              : Promise.resolve({ items: [] }),
            isAdmin
              ? apiRequest<{ items: Record<string, unknown>[] }>('/admin/audit-logs?limit=200', { cacheKey: 'admin:audit' })
              : Promise.resolve({ items: [] }),
            isAdmin
              ? apiRequest<{ items: Record<string, unknown>[] }>('/admin/support', { cacheKey: 'admin:support' })
              : Promise.resolve({ items: [] }),
            isAdmin
              ? apiRequest<{ items: Record<string, unknown>[] }>('/sync/conflicts?status=OPEN', { cacheKey: 'admin:conflicts' })
              : Promise.resolve({ items: [] }),
          ])

        setConflictCount((confList.items || []).length)

        residents = (resList.items || []).map((r) => ({
          id: String(r.id),
          numericId: Number(r.id),
          name: String(r.full_name),
          healthId: String(r.qr_code_id),
          signedQrPayload: r.signedQrPayload ? String(r.signedQrPayload) : undefined,
          barangay: String(r.barangay),
          status: String(r.verification_status) as Resident['status'],
          registered: String(r.registered_date).slice(0, 10),
          birthdate: r.birthdate ? String(r.birthdate).slice(0, 10) : undefined,
          sex: r.sex ? String(r.sex) : undefined,
          contact: r.contact_number ? String(r.contact_number) : undefined,
          address: r.address ? String(r.address) : undefined,
          email: r.email ? String(r.email) : undefined,
          priorityCategory: (r.senior_pwd_pregnant as Resident['priorityCategory']) || 'NONE',
          walkIn: Boolean(r.is_walkin),
          idDocument: r.id_document_name ? String(r.id_document_name) : undefined,
          remarks: r.remarks ? String(r.remarks) : undefined,
          rowVersion: Number(r.row_version || 1),
          hasAccount: r.account_user_id != null,
          accountLocked: Boolean(r.account_locked_at),
          accountLockedReason: r.account_locked_reason ? String(r.account_locked_reason) : undefined,
          accountLockedAt: r.account_locked_at ? String(r.account_locked_at) : undefined,
        }))

        medicines = (medList.items || []).map((m) => {
          const batches: MedicineBatch[] = Array.isArray(m.batches)
            ? (m.batches as Record<string, unknown>[]).map((b) => ({
                id: Number(b.id),
                medicineId: Number(b.medicine_id),
                batchNumber: String(b.batch_number),
                expiryDate: String(b.expiry_date).slice(0, 10),
                quantityAvailable: Number(b.quantity_available),
                initialQuantity: Number(b.initial_quantity),
                supplierSource: b.supplier_source ? String(b.supplier_source) : undefined,
                storageLocation: String(b.storage_location || 'Central Dispensary'),
                unitId: String(b.unit_id || 'central'),
                status: String(b.status) as MedicineBatch['status'],
                rowVersion: Number(b.row_version || 1),
              }))
            : []
          const earliest = m.earliestExpiry ? String(m.earliestExpiry) : batches[0]?.expiryDate || '2027-12-31'
          return {
            id: String(m.id),
            numericId: Number(m.id),
            name: String(m.generic_name),
            brandName: m.brand_name ? String(m.brand_name) : undefined,
            strength: String(m.strength),
            form: String(m.dosage_form),
            category: String(m.category || 'Primary Care'),
            abcClass: (m.abc_class as Medicine['abcClass']) || 'B',
            venClass: (m.ven_class as Medicine['venClass']) || 'E',
            stock: Number(m.centralAvailable ?? m.totalAvailable ?? 0),
            totalAvailable: Number(m.totalAvailable ?? 0),
            nearExpiryQty: Number(m.nearExpiryQty ?? 0),
            expiredQty: Number(m.expiredQty ?? 0),
            unit: String(m.unit),
            expiry: earliest.slice(0, 10),
            fefoNextBatchNumber: m.fefoNextBatchNumber ? String(m.fefoNextBatchNumber) : null,
            reorderLevel: Number(m.reorder_level || 100),
            location: batches.find((b) => b.unitId === 'central')?.storageLocation || 'Central Dispensary',
            purpose: m.purpose ? String(m.purpose) : undefined,
            usage: m.usage_guidance ? String(m.usage_guidance) : undefined,
            batches,
            rowVersion: Number(m.row_version || 1),
          }
        })

        suppliers = (supList.items || []).map((s) => ({
          id: String(s.id),
          numericId: Number(s.id),
          name: String(s.name),
          contact: String(s.contact_person || 'Procurement Desk'),
          phone: s.phone ? String(s.phone) : undefined,
          email: s.email ? String(s.email) : undefined,
          supplies: s.address ? String(s.address) : 'Essential MHO Medicines',
          leadDays: Number(s.lead_time_days || 7),
        }))

        orders = (ordList.items || []).map((o) => ({
          id: String(o.id),
          numericId: Number(o.id),
          ref: String(o.po_ref),
          medicineId: String(o.medicine_id),
          label: String(o.medicine_label),
          qty: Number(o.quantity),
          status: String(o.status) as SupplyOrder['status'],
          requestedBy: String(o.requested_by),
          requestedRole: 'MHO Staff',
          reason: o.notes ? String(o.notes) : undefined,
          createdAt: String(o.created_at),
          supplierId: o.supplier_id ? String(o.supplier_id) : undefined,
          supplierName: o.supplier_name ? String(o.supplier_name) : undefined,
          deliveredAt: o.delivered_at ? String(o.delivered_at) : undefined,
        }))

        dispensings = mapDispensings(dispList.items || [])
        appointments = mapAppointments(apptList.items || [])
        consultations = mapConsultations(conList.items || [])
        vaccinations = mapVaccinations(vacList.items || [])

        staff = (staffList.items || []).map((st) => ({
          id: String(st.id),
          numericId: Number(st.id),
          name: String(st.full_name),
          email: String(st.email),
          username: st.username ? String(st.username) : undefined,
          authoritativeRole: String(st.role) as Staff['authoritativeRole'],
          role: mapAuthoritativeToDisplayRole(String(st.role) as NonNullable<Staff['authoritativeRole']>) as Staff['role'],
          title: st.title ? String(st.title) : undefined,
          active: Boolean(st.is_active),
        }))

        audit = (audList.items || []).map((au) => ({
          id: String(au.id),
          at: String(au.created_at),
          actor: String(au.actor_name || 'System'),
          role: String(au.actor_role || 'SYSTEM'),
          action: String(au.event_type || 'EVENT').toLowerCase(),
          entity: String(au.resource_type || 'system'),
          summary: String(au.details || `${au.event_type} on ${au.resource_type}`),
        }))

        support = (supTktList.items || []).map((sp) => ({
          id: String(sp.id),
          numericId: Number(sp.id),
          name: String(sp.name),
          email: String(sp.email),
          message: String(sp.message),
          createdAt: String(sp.created_at),
          status: String(sp.status) as SupportRequest['status'],
        }))
      }

      const transactions = consultations.slice(0, 40).map((c, idx) => ({
        id: `tx-${c.id}`,
        txId: `MHO-${String(idx + 1).padStart(4, '0')}`,
        service: c.type,
        residentName: c.residentName,
        doctor: c.doctor,
        barangay: c.barangay || 'San Juan',
        amount: 0,
        date: c.date,
      }))

      setData({
        residents,
        medicines,
        services,
        dispensings,
        transactions,
        units,
        announcements,
        appointments,
        tickets,
        consultations,
        vaccinations,
        audit,
        staff,
        support,
        suppliers,
        orders,
        knowledge,
      })

      setBackend('shared')
      setStale(false)
      setError(null)
      setLoaded(true)
      await refreshPendingCount()
    } catch (err: unknown) {
      setLoaded(true)
      setStale(!navigator.onLine)
      setError(err instanceof Error ? err.message : 'Unable to reach SMILECare server')
      await refreshPendingCount()
    }
  }, [refreshPendingCount])

  const syncOutboxNow = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) {
      return { synced: 0, conflicts: 0, failed: 0 }
    }
    const items = await offlineDb.outbox_queue.where('status').equals('PENDING').sortBy('id')
    if (items.length === 0) {
      await refreshPendingCount()
      return { synced: 0, conflicts: 0, failed: 0 }
    }

    syncingRef.current = true
    setSyncing(true)
    let synced = 0
    let conflicts = 0
    let failed = 0

    try {
      for (const it of items) {
        if (it.id !== undefined) await offlineDb.outbox_queue.update(it.id, { status: 'SYNCING' })
      }

      const resp = await apiRequest<{
        results: Array<{
          idempotency_key: string
          status: string
          conflict_id?: string
          message?: string
        }>
      }>('/sync/batch', {
        method: 'POST',
        body: {
          mutations: items.map((it) => ({
            idempotency_key: it.idempotency_key,
            entity_type: it.entity_type,
            entity_id: it.entity_id,
            base_version: it.base_version,
            operation_type: it.operation_type,
            payload: it.payload,
            payload_sha256: it.payload_sha256,
            client_timestamp: it.client_timestamp,
            device_id: it.device_id,
            user_id: it.user_id,
          })),
        },
      })

      for (const resItem of resp.results || []) {
        const match = items.find((x) => x.idempotency_key === resItem.idempotency_key)
        if (!match || match.id === undefined) continue

        if (resItem.status === 'SYNCED' || resItem.status === 'ALREADY_SYNCED') {
          await offlineDb.outbox_queue.delete(match.id)
          synced++
        } else if (resItem.status === 'CONFLICT') {
          await offlineDb.outbox_queue.update(match.id, {
            status: 'CONFLICT',
            conflict_id: resItem.conflict_id,
            error_message: 'Conflict flagged for Admin review',
          })
          conflicts++
        } else {
          await offlineDb.outbox_queue.update(match.id, {
            status: 'FAILED',
            error_message: resItem.message || 'Rejected by server',
          })
          failed++
        }
      }

      await refreshPendingCount()
      await refreshAll()
      window.dispatchEvent(new CustomEvent('smilecare:outbox-changed'))
    } catch {
      // Revert back to PENDING so it retries cleanly on next reconnect
      for (const it of items) {
        if (it.id !== undefined) await offlineDb.outbox_queue.update(it.id, { status: 'PENDING' })
      }
      await refreshPendingCount()
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }

    return { synced, conflicts, failed }
  }, [refreshAll, refreshPendingCount])

  useEffect(() => {
    refreshAll()
  }, [refreshAll])

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      syncOutboxNow().then(() => refreshAll())
    }
    const onOffline = () => setOnline(false)
    const onOutbox = () => {
      refreshPendingCount()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('smilecare:outbox-changed', onOutbox)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('smilecare:outbox-changed', onOutbox)
    }
  }, [refreshAll, refreshPendingCount, syncOutboxNow])

  const storeValue = useMemo<Store>(() => {
    return {
      data,
      backend,
      loaded,
      stale,
      online,
      syncing,
      pending,
      conflictCount,
      readOnly: false,
      error,
      serverHealth,
      refreshAll,
      syncOutboxNow,

      async dispenseFefo(params) {
        const session = currentSession()
        if (!navigator.onLine && session) {
          await enqueueOfflineMutation({
            entityType: 'DISPENSING',
            entityId: `disp-${Date.now()}`,
            operationType: 'DELTA_DISPENSE',
            payload: params as unknown as Record<string, unknown>,
            userId: session.userId,
          })
          await refreshPendingCount()
          return { txRef: `OFFLINE-${Date.now().toString(36).toUpperCase()}`, receipts: [], queuedOffline: true }
        }
        const res = await apiRequest<{ txRef: string; receipts: DispenseReceiptItem[] }>('/dispensing', {
          method: 'POST',
          body: params,
        })
        await refreshAll()
        return res
      },

      async stockInBatch(params) {
        const session = currentSession()
        if (!navigator.onLine && session) {
          await enqueueOfflineMutation({
            entityType: 'STOCK_IN',
            entityId: String(params.medicineId),
            operationType: 'DELTA_STOCK_IN',
            payload: params as unknown as Record<string, unknown>,
            userId: session.userId,
          })
          await refreshPendingCount()
          return { ledgerId: 'offline-queued', balanceBefore: 0, balanceAfter: params.quantity, queuedOffline: true }
        }
        const res = await apiRequest<{ ledgerId: string; balanceBefore: number; balanceAfter: number }>('/inventory/stock-in', {
          method: 'POST',
          body: params,
        })
        await refreshAll()
        return res
      },

      async adjustBatch(params) {
        const res = await apiRequest<{ ledgerId: string; delta: number; balanceBefore: number; balanceAfter: number }>(
          `/inventory/batches/${params.batchId}/adjust`,
          { method: 'POST', body: params }
        )
        await refreshAll()
        return res
      },

      async transferUnitStock(params) {
        const res = await apiRequest<{ txRef: string }>('/inventory/transfer', {
          method: 'POST',
          body: params,
        })
        await refreshAll()
        return res
      },

      async callNextEpila(unitId, lane) {
        const res = await apiRequest<{ called: unknown }>(`/schedules/queue/${unitId}/call-next`, {
          method: 'POST',
          body: { lane },
        })
        await refreshAll()
        return res
      },

      async joinEpilaQueue(params) {
        const session = currentSession()
        if (!navigator.onLine && session) {
          await enqueueOfflineMutation({
            entityType: 'QUEUE',
            entityId: params.unitId,
            operationType: 'CREATE',
            payload: params as unknown as Record<string, unknown>,
            userId: session.userId,
          })
          await refreshPendingCount()
          return { ticketNumber: 'OFFLINE-Q', queuedOffline: true }
        }
        const res = await apiRequest<{ ticketNumber: string }>('/schedules/queue/join', {
          method: 'POST',
          body: params,
        })
        await refreshAll()
        return res
      },

      async add(c, row) {
        const r = row as Record<string, unknown>
        const session = currentSession()

        if (c === 'residents') {
          const res = await apiRequest<{ resident: { id: number } }>('/residents', {
            method: 'POST',
            body: {
              fullName: r.name,
              barangay: r.barangay,
              birthdate: r.birthdate || undefined,
              contactNumber: r.contact || undefined,
              address: r.address || undefined,
              email: r.email || '',
              isWalkin: Boolean(r.walkIn),
              autoApprove: r.status === 'APPROVED',
            },
          })
          await refreshAll()
          return String(res.resident.id)
        }

        if (c === 'medicines') {
          const initStock = Number(r.stock || 0)
          const expRaw = String(r.expiry || '2027-12')
          const expiryDate = /^\d{4}-\d{2}$/.test(expRaw) ? `${expRaw}-28` : expRaw
          const res = await apiRequest<{ id: number }>('/inventory/medicines', {
            method: 'POST',
            body: {
              genericName: r.name,
              brandName: r.brandName,
              dosageForm: r.form || 'tablet',
              strength: r.strength,
              category: r.category || 'Primary Care',
              abcClass: r.abcClass || 'B',
              venClass: r.venClass || 'E',
              unit: r.unit || 'tablets',
              reorderLevel: Number(r.reorderLevel || 100),
              purpose: r.purpose,
              usageGuidance: r.usage,
              ...(initStock > 0
                ? {
                    initialBatch: {
                      batchNumber: `LOT-${Date.now().toString(36).toUpperCase().slice(-5)}`,
                      expiryDate,
                      quantity: initStock,
                      storageLocation: String(r.location || 'Central Dispensary'),
                    },
                  }
                : {}),
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'services') {
          const res = await apiRequest<{ id: number }>('/schedules', {
            method: 'POST',
            body: {
              name: r.name,
              category: r.category || r.name,
              barangay: r.barangay || 'San Juan',
              location: r.location,
              unitId: r.unitId || 'unit-sj',
              scheduleDate: r.date,
              startTime: r.start || '08:00',
              endTime: r.end || '15:00',
              capacity: Number(r.capacity || 60),
              doctorName: r.doctorName,
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'appointments') {
          const meds = Array.isArray(r.medicines)
            ? (r.medicines as { medicineId: string; label: string; qty: number }[]).map((m) => ({
                medicineId: Number(m.medicineId),
                label: m.label,
                qty: Number(m.qty),
              }))
            : undefined
          const res = await apiRequest<{ id: number }>('/schedules/appointments', {
            method: 'POST',
            body: {
              residentId: r.residentId ? Number(r.residentId) : session?.numericResidentId,
              scheduleId: r.serviceId ? Number(r.serviceId) : undefined,
              serviceName: r.serviceName || 'Medicine Pickup Request',
              barangay: r.barangay || session?.barangay || 'San Juan',
              location: r.location,
              appointmentDate: r.date,
              timeSlot: r.time || '09:00 - 09:30',
              doctorName: r.doctor,
              requestedMedicines: meds,
              notes: r.notes,
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'tickets') {
          const res = await apiRequest<{ id: number; ticketNumber: string }>('/schedules/queue/join', {
            method: 'POST',
            body: {
              residentId: r.residentId ? Number(r.residentId) : session?.numericResidentId,
              residentName: r.residentName,
              unitId: r.unitId,
              purpose: r.purpose || 'Free Consultation',
              priorityLane: mapPriorityToDb(r.priority as string | undefined),
            },
          })
          await refreshAll()
          return String(res.id || res.ticketNumber)
        }

        if (c === 'consultations') {
          const bpParts = String(r.bp || '').split('/')
          const payload = {
            residentId: Number(r.residentId),
            consultationType: String(r.type || 'Free Consultation'),
            consultationDate: String(r.date || new Date().toISOString()).slice(0, 10),
            barangay: String(r.barangay || 'San Juan'),
            providerName: String(r.doctor || session?.name || 'MHO Physician'),
            bpSystolic: bpParts[0] && !Number.isNaN(Number(bpParts[0])) ? Number(bpParts[0]) : null,
            bpDiastolic: bpParts[1] && !Number.isNaN(Number(bpParts[1])) ? Number(bpParts[1]) : null,
            bloodSugarMgdl: r.bloodSugar ? Number(r.bloodSugar) : null,
            chiefComplaint: r.complaint ? String(r.complaint) : null,
            assessment: String(r.findings || r.complaint || 'Primary care consultation recorded'),
            recommendation: r.advice ? String(r.advice) : null,
          }
          if (!navigator.onLine && session) {
            const mut = await enqueueOfflineMutation({
              entityType: 'CONSULTATION',
              entityId: `con-${Date.now()}`,
              operationType: 'CREATE',
              payload,
              userId: session.userId,
            })
            await refreshPendingCount()
            return mut.idempotency_key
          }
          const res = await apiRequest<{ id: number }>('/consultations', { method: 'POST', body: payload })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'vaccinations') {
          const payload = {
            residentId: Number(r.residentId),
            vaccineName: String(r.vaccine),
            doseNumber: String(r.dose || 'Dose 1'),
            lotNumber: String(r.lot || 'LOT-MHO'),
            vaccinationDate: String(r.date || new Date().toISOString()).slice(0, 10),
            nextDueDate: r.nextDose ? String(r.nextDose).slice(0, 10) : null,
            barangay: String(r.barangay || 'San Juan'),
            administeredBy: String(r.administeredBy || session?.name || 'MHO Nurse'),
          }
          if (!navigator.onLine && session) {
            const mut = await enqueueOfflineMutation({
              entityType: 'VACCINATION',
              entityId: `vac-${Date.now()}`,
              operationType: 'CREATE',
              payload,
              userId: session.userId,
            })
            await refreshPendingCount()
            return mut.idempotency_key
          }
          const res = await apiRequest<{ id: number }>('/vaccinations', { method: 'POST', body: payload })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'announcements') {
          const catMap: Record<string, string> = {
            URGENT: 'URGENT',
            'ROLLING BOTIKA': 'SCHEDULE',
            SCHEDULE: 'SCHEDULE',
            PROGRAM: 'PROGRAM',
            ADVISORY: 'ADVISORY',
            APPOINTMENT: 'ADVISORY',
          }
          const res = await apiRequest<{ id: number }>('/announcements', {
            method: 'POST',
            body: {
              title: r.title,
              summary: r.summary,
              body: r.body,
              category: catMap[String(r.category)] || 'ADVISORY',
              barangay: r.barangay || null,
              imageUrl: r.imageUrl || undefined,
              isPinned: Boolean(r.isPinned ?? true),
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'knowledge') {
          const res = await apiRequest<{ id: number }>('/announcements/knowledge', {
            method: 'POST',
            body: {
              category: r.category,
              question: r.question,
              answer: r.answer,
              keywords: r.keywords,
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'suppliers') {
          const res = await apiRequest<{ id: number }>('/inventory/suppliers', {
            method: 'POST',
            body: {
              name: r.name,
              contactPerson: r.contact,
              phone: r.phone,
              email: r.email,
              address: r.supplies,
              leadTimeDays: Number(r.leadDays || 7),
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'orders') {
          const res = await apiRequest<{ id: number }>('/inventory/orders', {
            method: 'POST',
            body: {
              medicineId: Number(r.medicineId),
              quantity: Number(r.qty),
              supplierId: r.supplierId ? Number(r.supplierId) : undefined,
              notes: r.reason || r.notes,
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'staff') {
          const authRole = mapDisplayToAuthoritativeRole((r.role as Staff['role']) || 'Rolling Botika Staff')
          const res = await apiRequest<{ id: number }>('/admin/staff', {
            method: 'POST',
            body: {
              fullName: r.name,
              email: r.email,
              password: (r as { password?: string }).password || 'SmileCare2026',
              role: authRole,
              title: r.title,
            },
          })
          await refreshAll()
          return String(res.id)
        }

        if (c === 'support') {
          const res = await apiRequest<{ id: number }>('/support', {
            method: 'POST',
            body: {
              name: r.name,
              email: r.email,
              message: r.message,
            },
          })
          await refreshAll()
          return String(res.id)
        }

        return uid()
      },

      async update(c, id, patch) {
        const p = patch as Record<string, unknown>
        const session = currentSession()

        if (c === 'residents') {
          if (p.status && session?.authoritativeRole === 'ADMIN') {
            await apiRequest(`/residents/${id}/verify`, {
              method: 'PATCH',
              body: { status: p.status, remarks: p.remarks },
            })
          } else {
            const payload = {
              fullName: p.name,
              barangay: p.barangay,
              birthdate: p.birthdate,
              contactNumber: p.contact,
              address: p.address,
              idDocumentName: p.idDocument,
              idDocumentData: p.idDocumentData,
              rowVersion: p.rowVersion,
            }
            if (!navigator.onLine && session) {
              const cur = data.residents.find((x) => x.id === id)
              await enqueueOfflineMutation({
                entityType: 'RESIDENT',
                entityId: id,
                baseVersion: cur?.rowVersion ?? 1,
                operationType: 'UPDATE',
                payload,
                userId: session.userId,
              })
              await refreshPendingCount()
              return
            }
            await apiRequest(`/residents/${id}`, { method: 'PATCH', body: payload })
          }
          await refreshAll()
          return
        }

        if (c === 'medicines') {
          await apiRequest(`/inventory/medicines/${id}`, {
            method: 'PATCH',
            body: {
              genericName: p.name,
              brandName: p.brandName,
              dosageForm: p.form,
              strength: p.strength,
              category: p.category,
              abcClass: p.abcClass,
              venClass: p.venClass,
              unit: p.unit,
              reorderLevel: p.reorderLevel !== undefined ? Number(p.reorderLevel) : undefined,
              purpose: p.purpose,
              usageGuidance: p.usage,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'services') {
          await apiRequest(`/schedules/${id}`, {
            method: 'PATCH',
            body: {
              name: p.name,
              category: p.category,
              barangay: p.barangay,
              location: p.location,
              scheduleDate: p.date,
              startTime: p.start,
              endTime: p.end,
              capacity: p.capacity !== undefined ? Number(p.capacity) : undefined,
              status: p.status,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'units') {
          const stMap: Record<string, string> = { 'IN PROGRESS': 'IN_PROGRESS', OPEN: 'OPEN', CLOSED: 'CLOSED' }
          await apiRequest(`/schedules/units/${id}`, {
            method: 'PATCH',
            body: {
              status: p.status ? stMap[String(p.status)] || p.status : undefined,
              barangay: p.barangay,
              location: p.location,
              openUntil: p.until,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'appointments') {
          await apiRequest(`/schedules/appointments/${id}`, {
            method: 'PATCH',
            body: {
              status: p.status,
              doctorName: p.doctor,
              notes: p.notes,
              approvedMedicines: Array.isArray(p.medicines)
                ? (p.medicines as { medicineId: string; approvedQty?: number }[])
                    .filter((m) => typeof m.approvedQty === 'number')
                    .map((m) => ({ medicineId: Number(m.medicineId), approvedQty: m.approvedQty }))
                : undefined,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'tickets') {
          const stRaw = p.status === 'DONE' ? 'COMPLETED' : p.status
          await apiRequest(`/schedules/queue/tickets/${id}`, {
            method: 'PATCH',
            body: { status: stRaw },
          })
          await refreshAll()
          return
        }

        if (c === 'consultations') {
          const bpParts = String(p.bp || '').split('/')
          await apiRequest(`/consultations/${id}`, {
            method: 'PATCH',
            body: {
              consultationType: p.type,
              consultationDate: p.date ? String(p.date).slice(0, 10) : undefined,
              barangay: p.barangay,
              providerName: p.doctor,
              bpSystolic: bpParts[0] && !Number.isNaN(Number(bpParts[0])) ? Number(bpParts[0]) : undefined,
              bpDiastolic: bpParts[1] && !Number.isNaN(Number(bpParts[1])) ? Number(bpParts[1]) : undefined,
              bloodSugarMgdl: p.bloodSugar !== undefined ? Number(p.bloodSugar) : undefined,
              chiefComplaint: p.complaint,
              assessment: p.findings,
              recommendation: p.advice,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'vaccinations') {
          await apiRequest(`/vaccinations/${id}`, {
            method: 'PATCH',
            body: {
              vaccineName: p.vaccine,
              doseNumber: p.dose,
              lotNumber: p.lot,
              vaccinationDate: p.date ? String(p.date).slice(0, 10) : undefined,
              nextDueDate: p.nextDose ? String(p.nextDose).slice(0, 10) : undefined,
              barangay: p.barangay,
              administeredBy: p.administeredBy,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'announcements') {
          await apiRequest(`/announcements/${id}`, {
            method: 'PATCH',
            body: {
              title: p.title,
              summary: p.summary,
              body: p.body,
              barangay: p.barangay,
              isPinned: p.isPinned,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'orders') {
          await apiRequest(`/inventory/orders/${id}`, {
            method: 'PATCH',
            body: {
              status: p.status,
              supplierId: p.supplierId ? Number(p.supplierId) : undefined,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'staff') {
          const authRole = p.role ? mapDisplayToAuthoritativeRole(p.role as Staff['role']) : undefined
          await apiRequest(`/admin/staff/${id}`, {
            method: 'PATCH',
            body: {
              fullName: p.name,
              role: authRole,
              title: p.title,
              isActive: p.active,
            },
          })
          await refreshAll()
          return
        }

        if (c === 'support') {
          await apiRequest(`/admin/support/${id}/resolve`, {
            method: 'PATCH',
            body: { resolutionNote: 'Resolved via SMILECare Admin' },
          })
          await refreshAll()
          return
        }
      },

      async remove(c, id) {
        if (c === 'residents') await apiRequest(`/residents/${id}`, { method: 'DELETE' })
        else if (c === 'medicines') await apiRequest(`/inventory/medicines/${id}`, { method: 'DELETE' })
        else if (c === 'services') await apiRequest(`/schedules/${id}`, { method: 'DELETE' })
        else if (c === 'consultations') await apiRequest(`/consultations/${id}`, { method: 'DELETE' })
        else if (c === 'vaccinations') await apiRequest(`/vaccinations/${id}`, { method: 'DELETE' })
        else if (c === 'announcements') await apiRequest(`/announcements/${id}`, { method: 'DELETE' })
        else if (c === 'knowledge') await apiRequest(`/announcements/knowledge/${id}`, { method: 'DELETE' })
        else if (c === 'dispensings') {
          throw new ApiError('Dispensing transactions are part of the immutable clinical/inventory ledger and cannot be deleted.', 403, 'IMMUTABLE_LEDGER')
        }
        await refreshAll()
      },

      log() {
        // Server automatically writes authoritative security_audit_logs on all authenticated mutations
      },

      setActor(a) {
        actorRef.current = a
      },

      async restore() {
        await refreshAll()
        return 0
      },

      resetLocal() {
        refreshAll()
      },
    }
  }, [backend, conflictCount, data, error, loaded, online, pending, refreshAll, refreshPendingCount, serverHealth, stale, syncOutboxNow, syncing])

  return <Ctx.Provider value={storeValue}>{children}</Ctx.Provider>
}

export function useStore(): Store {
  const s = useContext(Ctx)
  if (!s) throw new Error('useStore must be used inside DataProvider')
  return s
}

/* ---------- Mapping Helpers ---------- */
function mapDispensings(rows: Record<string, unknown>[]): Dispensing[] {
  // Group rows sharing the same tx_ref into multi-line Dispensing views
  const byRef = new Map<string, Dispensing>()
  for (const d of rows) {
    const ref = String(d.tx_ref)
    const item = {
      medicineId: String(d.medicine_id),
      label: `${d.generic_name} (${d.strength})`,
      qty: Number(d.quantity_dispensed),
      batchNumber: d.batch_number ? String(d.batch_number) : undefined,
      expiryDate: d.expiry_date ? String(d.expiry_date).slice(0, 10) : undefined,
    }
    const existing = byRef.get(ref)
    if (existing) {
      existing.items.push(item)
    } else {
      byRef.set(ref, {
        id: String(d.id),
        ref,
        residentId: String(d.resident_id),
        residentName: String(d.resident_name || 'Resident'),
        qrCodeId: d.qr_code_id ? String(d.qr_code_id) : undefined,
        items: [item],
        status: 'COMPLETED',
        date: String(d.created_at),
        source: String(d.unit_id || 'central'),
        barangayLocation: String(d.barangay_location || ''),
        verifiedBy: d.dispensed_by_name ? String(d.dispensed_by_name) : undefined,
        sourceMode: (d.source_mode as Dispensing['sourceMode']) || 'ONLINE',
        note: d.notes ? String(d.notes) : undefined,
      })
    }
  }
  return Array.from(byRef.values())
}

function mapConsultations(rows: Record<string, unknown>[], fallbackName = 'Resident'): Consultation[] {
  return rows.map((c) => ({
    id: String(c.id),
    numericId: Number(c.id),
    residentId: String(c.resident_id),
    residentName: String(c.resident_name || fallbackName),
    barangay: String(c.barangay || 'San Juan'),
    date: String(c.consultation_date || c.created_at),
    type: String(c.consultation_type),
    complaint: c.chief_complaint ? String(c.chief_complaint) : undefined,
    bp: c.bp_systolic && c.bp_diastolic ? `${c.bp_systolic}/${c.bp_diastolic}` : undefined,
    bpSystolic: c.bp_systolic ? Number(c.bp_systolic) : undefined,
    bpDiastolic: c.bp_diastolic ? Number(c.bp_diastolic) : undefined,
    bloodSugar: c.blood_sugar_mgdl ? Number(c.blood_sugar_mgdl) : undefined,
    temperatureC: c.temperature_c ? Number(c.temperature_c) : undefined,
    weightKg: c.weight_kg ? Number(c.weight_kg) : undefined,
    findings: c.assessment ? String(c.assessment) : undefined,
    advice: c.recommendation ? String(c.recommendation) : undefined,
    followUpDate: c.follow_up_date ? String(c.follow_up_date).slice(0, 10) : undefined,
    doctor: String(c.provider_name || 'MHO Physician'),
    location: `Brgy. ${c.barangay || 'Taytay'}`,
  }))
}

function mapVaccinations(rows: Record<string, unknown>[], fallbackName = 'Resident'): Vaccination[] {
  return rows.map((v) => ({
    id: String(v.id),
    numericId: Number(v.id),
    residentId: String(v.resident_id),
    residentName: String(v.resident_name || fallbackName),
    barangay: String(v.barangay || 'San Juan'),
    vaccine: String(v.vaccine_name),
    dose: String(v.dose_number),
    lot: String(v.lot_number),
    site: v.site ? String(v.site) : undefined,
    date: String(v.vaccination_date || v.created_at),
    nextDose: v.next_due_date ? String(v.next_due_date).slice(0, 10) : undefined,
    location: `Brgy. ${v.barangay || 'Taytay'}`,
    administeredBy: String(v.administered_by || 'MHO Nurse'),
  }))
}

function mapAppointments(rows: Record<string, unknown>[]): Appointment[] {
  return rows.map((a) => {
    const medsRaw = Array.isArray(a.requestedMedicines) ? (a.requestedMedicines as { medicineId: number; label: string; qty: number; approvedQty?: number }[]) : []
    const meds = medsRaw.map((m) => ({
      medicineId: String(m.medicineId),
      label: m.label,
      qty: Number(m.qty),
      ...(typeof m.approvedQty === 'number' ? { approvedQty: m.approvedQty } : {}),
    }))
    return {
      id: String(a.id),
      numericId: Number(a.id),
      ref: String(a.appt_ref),
      residentId: String(a.resident_id),
      residentName: String(a.resident_name || 'Resident'),
      barangay: String(a.barangay || ''),
      kind: meds.length > 0 && a.schedule_id ? 'both' : meds.length > 0 ? 'medicine' : 'appointment',
      serviceId: a.schedule_id ? String(a.schedule_id) : undefined,
      serviceName: String(a.service_name),
      date: String(a.appointment_date).slice(0, 10),
      time: a.time_slot ? String(a.time_slot) : undefined,
      location: String(a.location),
      doctor: a.doctor_name ? String(a.doctor_name) : undefined,
      medicines: meds.length > 0 ? meds : undefined,
      status: String(a.status) as Appointment['status'],
      createdAt: String(a.created_at || new Date().toISOString()),
      notes: a.notes ? String(a.notes) : undefined,
    }
  })
}
