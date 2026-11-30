// A real Drizzle database over in-memory SQLite, with every migration in ./drizzle applied.
// Same schema and SQL dialect as D1, so access rules are tested against real queries.
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/sqlite-proxy'
import * as schema from '../../src/db/schema/index.ts'

export function testDb() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  const dir = new URL('../../drizzle/', import.meta.url)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(new URL(f, dir), 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) sqlite.exec(stmt)
  }
  const run = (sql: string, params: unknown[], method: string) => {
    const st = sqlite.prepare(sql)
    st.setReturnArrays(true)
    const args = params as never[]
    if (method === 'run') { st.run(...args); return { rows: [] } }
    if (method === 'get') { const r = st.get(...args); return { rows: (r ?? undefined) as never } }
    return { rows: st.all(...args) as never }
  }
  const db = drizzle(
    async (sql, params, method) => run(sql, params, method),
    async (queries) => queries.map((q) => run(q.sql, q.params, q.method)),
    { schema },
  )
  return { db, sqlite }
}
