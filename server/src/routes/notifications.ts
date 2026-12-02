import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows } from '../db.js'
import { optionalAuth, requireAuth } from '../middleware/auth.js'
import { notificationService } from '../services/notificationService.js'

export const notificationsRouter = Router()

notificationsRouter.get('/vapid-public-key', optionalAuth, (_req, res) => {
  res.json({ publicKey: notificationService.publicKey })
})

notificationsRouter.post('/subscribe', requireAuth, async (req, res) => {
  const schema = z.object({
    endpoint: z.string().url().max(512),
    keys: z.object({
      p256dh: z.string().min(8).max(255),
      auth: z.string().min(4).max(128),
    }),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid Web Push subscription object.' })
    return
  }

  await notificationService.subscribe(req.user!.id, parsed.data, String(req.headers['user-agent'] || '').slice(0, 250))
  res.status(201).json({ subscribed: true })
})

notificationsRouter.delete('/unsubscribe', requireAuth, async (req, res) => {
  const endpoint = String(req.body?.endpoint || req.query.endpoint || '').trim()
  if (!endpoint) {
    res.status(400).json({ error: 'MISSING_ENDPOINT', message: 'Subscription endpoint required.' })
    return
  }
  await notificationService.unsubscribe(req.user!.id, endpoint)
  res.json({ unsubscribed: true })
})

notificationsRouter.get('/', requireAuth, async (req, res) => {
  const category = String(req.query.category || '').trim()
  const unreadOnly = req.query.unreadOnly === 'true'

  const clauses = ['(user_id = ? OR role_target = ?)']
  const params: unknown[] = [req.user!.id, req.user!.role]

  if (category) {
    clauses.push('category = ?')
    params.push(category)
  }
  if (unreadOnly) {
    clauses.push('is_read = 0')
  }

  const rows = await queryRows<RowDataPacket[]>(
    `SELECT * FROM notifications
     WHERE ${clauses.join(' AND ')}
     ORDER BY created_at DESC, id DESC
     LIMIT 80`,
    params
  )

  const unreadCount = rows.filter((r) => !r.is_read).length

  res.json({
    unreadCount,
    items: rows.map((r) => ({
      ...r,
      metadata: typeof r.metadata_json === 'string' ? JSON.parse(r.metadata_json) : r.metadata_json,
    })),
  })
})

notificationsRouter.patch('/read-all', requireAuth, async (req, res) => {
  await execSql('UPDATE notifications SET is_read = 1 WHERE (user_id = ? OR role_target = ?) AND is_read = 0', [
    req.user!.id,
    req.user!.role,
  ])
  res.json({ ok: true })
})

notificationsRouter.patch('/:id/read', requireAuth, async (req, res) => {
  const id = Number(req.params.id)
  await execSql('UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id = ? OR role_target = ?)', [
    id,
    req.user!.id,
    req.user!.role,
  ])
  res.json({ ok: true })
})
