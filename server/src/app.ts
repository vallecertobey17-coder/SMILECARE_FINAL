import express, { type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import compression from 'compression'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import rateLimit from 'express-rate-limit'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG } from './config.js'
import { optionalAuth } from './middleware/auth.js'
import { telemetryMiddleware } from './middleware/telemetry.js'
import { dedupeWrites } from './middleware/dedupeWrites.js'
import { healthRouter } from './routes/health.js'
import { authRouter } from './routes/auth.js'
import { residentsRouter } from './routes/residents.js'
import { inventoryRouter } from './routes/inventory.js'
import { dispensingRouter } from './routes/dispensing.js'
import { clinicalRouter } from './routes/clinical.js'
import { schedulesRouter } from './routes/schedules.js'
import { announcementsRouter } from './routes/announcements.js'
import { notificationsRouter } from './routes/notifications.js'
import { chatbotRouter } from './routes/chatbot.js'
import { syncRouter } from './routes/sync.js'
import { analyticsRouter } from './routes/analytics.js'
import { adminRouter } from './routes/admin.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export function createApp() {
  const app = express()

  app.set('trust proxy', 1)
  app.set('etag', 'strong')

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  )
  app.use(compression())
  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin
      let allowed = !origin
      if (origin) {
        let sameOrigin = false
        try {
          const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
          sameOrigin = new URL(origin).host === host
        } catch {
          sameOrigin = false
        }
        allowed =
          sameOrigin ||
          CONFIG.corsOrigins.includes(origin) ||
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
          origin.endsWith('.github.io')
      }
      // Disallowed cross-origin callers simply receive no CORS headers (browser blocks them) instead of a 500
      callback(null, { origin: allowed ? origin || true : false, credentials: true })
    })
  )
  app.use(cookieParser())
  app.use(express.json({ limit: '2mb' }))

  // Attach optional req.user early so telemetryMiddleware records exact authenticated role
  app.use(optionalAuth)
  app.use(telemetryMiddleware)
  // Ignore identical saves sent again while the first is still running (double clicks on a slow connection)
  app.use(dedupeWrites)

  const isTest = CONFIG.nodeEnv === 'test'
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isTest ? 2000 : 80,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'RATE_LIMITED', message: 'Too many authentication attempts. Please wait a few minutes.' },
  })
  const chatbotLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: isTest ? 1000 : 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'RATE_LIMITED', message: 'Too many Smile Health Assistant requests. Please wait a moment.' },
  })
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: isTest ? 10000 : 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'RATE_LIMITED', message: 'Too many API requests from this client.' },
  })

  app.use('/api/v1', apiLimiter)
  app.use('/api/v1', healthRouter)
  app.use('/api/v1/auth', authLimiter, authRouter)
  app.use('/api/v1/residents', residentsRouter)
  app.use('/api/v1/inventory', inventoryRouter)
  app.use('/api/v1/dispensing', dispensingRouter)
  app.use('/api/v1', clinicalRouter)
  app.use('/api/v1/schedules', schedulesRouter)
  app.use('/api/v1/announcements', announcementsRouter)
  app.use('/api/v1/notifications', notificationsRouter)
  app.use('/api/v1/chatbot', chatbotLimiter, chatbotRouter)
  app.use('/api/v1/sync', syncRouter)
  app.use('/api/v1/analytics', analyticsRouter)
  app.use('/api/v1/admin', adminRouter)

  // Serve built Vite PWA frontend if present
  const distDir = path.resolve(__dirname, '../../dist')
  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        etag: true,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
          } else {
            res.setHeader('Cache-Control', 'no-cache')
          }
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8')
          }
        },
      })
    )
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next()
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Requested API endpoint does not exist.' })
  })

  // Centralized error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[SMILECare API Error]:', err)
    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: CONFIG.nodeEnv === 'production' ? 'An unexpected server error occurred.' : err.message,
    })
  })

  return app
}
