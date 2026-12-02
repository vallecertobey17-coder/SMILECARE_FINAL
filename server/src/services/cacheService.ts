import { Redis } from 'ioredis'
import { CONFIG } from '../config.js'

interface CacheEntry {
  value: string
  expiresAt: number
}

class CacheService {
  private redis: Redis | null = null
  private lru = new Map<string, CacheEntry>()
  private readonly maxItems = 500
  public hits = 0
  public misses = 0

  constructor() {
    if (CONFIG.redisUrl) {
      try {
        this.redis = new Redis(CONFIG.redisUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        })
        this.redis.on('error', () => {
          // Silently degrade to in-memory LRU if Redis becomes unreachable
        })
        this.redis.connect().catch(() => {
          this.redis = null
        })
      } catch {
        this.redis = null
      }
    }
  }

  get backend(): 'redis' | 'memory-lru' {
    return this.redis && this.redis.status === 'ready' ? 'redis' : 'memory-lru'
  }

  async get<T>(key: string): Promise<T | null> {
    if (this.redis && this.redis.status === 'ready') {
      try {
        const raw = await this.redis.get(key)
        if (raw !== null) {
          this.hits++
          return JSON.parse(raw) as T
        }
        this.misses++
        return null
      } catch {
        // Fall through to memory LRU
      }
    }

    const item = this.lru.get(key)
    if (!item) {
      this.misses++
      return null
    }
    if (Date.now() > item.expiresAt) {
      this.lru.delete(key)
      this.misses++
      return null
    }
    // Refresh LRU order
    this.lru.delete(key)
    this.lru.set(key, item)
    this.hits++
    return JSON.parse(item.value) as T
  }

  async set(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    const serialized = JSON.stringify(value)
    if (this.redis && this.redis.status === 'ready') {
      try {
        await this.redis.set(key, serialized, 'EX', ttlSeconds)
        return
      } catch {
        // Fall through to memory LRU
      }
    }

    if (this.lru.size >= this.maxItems) {
      const oldestKey = this.lru.keys().next().value
      if (oldestKey) this.lru.delete(oldestKey)
    }
    this.lru.set(key, {
      value: serialized,
      expiresAt: Date.now() + ttlSeconds * 1000,
    })
  }

  async invalidatePrefix(prefix: string): Promise<void> {
    for (const k of this.lru.keys()) {
      if (k.startsWith(prefix)) this.lru.delete(k)
    }
    if (this.redis && this.redis.status === 'ready') {
      try {
        const keys = await this.redis.keys(`${prefix}*`)
        if (keys.length > 0) await this.redis.del(...keys)
      } catch {
        // Ignore Redis cleanup failure
      }
    }
  }

  async close(): Promise<void> {
    if (this.redis) {
      await this.redis.quit().catch(() => undefined)
      this.redis = null
    }
  }
}

export const cacheService = new CacheService()
