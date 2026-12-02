import { runMigrations, closePool } from '../db.js'

async function main() {
  const applied = await runMigrations()
  if (applied.length === 0) {
    console.log('[migrate] Database schema is already up to date.')
  } else {
    console.log('[migrate] Applied migrations:', applied.join(', '))
  }
  await closePool()
}

main().catch((err) => {
  console.error('[migrate] Failed:', err)
  process.exit(1)
})
