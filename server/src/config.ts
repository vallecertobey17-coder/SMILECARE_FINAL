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

/**
 * Cloud MySQL providers (TiDB Cloud, Railway, PlanetScale-compatible, ...) hand out one
 * connection URL, e.g. mysql://user:pass@host:port/dbname?ssl-mode=REQUIRED.
 * DATABASE_URL wins over the individual DB_* variables when present.
 */
const dbUrl = (() => {
  const raw = process.env.DATABASE_URL || process.env.MYSQL_URL || ''
  if (!raw) return null
  try {
    return new URL(raw)
  } catch {
    console.warn('[config] DATABASE_URL is not a valid URL; falling back to DB_* variables')
    return null
  }
})()
const urlSslMode = dbUrl?.searchParams.get('ssl-mode') || dbUrl?.searchParams.get('sslmode') || ''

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
    host: dbUrl?.hostname || process.env.DB_HOST || '127.0.0.1',
    port: Number(dbUrl?.port || process.env.DB_PORT || 3306),
    user: dbUrl ? decodeURIComponent(dbUrl.username) : process.env.DB_USER || 'smilecare',
    password: dbUrl ? decodeURIComponent(dbUrl.password) : process.env.DB_PASSWORD || 'SmileCare_DB_2026!',
    database: (dbUrl?.pathname.replace(/^\//, '') || '') || process.env.DB_NAME || 'smilecare_db',
    /** TLS to the database: on when DB_SSL=true or the URL asks for it (ssl-mode=REQUIRED). */
    ssl:
      process.env.DB_SSL === 'true' ||
      /^(required|verify_ca|verify_identity|require|true)$/i.test(urlSslMode) ||
      dbUrl?.searchParams.has('ssl') === true ||
      /\.tidbcloud\.com$/i.test(dbUrl?.hostname || process.env.DB_HOST || ''),
    /** Set DB_SSL_REJECT_UNAUTHORIZED=false only for providers with a private CA you cannot supply. */
    sslVerify: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
    /** PEM CA certificate of the database provider (only for private CAs). Verifies the server when set. */
    sslCa: (process.env.DB_SSL_CA || '').replace(/\\n/g, '\n'),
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

  // How many people at once the server handled in its last load test (loadtests/smilecare-load.js)
  capacity: {
    testedUsers: Number(process.env.CAPACITY_TESTED_USERS || 0),
    testedOn: process.env.CAPACITY_TESTED_ON || '',
  },
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
  },

  sms: {
    provider: (process.env.SMS_PROVIDER || 'console') as 'console' | 'semaphore' | 'webhook',
    apiKey: process.env.SMS_API_KEY || '',
    senderName: process.env.SMS_SENDER_NAME || 'TAYTAYMHO',
    webhookUrl: process.env.SMS_WEBHOOK_URL || '',
  },
}
