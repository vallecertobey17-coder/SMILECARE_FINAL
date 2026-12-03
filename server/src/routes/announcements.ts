import { Router } from 'express'
import { z } from 'zod'
import type { RowDataPacket } from 'mysql2/promise'
import { execSql, queryRows } from '../db.js'
import { optionalAuth, requireAuth, requireRole, writeSecurityAudit } from '../middleware/auth.js'
import { cacheService } from '../services/cacheService.js'
import { notificationService } from '../services/notificationService.js'

export const announcementsRouter = Router()

announcementsRouter.get('/', optionalAuth, async (_req, res) => {
  const cacheKey = 'public:announcements:list'
  const cached = await cacheService.get<unknown>(cacheKey)
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
    res.json(cached)
    return
  }

  const items = await queryRows<RowDataPacket[]>(
    'SELECT * FROM announcements ORDER BY is_pinned DESC, published_date DESC, id DESC LIMIT 100'
  )
  const payload = { items, updatedAt: new Date().toISOString() }
  await cacheService.set(cacheKey, payload, 60)
  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60')
  res.json(payload)
})

const AnnouncementSchema = z.object({
  title: z.string().min(3).max(200),
  summary: z.string().max(320).optional(),
  body: z.string().min(5).max(5000),
  category: z.enum(['ADVISORY', 'SCHEDULE', 'PROGRAM', 'URGENT']).optional(),
  barangay: z.string().max(80).nullable().optional(),
  imageUrl: z.string().max(255).nullable().optional(),
  ctaLabel: z.string().max(80).nullable().optional(),
  ctaRoute: z.string().max(80).nullable().optional(),
  isPinned: z.boolean().optional(),
  publishedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

announcementsRouter.post('/', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const parsed = AnnouncementSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Invalid announcement.' })
    return
  }
  const d = parsed.data
  const pubDate = d.publishedDate || new Date().toISOString().slice(0, 10)

  // Same announcement from the same person a moment ago (a repeat click or a retry after a slow connection
  // showed an error): return the one already published instead of posting it and notifying residents twice.
  const recent = await queryRows<RowDataPacket[]>(
    `SELECT id FROM announcements
     WHERE title = ? AND body = ? AND author_name = ? AND created_at > (NOW() - INTERVAL 10 MINUTE)
     ORDER BY id DESC LIMIT 1`,
    [d.title.trim(), d.body.trim(), req.user!.fullName]
  )
  if (recent.length > 0) {
    res.status(200).json({ id: Number(recent[0].id), duplicate: true })
    return
  }

  const ins = await execSql(
    `INSERT INTO announcements
     (title, summary, body, category, barangay, image_url, cta_label, cta_route, is_pinned, published_date, author_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.title.trim(),
      d.summary?.trim() || d.body.slice(0, 180),
      d.body.trim(),
      d.category || 'ADVISORY',
      d.barangay || null,
      d.imageUrl || null,
      d.ctaLabel || 'View Details',
      d.ctaRoute || 'my-announcements',
      d.isPinned ? 1 : 0,
      pubDate,
      req.user!.fullName,
    ]
  )

  await cacheService.invalidatePrefix('public:announcements')

  // Broadcast real Web Push + In-App notification to Residents
  await notificationService.dispatch({
    roleTargets: ['RESIDENT'],
    category: 'ANNOUNCEMENT',
    title: d.title.trim(),
    body: d.summary?.trim() || d.body.trim().slice(0, 160),
    actionUrl: '/#my-announcements',
    metadata: { announcementId: ins.insertId },
  })

  await writeSecurityAudit({
    userId: req.user!.id,
    actorName: req.user!.fullName,
    actorRole: req.user!.role,
    eventType: 'PUBLISH_ANNOUNCEMENT',
    resourceType: 'announcement',
    resourceId: String(ins.insertId),
    ipAddress: req.ip,
    details: `Published announcement "${d.title}" (pinned=${Boolean(d.isPinned)})`,
  })

  res.status(201).json({ id: ins.insertId })
})

announcementsRouter.patch('/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const id = Number(req.params.id)
  const parsed = AnnouncementSchema.partial().safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid announcement update.' })
    return
  }
  const d = parsed.data
  await execSql(
    `UPDATE announcements
     SET title = COALESCE(?, title),
         summary = COALESCE(?, summary),
         body = COALESCE(?, body),
         category = COALESCE(?, category),
         barangay = COALESCE(?, barangay),
         image_url = COALESCE(?, image_url),
         cta_label = COALESCE(?, cta_label),
         cta_route = COALESCE(?, cta_route),
         is_pinned = COALESCE(?, is_pinned),
         row_version = row_version + 1
     WHERE id = ?`,
    [
      d.title ?? null,
      d.summary ?? null,
      d.body ?? null,
      d.category ?? null,
      d.barangay ?? null,
      d.imageUrl ?? null,
      d.ctaLabel ?? null,
      d.ctaRoute ?? null,
      d.isPinned === undefined ? null : d.isPinned ? 1 : 0,
      id,
    ]
  )
  await cacheService.invalidatePrefix('public:announcements')
  res.json({ ok: true })
})

announcementsRouter.delete('/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  await execSql('DELETE FROM announcements WHERE id = ?', [Number(req.params.id)])
  await cacheService.invalidatePrefix('public:announcements')
  res.json({ ok: true })
})

// Knowledge Base for Smile Health Assistant
announcementsRouter.get('/knowledge', optionalAuth, async (_req, res) => {
  const items = await queryRows<RowDataPacket[]>('SELECT * FROM knowledge_base ORDER BY id ASC')
  res.json({ items })
})

announcementsRouter.post('/knowledge', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const schema = z.object({
    category: z.string().min(2).max(80),
    question: z.string().min(3).max(255),
    answer: z.string().min(3).max(3000),
    keywords: z.string().max(255).optional(),
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid knowledge entry.' })
    return
  }
  const d = parsed.data
  const ins = await execSql('INSERT INTO knowledge_base (category, question, answer, keywords) VALUES (?, ?, ?, ?)', [
    d.category,
    d.question,
    d.answer,
    d.keywords || null,
  ])
  res.status(201).json({ id: ins.insertId })
})

announcementsRouter.delete('/knowledge/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  await execSql('DELETE FROM knowledge_base WHERE id = ?', [Number(req.params.id)])
  res.json({ ok: true })
})
