import { createApp } from './app.js'
import { CONFIG } from './config.js'
import { closePool, runMigrations } from './db.js'
import { flushTelemetryBuckets, startTelemetryScheduler, stopTelemetryScheduler } from './middleware/telemetry.js'
import { cacheService } from './services/cacheService.js'

async function start() {
  await runMigrations()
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
