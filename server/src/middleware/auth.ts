import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import type { Request, Response, NextFunction } from 'express'
import type { RowDataPacket } from 'mysql2/promise'
import { CONFIG } from '../config.js'
import { execSql, queryRows } from '../db.js'
import type { UserRole } from '../services/notificationService.js'

export interface AuthUser {
  id: number
  email: string
  fullName: string
  role: UserRole
  title: string | null
  barangay: string | null
  residentId: number | null
  qrCodeId: string | null
  verificationStatus: string | null
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser
    }
  }
}

export const ACCESS_COOKIE = 'smilecare_access'
export const REFRESH_COOKIE = 'smilecare_refresh'

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex')
}

export function signQrToken(qrCodeId: string, residentId: number): string {
  const sig = crypto
    .createHmac('sha256', CONFIG.qrSigningSecret)
    .update(`${qrCodeId}:${residentId}`)
    .digest('hex')
    .slice(0, 16)
  return `SC1:${qrCodeId}:${residentId}:${sig}`
}

export function verifySignedOrPlainQr(raw: string): { qrCodeId: string; signatureValid: boolean } {
  const trimmed = raw.trim()
  if (trimmed.startsWith('SC1:')) {
    const [, qrCodeId, resIdStr, sig] = trimmed.split(':')
    const resId = Number(resIdStr)
    if (qrCodeId && !Number.isNaN(resId) && sig) {
      const expected = crypto
        .createHmac('sha256', CONFIG.qrSigningSecret)
        .update(`${qrCodeId}:${resId}`)
        .digest('hex')
        .slice(0, 16)
      return { qrCodeId, signatureValid: sig === expected }
    }
  }
  return { qrCodeId: trimmed, signatureValid: false }
}

export function signAccessToken(user: AuthUser): string {
  return jwt.sign(
    {
      sub: String(user.id),
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      residentId: user.residentId,
    },
    CONFIG.jwt.accessSecret,
    { expiresIn: CONFIG.jwt.accessTtlSec }
  )
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url')
}

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
  res.cookie(ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    secure: CONFIG.jwt.cookieSecure,
    sameSite: 'strict',
    maxAge: CONFIG.jwt.accessTtlSec * 1000,
    path: '/',
  })
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    secure: CONFIG.jwt.cookieSecure,
    sameSite: 'strict',
    maxAge: CONFIG.jwt.refreshTtlDays * 86400 * 1000,
    path: '/api/v1/auth',
  })
}

export function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { path: '/' })
  res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' })
}

export async function writeSecurityAudit(params: {
  userId?: number | null
  actorName?: string | null
  actorRole?: string | null
  eventType: string
  resourceType: string
  resourceId?: string | null
  ipAddress?: string | null
  details?: string | null
  metadata?: Record<string, unknown>
}) {
  try {
    await execSql(
      `INSERT INTO security_audit_logs (user_id, actor_name, actor_role, event_type, resource_type, resource_id, ip_address, details, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.userId ?? null,
        params.actorName ?? null,
        params.actorRole ?? null,
        params.eventType,
        params.resourceType,
        params.resourceId ?? null,
        params.ipAddress ?? null,
        params.details ?? null,
        params.metadata ? JSON.stringify(params.metadata) : null,
      ]
    )
  } catch {
    // Never fail primary request if audit write encounters transient error
  }
}

interface UserLookupRow extends RowDataPacket {
  id: number
  email: string
  full_name: string
  role: UserRole
  title: string | null
  barangay: string | null
  resident_id: number | null
  is_active: number
  qr_code_id: string | null
  verification_status: string | null
  res_barangay: string | null
}

export async function loadActiveUserById(userId: number): Promise<AuthUser | null> {
  const rows = await queryRows<UserLookupRow[]>(
    `SELECT u.id, u.email, u.full_name, u.role, u.title, u.barangay, u.resident_id, u.is_active,
            r.qr_code_id, r.verification_status, r.barangay AS res_barangay
     FROM users u
     LEFT JOIN residents r ON r.id = u.resident_id
     WHERE u.id = ? LIMIT 1`,
    [userId]
  )
  const row = rows[0]
  if (!row || !row.is_active) return null
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    title: row.title,
    barangay: row.res_barangay || row.barangay,
    residentId: row.resident_id,
    qrCodeId: row.qr_code_id,
    verificationStatus: row.verification_status,
  }
}

function extractToken(req: Request): string | null {
  const cookieToken = req.cookies?.[ACCESS_COOKIE]
  if (cookieToken) return cookieToken
  const authHeader = req.headers.authorization
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim()
  }
  return null
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const token = extractToken(req)
  if (!token) return next()
  try {
    const decoded = jwt.verify(token, CONFIG.jwt.accessSecret) as { sub: string; iat?: number }
    if (!(await sessionBlockReason(Number(decoded.sub), decoded.iat))) {
      const user = await loadActiveUserById(Number(decoded.sub))
      if (user) req.user = user
    }
  } catch {
    // Ignore invalid/expired token for optional auth
  }
  next()
}

/** Why a signed-in user is no longer allowed in (null = allowed). */
export async function sessionBlockReason(userId: number, issuedAtSec?: number): Promise<{ code: string; message: string } | null> {
  const rows = await queryRows<RowDataPacket[]>(
    'SELECT is_active, locked_at, sessions_revoked_at FROM users WHERE id = ? LIMIT 1',
    [userId]
  )
  const row = rows[0]
  if (!row) return { code: 'ACCOUNT_INACTIVE_OR_MISSING', message: 'Your account is no longer valid.' }
  if (row.locked_at) {
    return {
      code: 'ACCOUNT_LOCKED',
      message: 'This account was locked by the Municipal Health Office to protect your data. Visit or call the MHO to unlock it.',
    }
  }
  if (!row.is_active) return { code: 'ACCOUNT_INACTIVE_OR_MISSING', message: 'Your account is inactive or no longer valid.' }
  if (row.sessions_revoked_at && issuedAtSec !== undefined) {
    const revokedSec = Math.floor(new Date(`${String(row.sessions_revoked_at).replace(' ', 'T')}Z`).getTime() / 1000)
    if (issuedAtSec < revokedSec) {
      return { code: 'SESSION_REVOKED', message: 'You were signed out of all devices. Please sign in again.' }
    }
  }
  return null
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractToken(req)
  if (!token) {
    res.status(401).json({ error: 'AUTHENTICATION_REQUIRED', message: 'Please sign in to continue.' })
    return
  }
  let decoded: { sub: string; iat?: number }
  try {
    decoded = jwt.verify(token, CONFIG.jwt.accessSecret) as { sub: string; iat?: number }
  } catch {
    res.status(401).json({ error: 'TOKEN_EXPIRED_OR_INVALID', message: 'Your session has expired. Please sign in again.' })
    return
  }
  const blocked = await sessionBlockReason(Number(decoded.sub), decoded.iat)
  if (blocked) {
    clearAuthCookies(res)
    res.status(401).json({ error: blocked.code, message: blocked.message })
    return
  }
  const user = await loadActiveUserById(Number(decoded.sub))
  if (!user) {
    clearAuthCookies(res)
    res.status(401).json({ error: 'ACCOUNT_INACTIVE_OR_MISSING', message: 'Your account is inactive or no longer valid.' })
    return
  }
  req.user = user
  next()
}

export function requireRole(...allowedRoles: UserRole[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'AUTHENTICATION_REQUIRED', message: 'Please sign in to continue.' })
      return
    }
    if (!allowedRoles.includes(req.user.role)) {
      await writeSecurityAudit({
        userId: req.user.id,
        actorName: req.user.fullName,
        actorRole: req.user.role,
        eventType: 'ACCESS_DENIED_403',
        resourceType: req.baseUrl + req.path,
        ipAddress: req.ip,
        details: `Role ${req.user.role} attempted unauthorized ${req.method} ${req.originalUrl}`,
      })
      res.status(403).json({
        error: 'FORBIDDEN_ROLE',
        message: 'You do not have permission to access this Municipal Health Office resource.',
      })
      return
    }
    next()
  }
}

/**
 * Enforces IDOR protection on `/residents/:id*` endpoints:
 * - If `req.user.role === 'RESIDENT'`, `req.user.residentId` MUST equal `:id`.
 * - Otherwise `req.user.role` must be in `staffRoles`.
 */
export function requireSelfResidentOrRoles(...staffRoles: UserRole[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'AUTHENTICATION_REQUIRED', message: 'Please sign in to continue.' })
      return
    }
    const targetResidentId = Number(req.params.id)
    if (req.user.role === 'RESIDENT') {
      if (!req.user.residentId || req.user.residentId !== targetResidentId) {
        await writeSecurityAudit({
          userId: req.user.id,
          actorName: req.user.fullName,
          actorRole: req.user.role,
          eventType: 'IDOR_BLOCKED',
          resourceType: 'resident',
          resourceId: String(req.params.id),
          ipAddress: req.ip,
          details: `Resident #${req.user.residentId} blocked from accessing Resident #${req.params.id} (${req.method} ${req.originalUrl})`,
        })
        res.status(403).json({
          error: 'IDOR_FORBIDDEN',
          message: 'Access denied: under RA 10173, you may only view or modify your own resident health record.',
        })
        return
      }
      next()
      return
    }

    if (!staffRoles.includes(req.user.role)) {
      await writeSecurityAudit({
        userId: req.user.id,
        actorName: req.user.fullName,
        actorRole: req.user.role,
        eventType: 'ACCESS_DENIED_403',
        resourceType: 'resident',
        resourceId: String(req.params.id),
        ipAddress: req.ip,
        details: `Role ${req.user.role} denied ${req.method} ${req.originalUrl}`,
      })
      res.status(403).json({
        error: 'FORBIDDEN_ROLE',
        message: 'Your staff role does not have permission for this resident action.',
      })
      return
    }
    next()
  }
}
