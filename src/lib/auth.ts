import type { AuthoritativeRole, StaffRole } from './types'
import { apiRequest, setMemoryAccessToken } from './api'
import { clearSensitiveOfflineCache, wipeAllLocalData } from './offlineDb'

export type AccountKind = 'staff' | 'resident'

export interface Session {
  userId: number
  kind: AccountKind
  name: string
  email: string
  authoritativeRole: AuthoritativeRole
  role: StaffRole | 'Resident'
  title?: string
  barangay?: string
  residentId?: string
  numericResidentId?: number | null
  qrCodeId?: string | null
  signedQrPayload?: string | null
  verificationStatus?: string | null
}

const SESSION_CACHE_KEY = 'smilecare:active_session_meta:v3'

export function mapAuthoritativeToDisplayRole(role: AuthoritativeRole): StaffRole | 'Resident' {
  switch (role) {
    case 'ADMIN':
      return 'Administrator'
    case 'DOCTOR':
      return 'Municipal Health Doctor'
    case 'PHARMACIST':
      return 'Pharmacist'
    case 'ROLLING_BOTIKA_STAFF':
      return 'Rolling Botika Staff'
    case 'RESIDENT':
    default:
      return 'Resident'
  }
}

export function mapDisplayToAuthoritativeRole(role: StaffRole): AuthoritativeRole {
  switch (role) {
    case 'Administrator':
      return 'ADMIN'
    case 'Municipal Health Doctor':
      return 'DOCTOR'
    case 'Pharmacist':
      return 'PHARMACIST'
    case 'Rolling Botika Staff':
      return 'ROLLING_BOTIKA_STAFF'
  }
}

interface BackendAuthUser {
  id: number
  email: string
  fullName: string
  role: AuthoritativeRole
  title?: string | null
  barangay?: string | null
  residentId?: number | null
  qrCodeId?: string | null
  signedQrPayload?: string | null
  verificationStatus?: string | null
}

export function toClientSession(u: BackendAuthUser): Session {
  return {
    userId: u.id,
    kind: u.role === 'RESIDENT' ? 'resident' : 'staff',
    name: u.fullName,
    email: u.email,
    authoritativeRole: u.role,
    role: mapAuthoritativeToDisplayRole(u.role),
    title: u.title || undefined,
    barangay: u.barangay || undefined,
    residentId: u.residentId ? String(u.residentId) : undefined,
    numericResidentId: u.residentId ?? null,
    qrCodeId: u.qrCodeId ?? null,
    signedQrPayload: u.signedQrPayload ?? null,
    verificationStatus: u.verificationStatus ?? null,
  }
}

export const normEmail = (e: string) => e.trim().toLowerCase()

export function saveSession(s: Session, remember = true) {
  try {
    const target = remember ? localStorage : sessionStorage
    target.setItem(SESSION_CACHE_KEY, JSON.stringify(s))
  } catch {
    // Ignore storage error
  }
}

export function updateSession(patch: Partial<Session>) {
  for (const st of [localStorage, sessionStorage]) {
    try {
      const raw = st.getItem(SESSION_CACHE_KEY)
      if (raw) {
        st.setItem(SESSION_CACHE_KEY, JSON.stringify({ ...(JSON.parse(raw) as Session), ...patch }))
      }
    } catch {
      // Ignore
    }
  }
}

export function currentSession(): Session | null {
  for (const st of [sessionStorage, localStorage]) {
    try {
      const raw = st.getItem(SESSION_CACHE_KEY)
      if (raw) return JSON.parse(raw) as Session
    } catch {
      // Ignore
    }
  }
  return null
}

export async function loginWithServer(identifier: string, password: string, remember = true): Promise<Session> {
  const res = await apiRequest<{ user: BackendAuthUser; accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { identifier: identifier.trim(), password },
    skipAuthRefresh: true,
  })
  setMemoryAccessToken(res.accessToken)
  const session = toClientSession(res.user)
  saveSession(session, remember)
  return session
}

export async function registerResidentWithServer(payload: {
  fullName: string
  email: string
  password: string
  barangay: string
  birthdate: string
  contactNumber: string
  address: string
  seniorPwdPregnant?: 'NONE' | 'SENIOR' | 'PWD' | 'PREGNANT'
  idDocumentName: string
  idDocumentData?: string
  privacyConsent: true
}): Promise<Session> {
  const res = await apiRequest<{ user: BackendAuthUser; accessToken: string }>('/auth/register-resident', {
    method: 'POST',
    body: payload,
    skipAuthRefresh: true,
  })
  setMemoryAccessToken(res.accessToken)
  const session = toClientSession(res.user)
  saveSession(session, true)
  return session
}

export async function verifyServerSession(): Promise<Session | null> {
  try {
    const res = await apiRequest<{ user: BackendAuthUser }>('/auth/me')
    const s = toClientSession(res.user)
    saveSession(s, true)
    return s
  } catch (err: unknown) {
    const code = (err as { statusCode?: number })?.statusCode
    if (code === 401 || code === 403) {
      localStorage.removeItem(SESSION_CACHE_KEY)
      sessionStorage.removeItem(SESSION_CACHE_KEY)
      setMemoryAccessToken(null)
      // The server no longer accepts this sign-in: don't leave health data behind on the device
      await clearSensitiveOfflineCache()
      return null
    }
    // If offline (statusCode === 0), preserve cached session for offline field van operation
    return currentSession()
  }
}

export const SIGNIN_NOTICE_KEY = 'smilecare-signin-notice'
export const REMOTE_SIGNOUT_EVENT = 'smilecare:remote-signout'

/** Lock / sign-out-everywhere reached this device: wipe all saved data and return to sign-in. */
let terminating = false
export async function terminateLocalSession(code: string, message: string): Promise<void> {
  if (terminating) return
  terminating = true
  try {
    setMemoryAccessToken(null)
    // Save the explanation first so the sign-in screen can show it however fast it appears
    const text =
      code === 'ACCOUNT_LOCKED'
        ? message || 'This account was locked by the Municipal Health Office. Data saved on this device was erased.'
        : 'You were signed out of all devices. Data saved on this device was erased. Please sign in again.'
    await wipeAllLocalData()
    sessionStorage.setItem(SIGNIN_NOTICE_KEY, text)
    window.dispatchEvent(new CustomEvent(REMOTE_SIGNOUT_EVENT, { detail: { code, text } }))
  } finally {
    terminating = false
  }
}

/** Sign out on every device (e.g. after losing a phone), then wipe this one. */
export async function logoutEverywhere(): Promise<void> {
  await apiRequest('/auth/logout-all', { method: 'POST' })
  await terminateLocalSession('SESSION_REVOKED', '')
}

export async function logout(): Promise<void> {
  try {
    await apiRequest('/auth/logout', { method: 'POST', skipAuthRefresh: true })
  } catch {
    // Proceed with local PII wipe even if network is offline
  }
  setMemoryAccessToken(null)
  localStorage.removeItem(SESSION_CACHE_KEY)
  sessionStorage.removeItem(SESSION_CACHE_KEY)
  await clearSensitiveOfflineCache()
}

/* ============================================================================
 * STRICT 5-ROLE PERMISSION MATRIX (PILLAR 2.3)
 * ============================================================================ */
export type Permission =
  | 'dashboard'
  | 'residents'
  | 'inventory'
  | 'services'
  | 'dispensing'
  | 'consultations'
  | 'vaccinations'
  | 'botika'
  | 'announcements'
  | 'smile-knowledge'
  | 'analytics'
  | 'staff'
  | 'sync-conflicts'
  | 'it-support'
  | 'backup'

export const ROLE_ACCESS: Record<AuthoritativeRole, Permission[]> = {
  RESIDENT: [],
  ADMIN: [
    'dashboard',
    'residents',
    'inventory',
    'services',
    'dispensing',
    'consultations',
    'vaccinations',
    'botika',
    'announcements',
    'smile-knowledge', // Ask SMILE knowledge base (only the Admin can change it)
    'analytics',
    'staff',
    'sync-conflicts',
    'it-support', // residents' help requests (only the Admin can read and resolve them)
    'backup',
  ],
  DOCTOR: [
    'dashboard',
    'residents',     // R (All)
    'inventory',     // R + Adj.
    'dispensing',    // R
    'services',      // CRUD
    'consultations', // CRUD
    'vaccinations',  // CRUD
    'botika',        // R
    'announcements', // R
    'analytics',     // Health Analytics
  ],
  PHARMACIST: [
    'dashboard',
    'residents',     // CR (Profile + Registration)
    'inventory',     // CRUD
    'dispensing',    // CRUD
    'services',      // R
    'botika',        // CRUD
    'announcements', // R
    'analytics',     // Inventory Analytics
    // Strict matrix: Consultations = —, Vaccinations = —
  ],
  ROLLING_BOTIKA_STAFF: [
    'dashboard',
    'residents',     // CR
    'inventory',     // R + Stock Tx
    'dispensing',    // CRUD
    'services',      // R
    'consultations', // CRUD
    'vaccinations',  // R
    'botika',        // CRUD
    'announcements', // R
    // Strict matrix: Analytics = —, Staff & Roles = —
  ],
}

export type Action =
  | 'record-consultation'
  | 'record-vaccination'
  | 'verify-resident'
  | 'delete-resident'
  | 'post-announcement'
  | 'register-walkin'
  | 'manage-inventory'      // Masterlist CRUD
  | 'stock-tx-inventory'    // Stock-In / Transfer
  | 'adjust-inventory'      // Batch Adjustment
  | 'dispense-medicine'     // FEFO Dispense
  | 'manage-services'       // Schedule/Appointments CRUD
  | 'manage-botika-queue'   // E-Pila Call Next / Unit Controls
  | 'approve-medicine-request' // Decide how much of a resident's medicine request is given

export const ROLE_ACTIONS: Record<AuthoritativeRole, Action[]> = {
  RESIDENT: [],
  ADMIN: [
    'record-consultation',
    'record-vaccination',
    'verify-resident',
    'delete-resident',
    'post-announcement',
    'register-walkin',
    'manage-inventory',
    'stock-tx-inventory',
    'adjust-inventory',
    'dispense-medicine',
    'manage-services',
    'manage-botika-queue',
    'approve-medicine-request',
  ],
  DOCTOR: [
    'record-consultation',
    'record-vaccination',
    'adjust-inventory',
    'manage-services',
  ],
  PHARMACIST: [
    'register-walkin',
    'manage-inventory',
    'stock-tx-inventory',
    'adjust-inventory',
    'dispense-medicine',
    'manage-botika-queue',
    'approve-medicine-request',
  ],
  ROLLING_BOTIKA_STAFF: [
    'register-walkin',
    'stock-tx-inventory',
    'adjust-inventory',
    'dispense-medicine',
    'record-consultation',
    'manage-botika-queue',
  ],
}

export function can(s: Session | null, p: Permission): boolean {
  if (!s || s.kind !== 'staff') return false
  return ROLE_ACCESS[s.authoritativeRole]?.includes(p) ?? false
}

export function canAct(s: Session | null, a: Action): boolean {
  if (!s || s.kind !== 'staff') return false
  return ROLE_ACTIONS[s.authoritativeRole]?.includes(a) ?? false
}

/* ============================================================================
 * WEB PUSH SUBSCRIPTION HELPERS (VAPID)
 * ============================================================================ */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const buffer = new ArrayBuffer(rawData.length)
  const outputArray = new Uint8Array(buffer)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export async function subscribeToWebPush(): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return false
  }
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return false

  const reg = await navigator.serviceWorker.ready
  const { publicKey } = await apiRequest<{ publicKey: string }>('/notifications/vapid-public-key')
  const existing = await reg.pushManager.getSubscription()
  const sub =
    existing ||
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }))

  const json = sub.toJSON()
  if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
    await apiRequest('/notifications/subscribe', {
      method: 'POST',
      body: {
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      },
    })
    return true
  }
  return false
}

export async function unsubscribeFromWebPush(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const reg = await navigator.serviceWorker.ready
  const sub = await reg.pushManager.getSubscription()
  if (sub) {
    const endpoint = sub.endpoint
    await sub.unsubscribe().catch(() => undefined)
    await apiRequest('/notifications/unsubscribe', { method: 'DELETE', body: { endpoint } }).catch(() => undefined)
  }
}
