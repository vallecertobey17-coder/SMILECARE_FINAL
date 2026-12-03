import { cacheEntitySnapshot, readCachedEntitySnapshot } from './offlineDb'

export class ApiError extends Error {
  statusCode: number
  code: string
  details?: Record<string, unknown>

  constructor(message: string, statusCode = 500, code = 'API_ERROR', details?: Record<string, unknown>) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api/v1'
let accessTokenMemory: string | null = null
let refreshInFlight: Promise<boolean> | null = null

/** Server codes meaning "this device must forget the account": admin lock or sign-out-everywhere. */
export const REMOTE_TERMINATION_CODES = new Set(['ACCOUNT_LOCKED', 'SESSION_REVOKED'])
let onRemoteTermination: ((code: string, message: string) => void) | null = null
export function setRemoteTerminationHandler(fn: (code: string, message: string) => void) {
  onRemoteTermination = fn
}

export function setMemoryAccessToken(token: string | null) {
  accessTokenMemory = token
}

async function tryRefreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => {
    try {
      const resp = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      })
      if (!resp.ok) {
        try {
          const e = (await resp.json()) as { error?: string; message?: string }
          if (e.error && REMOTE_TERMINATION_CODES.has(e.error)) onRemoteTermination?.(e.error, e.message || '')
        } catch {
          // ignore non-JSON
        }
        return false
      }
      const json = (await resp.json()) as { accessToken?: string }
      if (json.accessToken) accessTokenMemory = json.accessToken
      return true
    } catch {
      return false
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  cacheKey?: string
  cacheCollection?: string
  cacheSensitive?: boolean
  skipAuthRefresh?: boolean
}

/* Saves that are on their way to the server. When the connection is slow, people click Save/Publish again;
 * an identical save that is still in flight is joined instead of being sent a second time. */
const inFlightWrites = new Map<string, Promise<unknown>>()

export function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method || 'GET'
  if (method === 'GET') return sendRequest<T>(path, options)
  const key = `${method} ${path} ${options.body === undefined ? '' : JSON.stringify(options.body)}`
  const pending = inFlightWrites.get(key)
  if (pending) return pending as Promise<T>
  const p = sendRequest<T>(path, options).finally(() => inFlightWrites.delete(key))
  inFlightWrites.set(key, p)
  return p
}

async function sendRequest<T>(path: string, options: RequestOptions): Promise<T> {
  const method = options.method || 'GET'
  const url = path.startsWith('http') ? path : `${API_BASE}${path.startsWith('/') ? path : '/' + path}`

  if (method === 'GET' && !navigator.onLine && options.cacheKey) {
    const cached = await readCachedEntitySnapshot<T>(options.cacheKey)
    if (cached !== null) return cached
  }

  const doFetch = async () => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (accessTokenMemory) {
      headers.Authorization = `Bearer ${accessTokenMemory}`
    }
    return fetch(url, {
      method,
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    })
  }

  try {
    let resp = await doFetch()

    if (resp.status === 401 && !options.skipAuthRefresh && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
      const refreshed = await tryRefreshSession()
      if (refreshed) {
        resp = await doFetch()
      }
    }

    if (!resp.ok) {
      let errJson: { error?: string; message?: string; details?: Record<string, unknown> } = {}
      try {
        errJson = await resp.json()
      } catch {
        // Non-JSON error body
      }
      if (errJson.error && REMOTE_TERMINATION_CODES.has(errJson.error) && !path.startsWith('/auth/login')) {
        onRemoteTermination?.(errJson.error, errJson.message || '')
      }
      throw new ApiError(
        errJson.message || `Request failed (${resp.status})`,
        resp.status,
        errJson.error || 'HTTP_ERROR',
        errJson.details
      )
    }

    const data = (await resp.json()) as T
    if (method === 'GET' && options.cacheKey) {
      await cacheEntitySnapshot(
        options.cacheKey,
        options.cacheCollection || 'general',
        data,
        options.cacheSensitive ?? true
      )
    }
    return data
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (method === 'GET' && options.cacheKey) {
      const cached = await readCachedEntitySnapshot<T>(options.cacheKey)
      if (cached !== null) return cached
    }
    throw new ApiError(
      navigator.onLine ? 'Unable to connect to SMILECare API server.' : 'You are currently offline.',
      0,
      'NETWORK_OFFLINE'
    )
  }
}
