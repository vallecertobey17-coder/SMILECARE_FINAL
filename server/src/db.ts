import mysql, { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG } from './config.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

if (CONFIG.db.ssl && !CONFIG.db.sslVerify) {
  console.warn('[db] TLS certificate verification is OFF (DB_SSL_REJECT_UNAUTHORIZED=false): encrypted but not verified.')
}

const sslOptions = CONFIG.db.ssl
  ? {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: CONFIG.db.sslVerify,
      ...(CONFIG.db.sslCa ? { ca: CONFIG.db.sslCa } : {}),
    }
  : undefined

/** Creates the configured database if it is missing (cloud providers often start with only `test`). */
export async function ensureDatabase(): Promise<void> {
  const name = CONFIG.db.database
  if (!/^[A-Za-z0-9_]+$/.test(name)) return
  const conn = await mysql.createConnection({
    host: CONFIG.db.host,
    port: CONFIG.db.port,
    user: CONFIG.db.user,
    password: CONFIG.db.password,
    ssl: sslOptions,
  })
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  } catch (err) {
    // No CREATE DATABASE privilege: fine as long as the database already exists
    console.warn('[db] Could not create database', name, '-', (err as Error).message)
  } finally {
    await conn.end()
  }
}

export const pool: Pool = mysql.createPool({
  // TLS: verified against DB_SSL_CA when given, otherwise against the public CAs (TiDB Cloud, PlanetScale, ...)
  ssl: sslOptions,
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

let databaseEnsured = false

export async function runMigrations(): Promise<string[]> {
  if (!databaseEnsured) {
    await ensureDatabase()
    databaseEnsured = true
  }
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
    try {
      await pool.query(sql)
    } catch (err) {
      // Hosted MySQL plans often refuse CREATE TRIGGER for non-SUPER users (binary logging on).
      // The ledger stays append-only in application code, so don't block startup on it.
      const code = (err as { code?: string }).code
      const triggerOnly = /^(DROP|CREATE) TRIGGER/i.test(sql.replace(/^--.*$/gm, '').trim())
      // Hosted MySQL plans often refuse CREATE TRIGGER (no SUPER privilege), and TiDB has no triggers at all.
      // The ledger stays append-only in application code, so don't block startup on this optional hardening.
      if (triggerOnly) {
        console.warn(`[migrate] ${file}: database does not allow triggers (${code ?? 'unsupported'}); ledger immutability is enforced by the app only.`)
      } else {
        throw err
      }
    }
    await pool.execute('INSERT INTO schema_migrations (version) VALUES (?)', [file])
    newlyApplied.push(file)
  }

  return newlyApplied
}

export async function closePool(): Promise<void> {
  await pool.end()
}
