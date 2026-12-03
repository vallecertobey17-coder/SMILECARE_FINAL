export type AuthoritativeRole = 'RESIDENT' | 'ADMIN' | 'DOCTOR' | 'PHARMACIST' | 'ROLLING_BOTIKA_STAFF'
export type StaffRole = 'Administrator' | 'Municipal Health Doctor' | 'Pharmacist' | 'Rolling Botika Staff'
export const STAFF_ROLES: StaffRole[] = ['Administrator', 'Municipal Health Doctor', 'Pharmacist', 'Rolling Botika Staff']

export type ResidentStatus = 'APPROVED' | 'PENDING' | 'REJECTED'
export interface Resident {
  id: string
  numericId?: number
  name: string
  healthId: string
  signedQrPayload?: string
  barangay: string
  status: ResidentStatus
  registered: string
  birthdate?: string
  sex?: string
  contact?: string
  address?: string
  email?: string
  priorityCategory?: 'NONE' | 'SENIOR' | 'PWD' | 'PREGNANT'
  walkIn?: boolean
  idDocument?: string
  idDocumentData?: string
  verifiedAt?: string
  verifiedBy?: string
  remarks?: string
  rowVersion?: number
  /** Has an online (app) account */
  hasAccount?: boolean
  /** Online account locked by the MHO (e.g. lost phone) */
  accountLocked?: boolean
  accountLockedReason?: string
  accountLockedAt?: string
}

export type BatchStatus = 'ACTIVE' | 'NEAR_EXPIRY' | 'EXPIRED' | 'DEPLETED'
export interface MedicineBatch {
  id: number
  medicineId: number
  batchNumber: string
  expiryDate: string // YYYY-MM-DD
  quantityAvailable: number
  initialQuantity: number
  supplierSource?: string
  storageLocation: string
  unitId: string
  status: BatchStatus
  rowVersion: number
}

export type LedgerActionType =
  | 'STOCK_IN'
  | 'DISPENSE_OUT'
  | 'ADJUSTMENT_IN'
  | 'ADJUSTMENT_OUT'
  | 'EXPIRED_DISPOSAL'
  | 'DAMAGED_WRITEOFF'
  | 'RETURN_IN'

export interface LedgerEntry {
  ledgerId: string
  medicineId: number
  medicineName: string
  strength: string
  unit: string
  batchId: number
  batchNumber: string
  expiryDate: string
  unitId: string
  storageLocation: string
  actionType: LedgerActionType
  quantityDelta: number
  balanceBefore: number
  balanceAfter: number
  referenceType?: string
  referenceId?: string
  reasonNotes?: string
  performedByUserId: number
  performedByName: string
  performedByRole: string
  sourceMode: 'ONLINE' | 'OFFLINE_SYNCED'
  clientDeviceId?: string
  idempotencyKey?: string
  createdAt: string
}

export interface Medicine {
  id: string
  numericId?: number
  name: string
  brandName?: string
  strength: string
  form: string
  category?: string
  abcClass?: 'A' | 'B' | 'C'
  venClass?: 'V' | 'E' | 'N'
  stock: number
  totalAvailable?: number
  nearExpiryQty?: number
  expiredQty?: number
  unit: string
  expiry: string // YYYY-MM or YYYY-MM-DD
  fefoNextBatchNumber?: string | null
  reorderLevel: number
  location?: string
  purpose?: string
  usage?: string
  batches?: MedicineBatch[]
  rowVersion?: number
}
export type MedicineStatus = 'GOOD' | 'LOW STOCK' | 'EXPIRING SOON' | 'EXPIRED' | 'OUT OF STOCK'

/** Official Taytay Rolling Botika community health programs. */
export const PROGRAMS = [
  'Free Consultation',
  'Rapid Blood Sugar Screening',
  'Medicine Distribution',
  'Vision & Vital Signs Screening',
  'Blood Pressure & Vital Signs Screening',
  'Vaccination & Immunization',
] as const

export type ServiceStatus = 'SCHEDULED' | 'ONGOING' | 'COMPLETED' | 'CANCELLED'
export interface Service {
  id: string
  numericId?: number
  name: string
  location: string
  barangay?: string
  date: string
  start: string
  end: string
  capacity: number
  booked: number
  status: ServiceStatus
  category?: string
  doctorName?: string
  unitId?: string
  rowVersion?: number
}

export type DispenseStatus = 'COMPLETED' | 'PENDING' | 'ERROR'
export interface DispenseItem {
  medicineId: string
  label: string
  qty: number
  /** On a resident's medicine request: how many the pharmacist approved (unset = not reviewed yet). */
  approvedQty?: number
  batchNumber?: string
  expiryDate?: string
}
export interface Dispensing {
  id: string
  ref: string
  residentName: string
  residentId?: string
  qrCodeId?: string
  items: DispenseItem[]
  status: DispenseStatus
  date: string
  note?: string
  source?: string
  barangayLocation?: string
  verifiedBy?: string
  sourceMode?: 'ONLINE' | 'OFFLINE_SYNCED'
  appointmentId?: string
}

export interface Transaction {
  id: string
  txId: string
  service: string
  residentName: string
  doctor: string
  barangay: string
  amount: number
  date: string
}

export type UnitStatus = 'IN PROGRESS' | 'OPEN' | 'CLOSED'
export interface Unit {
  id: string
  name: string
  location: string
  barangay?: string
  until: string
  operatingHours?: string
  served: number
  queue: number
  nowServingNumber?: string | null
  status: UnitStatus
  kind: 'Rolling Botika' | 'Health Office'
  description?: string
  stock?: Record<string, number>
  services?: string[]
  coords?: [number, number]
}

export type AnnouncementCategory = 'URGENT' | 'ROLLING BOTIKA' | 'ADVISORY' | 'APPOINTMENT' | 'SCHEDULE' | 'PROGRAM'
export interface Announcement {
  id: string
  numericId?: number
  title: string
  summary?: string
  body: string
  category: AnnouncementCategory
  date: string
  barangay?: string
  author?: string
  imageUrl?: string
  ctaLabel?: string
  ctaRoute?: string
  isPinned?: boolean
}

export type AppointmentStatus = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED'
export interface Appointment {
  id: string
  numericId?: number
  ref: string
  residentId: string
  residentName: string
  barangay?: string
  kind: 'appointment' | 'medicine' | 'both'
  serviceId?: string
  serviceName?: string
  date: string
  time?: string
  location: string
  doctor?: string
  medicines?: DispenseItem[]
  status: AppointmentStatus
  createdAt: string
  notes?: string
}

export type TicketStatus = 'WAITING' | 'CALLING' | 'SERVING' | 'DONE' | 'CANCELLED' | 'NO_SHOW'
export type PriorityType = 'Senior citizen' | 'PWD' | 'Pregnant'
export interface Ticket {
  id: string
  numericId?: number
  ticketCode?: string
  unitId: string
  unitName: string
  number: number
  residentId: string
  residentName: string
  purpose: string
  status: TicketStatus
  createdAt: string
  service?: string
  priority?: PriorityType
  order?: number
  calledAt?: string
  doneAt?: string
  noShows?: number
  walkIn?: boolean
}

export interface Consultation {
  id: string
  numericId?: number
  residentId?: string
  residentName: string
  barangay?: string
  date: string
  type: string
  complaint?: string
  bp?: string
  bpSystolic?: number
  bpDiastolic?: number
  bloodSugar?: number
  temperatureC?: number
  weightKg?: number
  findings?: string
  advice?: string
  followUpDate?: string
  doctor: string
  location: string
  unitId?: string
}

export interface Vaccination {
  id: string
  numericId?: number
  residentId?: string
  residentName: string
  barangay?: string
  vaccine: string
  dose: string
  date: string
  location: string
  administeredBy: string
  lot?: string
  site?: string
  nextDose?: string
}

export interface AuditEntry {
  id: string
  at: string
  actor: string
  role: string
  action: string
  entity: string
  summary: string
}

export interface Staff {
  id: string
  numericId?: number
  name: string
  email: string
  username?: string
  role: StaffRole
  authoritativeRole?: AuthoritativeRole
  title?: string
  active: boolean
}

export interface SupportRequest {
  id: string
  numericId?: number
  name: string
  email: string
  mobile?: string
  address?: string
  message: string
  createdAt: string
  status: 'OPEN' | 'RESOLVED'
}

export interface Supplier {
  id: string
  numericId?: number
  name: string
  contact: string
  phone?: string
  email?: string
  supplies: string
  leadDays: number
  availability?: string
}

export type SupplyOrderStatus = 'REQUESTED' | 'ORDERED' | 'DELIVERED' | 'CANCELLED'
export interface SupplyOrder {
  id: string
  numericId?: number
  ref: string
  medicineId: string
  label: string
  qty: number
  status: SupplyOrderStatus
  requestedBy: string
  requestedRole: string
  reason?: string
  createdAt: string
  supplierId?: string
  supplierName?: string
  orderedAt?: string
  expectedDate?: string
  deliveredAt?: string
  deliveredQty?: number
  notes?: string
}

export interface KnowledgeEntry {
  id: string
  numericId?: number
  question: string
  answer: string
  category: string
  keywords: string
}

export interface SyncConflictRecord {
  conflict_id: string
  idempotency_key?: string
  entity_type: string
  entity_id: string
  conflict_reason: string
  serverSnapshot: Record<string, unknown>
  incomingPayload: Record<string, unknown>
  submitted_by_user_id: number
  submitted_by_name: string
  device_id?: string
  status: 'OPEN' | 'RESOLVED_KEEP_SERVER' | 'RESOLVED_APPLY_INCOMING' | 'RESOLVED_MERGED'
  resolution_notes?: string
  created_at: string
  resolved_at?: string
}

export interface NotificationRecord {
  id: number
  user_id?: number | null
  role_target?: string | null
  category: string
  title: string
  body: string
  action_url?: string | null
  is_read: number
  created_at: string
}

export interface Collections {
  residents: Resident
  medicines: Medicine
  services: Service
  dispensings: Dispensing
  transactions: Transaction
  units: Unit
  announcements: Announcement
  appointments: Appointment
  tickets: Ticket
  consultations: Consultation
  vaccinations: Vaccination
  audit: AuditEntry
  staff: Staff
  support: SupportRequest
  suppliers: Supplier
  orders: SupplyOrder
  knowledge: KnowledgeEntry
}
export type CollectionName = keyof Collections
export const COLLECTIONS: CollectionName[] = [
  'residents',
  'medicines',
  'services',
  'dispensings',
  'transactions',
  'units',
  'announcements',
  'appointments',
  'tickets',
  'consultations',
  'vaccinations',
  'audit',
  'staff',
  'support',
  'suppliers',
  'orders',
  'knowledge',
]
