import crypto from 'node:crypto'
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { CONFIG } from '../config.js'
import { execSql, queryRows, withTransaction } from '../db.js'
import {
  clearAuthCookies,
  generateRefreshToken,
  loadActiveUserById,
  REFRESH_COOKIE,
  requireAuth,
  sessionBlockReason,
  setAuthCookies,
  sha256Hex,
  signAccessToken,
  signQrToken,
  writeSecurityAudit,
} from '../middleware/auth.js'
import { smsService } from '../services/smsService.js'

export const authRouter = Router()

const LoginSchema = z.object({
  identifier: z.string().min(2, 'Enter your email or username').optional(),
  email: z.string().optional(),
  password: z.string().min(1, 'Enter your password'),
})

const RegisterResidentSchema = z.object({
  fullName: z.string().min(2, 'Full name is required').max(160),
  email: z.string().email('Valid email address is required').max(190),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  barangay: z.string().min(2).max(80),
  birthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid birth date (YYYY-MM-DD) is required'),
  sex: z.string().max(16).optional(),
  contactNumber: z.string().min(7).max(40),
  address: z.string().min(3).max(255),
  seniorPwdPregnant: z.enum(['NONE', 'SENIOR', 'PWD', 'PREGNANT']).optional(),
  idDocumentName: z.string().min(1, 'Valid ID document is required').max(190),
  idDocumentData: z.string().optional(),
  privacyConsent: z.literal(true, {
    errorMap: () => ({ message: 'Consent under RA 10173 (Data Privacy Act of 2012) is required.' }),
  }),
})

authRouter.post('/login', async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid credentials payload.' })
    return
  }

  const rawId = (parsed.data.identifier || parsed.data.email || '').trim().toLowerCase()
  if (!rawId) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Please enter your email or username.' })
    return
  }

  const rows = await queryRows<RowDataPacket[]>(
    `SELECT id, email, username, password_hash, full_name, role, is_active, locked_at
     FROM users
     WHERE LOWER(email) = ? OR LOWER(username) = ?
     LIMIT 1`,
    [rawId, rawId]
  )

  const row = rows[0]
  if (!row) {
    await writeSecurityAudit({
      eventType: 'LOGIN_FAILED',
      resourceType: 'auth',
      ipAddress: req.ip,
      details: `Unknown account login attempt for ${rawId}`,
    })
    res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email/username or password.' })
    return
  }

  const passwordMatch = await bcrypt.compare(parsed.data.password, String(row.password_hash))
  if (!passwordMatch) {
    await writeSecurityAudit({
      userId: Number(row.id),
      actorName: String(row.full_name),
      actorRole: String(row.role),
      eventType: 'LOGIN_FAILED',
      resourceType: 'auth',
      ipAddress: req.ip,
      details: 'Incorrect password',
    })
    res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email/username or password.' })
    return
  }

  if (!row.is_active) {
    await writeSecurityAudit({
      userId: Number(row.id),
      actorName: String(row.full_name),
      actorRole: String(row.role),
      eventType: 'LOGIN_REVOKED_BLOCKED',
      resourceType: 'auth',
      ipAddress: req.ip,
      details: 'Inactive/revoked user attempted sign-in',
    })
    res.status(403).json(
      row.locked_at
        ? {
            error: 'ACCOUNT_LOCKED',
            message: 'This account was locked by the Municipal Health Office to protect your data. Visit or call the MHO to unlock it.',
          }
        : { error: 'ACCOUNT_DEACTIVATED', message: 'Your SMILECare account has been deactivated by the Municipal Health Office.' }
    )
    return
  }

  const authUser = await loadActiveUserById(Number(row.id))
  if (!authUser) {
    res.status(403).json({ error: 'ACCOUNT_DEACTIVATED', message: 'Account is not active.' })
    return
  }

  const accessToken = signAccessToken(authUser)
  const refreshToken = generateRefreshToken()
  const refreshHash = sha256Hex(refreshToken)

  await execSql(
    `INSERT INTO refresh_tokens (user_id, token_hash, user_agent, ip_address, expires_at)
     VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY))`,
    [authUser.id, refreshHash, String(req.headers['user-agent'] || '').slice(0, 250), req.ip || null, CONFIG.jwt.refreshTtlDays]
  )
  await execSql('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [authUser.id])

  setAuthCookies(res, accessToken, refreshToken)

  await writeSecurityAudit({
    userId: authUser.id,
    actorName: authUser.fullName,
    actorRole: authUser.role,
    eventType: 'LOGIN_SUCCESS',
    resourceType: 'auth',
    ipAddress: req.ip,
    details: `${authUser.fullName} signed in (${authUser.role})`,
  })

  res.json({
    user: {
      ...authUser,
      signedQrPayload: authUser.qrCodeId && authUser.residentId ? signQrToken(authUser.qrCodeId, authUser.residentId) : null,
    },
    accessToken,
  })
})

authRouter.post('/register-resident', async (req, res) => {
  // Strictly forbid role escalation parameters
  if (req.body?.role && req.body.role !== 'RESIDENT') {
    await writeSecurityAudit({
      eventType: 'PRIVILEGE_ESCALATION_BLOCKED',
      resourceType: 'auth_register',
      ipAddress: req.ip,
      details: `Attempted self-registration with forbidden role=${String(req.body.role)}`,
    })
    res.status(403).json({
      error: 'FORBIDDEN_ROLE_REGISTRATION',
      message: 'Self-registration strictly creates RESIDENT accounts only. MHO staff accounts are provisioned exclusively by an Administrator.',
    })
    return
  }

  const parsed = RegisterResidentSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid registration data.' })
    return
  }

  const d = parsed.data
  const emailNorm = d.email.trim().toLowerCase()

  const existing = await queryRows<RowDataPacket[]>('SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1', [emailNorm])
  if (existing.length > 0) {
    res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email address already exists.' })
    return
  }

  const passwordHash = await bcrypt.hash(d.password, 12)
  const year = new Date().getUTCFullYear()

  const createdUserId = await withTransaction(async (conn) => {
    const [maxRows] = await conn.query<RowDataPacket[]>('SELECT COALESCE(MAX(id), 0) AS max_id FROM residents FOR UPDATE')
    const seq = 18500 + Number(maxRows[0]?.max_id ?? 0) + 1
    const qrCodeId = `SC-TAY-${year}-${String(seq).padStart(6, '0')}`

    const [resIns] = await conn.execute(
      `INSERT INTO residents
       (qr_code_id, full_name, email, barangay, birthdate, sex, contact_number, address, senior_pwd_pregnant,
        verification_status, id_document_name, id_document_data, is_walkin, privacy_consent_at, registered_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, 0, UTC_TIMESTAMP(), CURDATE())`,
      [
        qrCodeId,
        d.fullName.trim(),
        emailNorm,
        d.barangay,
        d.birthdate,
        d.sex || null,
        d.contactNumber.trim(),
        d.address.trim(),
        d.seniorPwdPregnant || 'NONE',
        d.idDocumentName,
        d.idDocumentData || null,
      ]
    )
    const residentId = (resIns as { insertId: number }).insertId

    const [userIns] = await conn.execute(
      `INSERT INTO users (email, password_hash, full_name, role, barangay, resident_id, is_active, last_login_at)
       VALUES (?, ?, ?, 'RESIDENT', ?, ?, 1, UTC_TIMESTAMP())`,
      [emailNorm, passwordHash, d.fullName.trim(), d.barangay, residentId]
    )
    return (userIns as { insertId: number }).insertId
  })

  const authUser = (await loadActiveUserById(createdUserId))!
  const accessToken = signAccessToken(authUser)
  const refreshToken = generateRefreshToken()
  await execSql(
    `INSERT INTO refresh_tokens (user_id, token_hash, user_agent, ip_address, expires_at)
     VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY))`,
    [authUser.id, sha256Hex(refreshToken), String(req.headers['user-agent'] || '').slice(0, 250), req.ip || null, CONFIG.jwt.refreshTtlDays]
  )

  setAuthCookies(res, accessToken, refreshToken)

  await writeSecurityAudit({
    userId: authUser.id,
    actorName: authUser.fullName,
    actorRole: 'RESIDENT',
    eventType: 'RESIDENT_REGISTERED',
    resourceType: 'resident',
    resourceId: String(authUser.residentId),
    ipAddress: req.ip,
    details: `New resident account registered (${authUser.qrCodeId}, Brgy. ${authUser.barangay})`,
  })

  res.status(201).json({
    user: {
      ...authUser,
      signedQrPayload: authUser.qrCodeId && authUser.residentId ? signQrToken(authUser.qrCodeId, authUser.residentId) : null,
    },
    accessToken,
  })
})

authRouter.post('/refresh', async (req, res) => {
  const rawRefresh = req.cookies?.[REFRESH_COOKIE] || req.body?.refreshToken
  if (!rawRefresh) {
    res.status(401).json({ error: 'MISSING_REFRESH_TOKEN', message: 'Session refresh token missing.' })
    return
  }

  const oldHash = sha256Hex(String(rawRefresh))
  const rows = await queryRows<RowDataPacket[]>(
    `SELECT id, user_id, revoked_at, expires_at
     FROM refresh_tokens
     WHERE token_hash = ? LIMIT 1`,
    [oldHash]
  )
  const tokenRow = rows[0]
  if (!tokenRow || tokenRow.revoked_at || new Date(`${tokenRow.expires_at}Z`) <= new Date()) {
    clearAuthCookies(res)
    // Locked account or "sign out of all devices": say so, so the device wipes its saved data
    const blocked = tokenRow ? await sessionBlockReason(Number(tokenRow.user_id), 0) : null
    if (blocked && (blocked.code === 'ACCOUNT_LOCKED' || blocked.code === 'SESSION_REVOKED')) {
      res.status(401).json({ error: blocked.code, message: blocked.message })
      return
    }
    res.status(401).json({ error: 'INVALID_REFRESH_TOKEN', message: 'Refresh session expired or revoked.' })
    return
  }

  const authUser = await loadActiveUserById(Number(tokenRow.user_id))
  if (!authUser) {
    await execSql('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE id = ?', [tokenRow.id])
    clearAuthCookies(res)
    res.status(403).json({ error: 'ACCOUNT_DEACTIVATED', message: 'Account is inactive.' })
    return
  }

  // Rotate refresh token
  const newRefresh = generateRefreshToken()
  const newHash = sha256Hex(newRefresh)
  await execSql('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(), replaced_by_hash = ? WHERE id = ?', [newHash, tokenRow.id])
  await execSql(
    `INSERT INTO refresh_tokens (user_id, token_hash, user_agent, ip_address, expires_at)
     VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY))`,
    [authUser.id, newHash, String(req.headers['user-agent'] || '').slice(0, 250), req.ip || null, CONFIG.jwt.refreshTtlDays]
  )

  const accessToken = signAccessToken(authUser)
  setAuthCookies(res, accessToken, newRefresh)

  res.json({
    user: {
      ...authUser,
      signedQrPayload: authUser.qrCodeId && authUser.residentId ? signQrToken(authUser.qrCodeId, authUser.residentId) : null,
    },
    accessToken,
  })
})

authRouter.post('/logout', optionalLogoutHandler)

// "Sign out of all devices": every session issued before now stops working, on every device
authRouter.post('/logout-all', requireAuth, async (req, res) => {
  const me = req.user!
  await execSql('UPDATE users SET sessions_revoked_at = UTC_TIMESTAMP() WHERE id = ?', [me.id])
  await execSql('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [me.id])
  await writeSecurityAudit({
    userId: me.id,
    actorName: me.fullName,
    actorRole: me.role,
    eventType: 'SESSIONS_REVOKED',
    resourceType: 'auth',
    resourceId: String(me.id),
    ipAddress: req.ip,
    details: 'User signed out of all devices',
  })
  clearAuthCookies(res)
  res.json({ ok: true, clearLocalPii: true })
})

async function optionalLogoutHandler(req: Parameters<typeof requireAuth>[0], res: Parameters<typeof requireAuth>[1]) {
  const rawRefresh = req.cookies?.[REFRESH_COOKIE]
  if (rawRefresh) {
    await execSql('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE token_hash = ?', [sha256Hex(String(rawRefresh))]).catch(
      () => undefined
    )
  }
  clearAuthCookies(res)
  res.json({ ok: true, clearLocalPii: true })
}

authRouter.get('/me', requireAuth, async (req, res) => {
  const u = req.user!
  res.json({
    user: {
      ...u,
      signedQrPayload: u.qrCodeId && u.residentId ? signQrToken(u.qrCodeId, u.residentId) : null,
    },
  })
})

authRouter.post('/forgot-password', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  if (!email || !email.includes('@')) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Enter a valid email address.' })
    return
  }
  const rows = await queryRows<RowDataPacket[]>(
    `SELECT u.id, u.full_name, r.contact_number
     FROM users u
     LEFT JOIN residents r ON r.id = u.resident_id
     WHERE LOWER(u.email) = ? AND u.is_active = 1 LIMIT 1`,
    [email]
  )
  if (rows.length === 0) {
    // Return generic message to avoid user enumeration while remaining helpful
    res.json({ ok: true, message: 'If an active SMILECare account matches this email, a 6-digit reset code has been issued.' })
    return
  }

  const code = String(crypto.randomInt(100000, 999999))
  await execSql(
    `UPDATE users
     SET reset_code_hash = ?, reset_code_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)
     WHERE id = ?`,
    [sha256Hex(code), rows[0].id]
  )

  if (rows[0].contact_number) {
    await smsService.sendSms({
      to: String(rows[0].contact_number),
      body: `SMILECare Taytay MHO password reset code: ${code} (valid for 15 minutes).`,
      category: 'AUTH_OTP',
    })
  }

  res.json({
    ok: true,
    message: 'A 6-digit verification code has been issued (valid for 15 minutes).',
    ...(CONFIG.nodeEnv !== 'production' ? { devVerificationCode: code } : {}),
  })
})

authRouter.post('/reset-password', async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    code: z.string().length(6),
    newPassword: z.string().min(8).max(128),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid reset input.' })
    return
  }

  const rows = await queryRows<RowDataPacket[]>(
    `SELECT id, reset_code_hash, reset_code_expires_at
     FROM users
     WHERE LOWER(email) = ? AND is_active = 1 LIMIT 1`,
    [parsed.data.email.trim().toLowerCase()]
  )
  const u = rows[0]
  if (
    !u ||
    !u.reset_code_hash ||
    u.reset_code_hash !== sha256Hex(parsed.data.code) ||
    new Date(`${u.reset_code_expires_at}Z`) <= new Date()
  ) {
    res.status(400).json({ error: 'INVALID_RESET_CODE', message: 'Invalid or expired 6-digit verification code.' })
    return
  }

  const hash = await bcrypt.hash(parsed.data.newPassword, 12)
  await execSql(
    'UPDATE users SET password_hash = ?, reset_code_hash = NULL, reset_code_expires_at = NULL, row_version = row_version + 1 WHERE id = ?',
    [hash, u.id]
  )
  await execSql('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ?', [u.id])

  res.json({ ok: true, message: 'Password updated. Please sign in with your new password.' })
})

authRouter.patch('/profile', requireAuth, async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(160).optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8).max(128).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid profile update.' })
    return
  }

  if (parsed.data.newPassword) {
    const rows = await queryRows<RowDataPacket[]>('SELECT password_hash FROM users WHERE id = ?', [req.user!.id])
    const ok = parsed.data.currentPassword && (await bcrypt.compare(parsed.data.currentPassword, String(rows[0]?.password_hash || '')))
    if (!ok) {
      res.status(400).json({ error: 'INVALID_PASSWORD', message: 'Current password is incorrect.' })
      return
    }
    const nextHash = await bcrypt.hash(parsed.data.newPassword, 12)
    await execSql('UPDATE users SET password_hash = ?, row_version = row_version + 1 WHERE id = ?', [nextHash, req.user!.id])
  }

  if (parsed.data.fullName) {
    await execSql('UPDATE users SET full_name = ?, row_version = row_version + 1 WHERE id = ?', [parsed.data.fullName.trim(), req.user!.id])
    if (req.user!.residentId) {
      await execSql('UPDATE residents SET full_name = ?, row_version = row_version + 1 WHERE id = ?', [
        parsed.data.fullName.trim(),
        req.user!.residentId,
      ])
    }
  }

  const updated = await loadActiveUserById(req.user!.id)
  res.json({ user: updated })
})
