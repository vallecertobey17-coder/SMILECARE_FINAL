import { createApp } from './app.js'
import { CONFIG } from './config.js'
import webpush from 'web-push'
import type { RowDataPacket } from 'mysql2/promise'
import { closePool, pool, runMigrations } from './db.js'
import { seedDatabase } from './scripts/seed.js'
import { flushTelemetryBuckets, startTelemetryScheduler, stopTelemetryScheduler } from './middleware/telemetry.js'
import { cacheService } from './services/cacheService.js'

/**
 * Web Push keys must stay the same across restarts or every phone's subscription breaks.
 * Without VAPID_* env vars, create a pair once and keep it in the database.
 */
async function ensurePersistentVapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return
  await pool.query(`CREATE TABLE IF NOT EXISTS app_settings (
    setting_key VARCHAR(64) PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`)
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN ('vapid_public_key','vapid_private_key')"
  )
  let pub = rows.find((r) => r.setting_key === 'vapid_public_key')?.setting_value as string | undefined
  let priv = rows.find((r) => r.setting_key === 'vapid_private_key')?.setting_value as string | undefined
  if (!pub || !priv) {
    const keys = webpush.generateVAPIDKeys()
    pub = keys.publicKey
    priv = keys.privateKey
    await pool.query(
      "INSERT INTO app_settings (setting_key, setting_value) VALUES ('vapid_public_key', ?), ('vapid_private_key', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)",
      [pub, priv]
    )
    console.log('[SMILECare API] Created and stored Web Push (VAPID) keys.')
  }
  CONFIG.vapid.publicKey = pub
  CONFIG.vapid.privateKey = priv
  webpush.setVapidDetails(CONFIG.vapid.subject, pub, priv)
}

async function start() {
  await runMigrations()
  // First boot on an empty database: load the Taytay demo data (skips itself when users exist)
  if (process.env.AUTO_SEED !== 'false') await seedDatabase()
  await ensurePersistentVapidKeys()
  startTelemetryScheduler()

  const app = createApp()
  const server = app.listen(CONFIG.port, '0.0.0.0', () => {
    console.log(`[SMILECare API] Listening on http://0.0.0.0:${CONFIG.port} (${CONFIG.nodeEnv})`)
  })

  const shutdown = async (signal: string) => {
    console.log(`[SMILECare API] Received ${signal}. Draining connections gracefully...`)
    stopTelemetryScheduler()
    server.close(async () => {
      await flushTelemetryBuckets().catch(() => undefined)
      await cacheService.close().catch(() => undefined)
      await closePool().catch(() => undefined)
      console.log('[SMILECare API] Clean shutdown complete.')
      process.exit(0)
    })
    setTimeout(() => process.exit(1), 8000).unref()
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

start().catch((err) => {
  console.error('[SMILECare API] Fatal startup error:', err)
  process.exit(1)
})
