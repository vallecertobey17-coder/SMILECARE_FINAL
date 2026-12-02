import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import webpush from 'web-push'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.resolve(__dirname, '../../.env') })
dotenv.config({ path: path.resolve(__dirname, '../.env') })

// Auto-generate ephemeral VAPID keys in dev/test if not explicitly provided in .env
const fallbackVapid = (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY)
  ? webpush.generateVAPIDKeys()
  : null

export const CONFIG = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:4173,http://localhost:4000,http://127.0.0.1:5173,http://127.0.0.1:4173,http://127.0.0.1:4000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  appVersion: process.env.APP_VERSION || '2.0.0',
  apiVersion: process.env.API_VERSION || 'v1',
  dbSchemaVersion: process.env.DB_SCHEMA_VERSION || '002',
  swCacheVersion: process.env.SW_CACHE_VERSION || 'smilecare-pwa-v2',

  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'smilecare',
    password: process.env.DB_PASSWORD || 'SmileCare_DB_2026!',
    database: process.env.DB_NAME || 'smilecare_db',
    connectionLimit: Number(process.env.DB_POOL_LIMIT || 20),
    queueLimit: Number(process.env.DB_QUEUE_LIMIT || 100),
  },

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'smilecare-taytay-mho-access-secret-2026',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'smilecare-taytay-mho-refresh-secret-2026',
    accessTtlSec: 15 * 60, // 15 minutes
    refreshTtlDays: 7,     // 7 days
    cookieSecure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  },

  qrSigningSecret: process.env.QR_SIGNING_SECRET || 'smilecare-taytay-qr-hmac-secret-2026',
  dispenseCooldownDays: Number(process.env.DISPENSE_COOLDOWN_DAYS || 25),
  redisUrl: process.env.REDIS_URL || '',

  vapid: {
    subject: process.env.VAPID_SUBJECT || 'mailto:mho-it@taytayrizal.gov.ph',
    publicKey: process.env.VAPID_PUBLIC_KEY || fallbackVapid!.publicKey,
    privateKey: process.env.VAPID_PRIVATE_KEY || fallbackVapid!.privateKey,
  },

  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest',
  },

  sms: {
    provider: (process.env.SMS_PROVIDER || 'console') as 'console' | 'semaphore' | 'webhook',
    apiKey: process.env.SMS_API_KEY || '',
    senderName: process.env.SMS_SENDER_NAME || 'TAYTAYMHO',
    webhookUrl: process.env.SMS_WEBHOOK_URL || '',
  },
}
