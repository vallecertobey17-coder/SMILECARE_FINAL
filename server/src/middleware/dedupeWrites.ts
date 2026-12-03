import { createHash } from 'node:crypto'
import type { Request, Response, NextFunction } from 'express'

/**
 * Stops double submits. On a slow connection people click Save / Publish / Dispense again while the first
 * request is still running. An identical write (same signed-in user, method, URL and body) that arrives
 * while the first one is running, or up to REPLAY_MS after it succeeded, gets the first one's answer
 * instead of being carried out a second time.
 *
 * Not applied to sign-in/registration (/auth), offline sync (/sync, which has its own idempotency keys)
 * or Ask SMILE (/chatbot, where asking again is harmless). Kept in memory: the API runs as one instance.
 */
const REPLAY_MS = 5_000
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const SKIP = /^\/api\/v1\/(auth|sync|chatbot)\b/

type Result = { status: number; body: unknown }
type Entry = { result?: Result; finishedAt?: number; waiters: ((r: Result | null) => void)[] }
const entries = new Map<string, Entry>()

function prune(now: number) {
  for (const [k, e] of entries) if (e.finishedAt && e.finishedAt < now - REPLAY_MS) entries.delete(k)
}

export function dedupeWrites(req: Request, res: Response, next: NextFunction) {
  if (!WRITE_METHODS.has(req.method) || !req.user?.id || SKIP.test(req.originalUrl)) return next()

  const now = Date.now()
  prune(now)
  const key = createHash('sha256')
    .update(`${req.user.id}|${req.method}|${req.originalUrl}|${JSON.stringify(req.body ?? null)}`)
    .digest('hex')

  const replay = (r: Result | null) => {
    if (!r) return next() // the first attempt ended without an answer; let this one run normally
    res.setHeader('X-Duplicate-Request', 'replayed')
    res.status(r.status).json(r.body)
  }

  const existing = entries.get(key)
  if (existing) {
    if (existing.result) return replay(existing.result)
    existing.waiters.push(replay)
    return
  }

  const entry: Entry = { waiters: [] }
  entries.set(key, entry)

  const originalJson = res.json.bind(res)
  res.json = (body: unknown) => {
    entry.result = { status: res.statusCode, body }
    return originalJson(body)
  }

  let settled = false
  const settle = () => {
    if (settled) return
    settled = true
    const r = entry.result ?? null
    for (const w of entry.waiters.splice(0)) w(r)
    // Keep only successes for replay; after an error the person must be able to try again.
    if (r && r.status < 400) entry.finishedAt = Date.now()
    else entries.delete(key)
  }
  res.on('finish', settle)
  res.on('close', settle)
  next()
}
