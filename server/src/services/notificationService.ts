import webpush from 'web-push'
import type { RowDataPacket } from 'mysql2/promise'
import { CONFIG } from '../config.js'
import { execSql, queryRows } from '../db.js'
import { smsService } from './smsService.js'

webpush.setVapidDetails(CONFIG.vapid.subject, CONFIG.vapid.publicKey, CONFIG.vapid.privateKey)

export type UserRole = 'RESIDENT' | 'ADMIN' | 'DOCTOR' | 'PHARMACIST' | 'ROLLING_BOTIKA_STAFF'

export interface CreateNotificationInput {
  userId?: number | null
  roleTargets?: UserRole[]
  category:
    | 'STOCK_MOVEMENT'
    | 'LOW_STOCK'
    | 'NEAR_EXPIRY'
    | 'EPILA_QUEUE'
    | 'APPOINTMENT'
    | 'ANNOUNCEMENT'
    | 'SYNC_CONFLICT'
    | 'SYSTEM'
  title: string
  body: string
  actionUrl?: string
  metadata?: Record<string, unknown>
  smsPhone?: string | null
}

interface PushSubRow extends RowDataPacket {
  id: number
  user_id: number
  endpoint: string
  p256dh: string
  auth: string
}

export class NotificationService {
  get publicKey(): string {
    return CONFIG.vapid.publicKey
  }

  async subscribe(userId: number, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent?: string) {
    await execSql(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, last_used_at)
       VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth), user_agent = VALUES(user_agent), last_used_at = UTC_TIMESTAMP()`,
      [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, userAgent || null]
    )
  }

  async unsubscribe(userId: number, endpoint: string) {
    await execSql('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', [userId, endpoint])
  }

  async dispatch(input: CreateNotificationInput): Promise<number[]> {
    const insertedIds: number[] = []
    const metaStr = input.metadata ? JSON.stringify(input.metadata) : null

    if (input.userId) {
      const res = await execSql(
        `INSERT INTO notifications (user_id, role_target, category, title, body, action_url, metadata_json)
         VALUES (?, NULL, ?, ?, ?, ?, ?)`,
        [input.userId, input.category, input.title, input.body, input.actionUrl || null, metaStr]
      )
      insertedIds.push(res.insertId)
      await this.sendWebPushToUsers([input.userId], {
        title: input.title,
        body: input.body,
        category: input.category,
        actionUrl: input.actionUrl || '/#my-home',
      })
    }

    if (input.roleTargets && input.roleTargets.length > 0) {
      for (const role of input.roleTargets) {
        const res = await execSql(
          `INSERT INTO notifications (user_id, role_target, category, title, body, action_url, metadata_json)
           VALUES (NULL, ?, ?, ?, ?, ?, ?)`,
          [role, input.category, input.title, input.body, input.actionUrl || null, metaStr]
        )
        insertedIds.push(res.insertId)
      }
      const placeholders = input.roleTargets.map(() => '?').join(',')
      const users = await queryRows<(RowDataPacket & { id: number })[]>(
        `SELECT id FROM users WHERE role IN (${placeholders}) AND is_active = 1`,
        input.roleTargets
      )
      if (users.length > 0) {
        await this.sendWebPushToUsers(
          users.map((u) => u.id),
          {
            title: input.title,
            body: input.body,
            category: input.category,
            actionUrl: input.actionUrl || '/#dashboard',
          }
        )
      }
    }

    if (input.smsPhone && (input.category === 'EPILA_QUEUE' || input.category === 'APPOINTMENT')) {
      await smsService.sendSms({
        to: input.smsPhone,
        body: `[SMILECare Taytay MHO] ${input.title}: ${input.body}`,
        category: input.category === 'EPILA_QUEUE' ? 'EPILA_ALERT' : 'APPOINTMENT',
      })
    }

    return insertedIds
  }

  private async sendWebPushToUsers(
    userIds: number[],
    payload: { title: string; body: string; category: string; actionUrl: string }
  ) {
    if (userIds.length === 0) return
    const placeholders = userIds.map(() => '?').join(',')
    const subs = await queryRows<PushSubRow[]>(
      `SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id IN (${placeholders})`,
      userIds
    )
    if (subs.length === 0) return

    const bodyJson = JSON.stringify({
      title: payload.title,
      body: payload.body,
      category: payload.category,
      url: payload.actionUrl,
      icon: '/icons/pwa-192x192.png',
      badge: '/icons/pwa-192x192.png',
      timestamp: Date.now(),
    })

    await Promise.allSettled(
      subs.map(async (s) => {
        // Allow local test subscriptions (https://push.test.local/...) to succeed cleanly without hitting external FCM
        if (s.endpoint.startsWith('https://push.test.local/')) {
          await execSql('UPDATE push_subscriptions SET last_used_at = UTC_TIMESTAMP() WHERE id = ?', [s.id])
          return
        }
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            bodyJson,
            { TTL: 3600 }
          )
          await execSql('UPDATE push_subscriptions SET last_used_at = UTC_TIMESTAMP() WHERE id = ?', [s.id])
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode
          if (statusCode === 404 || statusCode === 410) {
            await execSql('DELETE FROM push_subscriptions WHERE id = ?', [s.id])
          }
        }
      })
    )
  }
}

export const notificationService = new NotificationService()
