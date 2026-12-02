import mysql, { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG } from './config.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const pool: Pool = mysql.createPool({
  host: CONFIG.db.host,
  port: CONFIG.db.port,
  user: CONFIG.db.user,
  password: CONFIG.db.password,
  database: CONFIG.db.database,
  connectionLimit: CONFIG.db.connectionLimit,
  queueLimit: CONFIG.db.queueLimit,
  waitForConnections: true,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  dateStrings: true,
  timezone: '+00:00',
  multipleStatements: true,
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function queryRows<T extends RowDataPacket[]>(sql: string, params: any[] = []): Promise<T> {
  const [rows] = await pool.query<T>(sql, params)
  return rows
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function execSql(sql: string, params: any[] = []): Promise<ResultSetHeader> {
  const [res] = await pool.execute<ResultSetHeader>(sql, params)
  return res
}

export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const result = await fn(conn)
    await conn.commit()
    return result
  } catch (err) {
    await conn.rollback()
    throw err
  } finally {
    conn.release()
  }
}

export function getPoolStats() {
  const p = (pool as unknown as { pool?: { _allConnections?: unknown[]; _freeConnections?: unknown[]; _connectionQueue?: unknown[] } }).pool
  const total = p?._allConnections?.length ?? 0
  const free = p?._freeConnections?.length ?? 0
  const queued = p?._connectionQueue?.length ?? 0
  return {
    totalConnections: total,
    activeConnections: Math.max(0, total - free),
    idleConnections: free,
    queuedRequests: queued,
    connectionLimit: CONFIG.db.connectionLimit,
  }
}

export async function runMigrations(): Promise<string[]> {
  const candidate1 = path.resolve(__dirname, '../migrations')
  const candidate2 = path.resolve(__dirname, '../../migrations')
  const migrationsDir = await fs.access(candidate1).then(() => candidate1).catch(() => candidate2)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(64) PRIMARY KEY,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `)

  const [existing] = await pool.query<RowDataPacket[]>('SELECT version FROM schema_migrations')
  const appliedSet = new Set(existing.map((r) => String(r.version)))

  const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort()
  const newlyApplied: string[] = []

  for (const file of files) {
    if (appliedSet.has(file)) continue
    const fullPath = path.join(migrationsDir, file)
    const sql = await fs.readFile(fullPath, 'utf8')
    await pool.query(sql)
    await pool.execute('INSERT INTO schema_migrations (version) VALUES (?)', [file])
    newlyApplied.push(file)
  }

  return newlyApplied
}

export async function closePool(): Promise<void> {
  await pool.end()
}
