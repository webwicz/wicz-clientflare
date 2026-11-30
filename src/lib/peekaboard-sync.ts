import { eq, inArray } from 'drizzle-orm'
import * as schema from '#/db/schema'
import type { AccessDb } from '#/lib/access'
import { newId } from '#/lib/ids'
import { PeekaboardError } from '#/lib/peekaboard'
import type { PeekaboardClient, PeekaboardStatus } from '#/lib/peekaboard'

/**
 * CRM ⇄ Peekaboard sync rules, with the db and client passed in so they are tested against
 * real migrations and a fake Peekaboard. Server functions in src/features/peekaboard wire them up.
 */

export type AccessInput = { email: string; status: PeekaboardStatus; plan: string; periodEnd: Date | null }
type Row = typeof schema.appAccess.$inferSelect

/** Save a contact's access and push it to Peekaboard. The row is kept even when the push fails. */
export async function saveAndPush(db: AccessDb, client: PeekaboardClient | null, workspaceId: string, contactId: string, input: AccessInput, now = new Date()): Promise<Row> {
  const email = input.email.trim().toLowerCase()
  const existing = await db.query.appAccess.findFirst({ where: eq(schema.appAccess.contactId, contactId) })
  // The email is the key in Peekaboard: changing it removes the old address there.
  const previousEmail = existing && existing.email !== email ? existing.email : null
  const values = { email, status: input.status, plan: input.plan, periodEnd: input.periodEnd, updatedAt: now }
  if (existing) await db.update(schema.appAccess).set(values).where(eq(schema.appAccess.id, existing.id))
  else await db.insert(schema.appAccess).values({ id: newId(), workspaceId, contactId, loginCount: 0, createdAt: now, ...values })
  return push(db, client, contactId, previousEmail, now)
}

/** Push the stored row for a contact. Records the result on the row: syncedAt or syncError. */
export async function push(db: AccessDb, client: PeekaboardClient | null, contactId: string, previousEmail: string | null = null, now = new Date()): Promise<Row> {
  const row = (await db.query.appAccess.findFirst({ where: eq(schema.appAccess.contactId, contactId) }))!
  let patch: Partial<Row>
  if (!client) patch = { syncError: 'Peekaboard is not connected (INTEGRATION_TOKEN or the PEEKABOARD binding is missing).' }
  else {
    try {
      if (previousEmail) await client.removeAccount(previousEmail).catch(() => undefined)
      const res = await client.putAccount(row.email, {
        plan: row.plan,
        status: row.status,
        currentPeriodEnd: row.periodEnd ? row.periodEnd.toISOString() : null,
        crmRef: row.contactId,
      })
      patch = {
        syncedAt: now,
        syncError: null,
        ...(res.lastLoginAt ? { lastLoginAt: new Date(res.lastLoginAt), loginCount: res.loginCount } : {}),
      }
    } catch (err) {
      patch = { syncError: err instanceof Error ? err.message : String(err) }
    }
  }
  await db.update(schema.appAccess).set(patch).where(eq(schema.appAccess.id, row.id))
  return { ...row, ...patch }
}

/** Remove a contact's access here and in Peekaboard (which also signs them out). */
export async function removeAccess(db: AccessDb, client: PeekaboardClient | null, contactId: string): Promise<void> {
  const row = await db.query.appAccess.findFirst({ where: eq(schema.appAccess.contactId, contactId) })
  if (!row) return
  if (client) await client.removeAccount(row.email).catch((err: unknown) => {
    if (!(err instanceof PeekaboardError && err.status === 404)) throw err
  })
  await db.delete(schema.appAccess).where(eq(schema.appAccess.id, row.id))
}

const CURSOR = 'peekaboard-logins'

/**
 * Pull last-login stamps from Peekaboard into app_access, paging from the stored cursor.
 * Logins for emails this CRM doesn't track are skipped but still move the cursor.
 */
export async function pullLogins(db: AccessDb, client: PeekaboardClient, now = new Date(), pageSize = 500, maxPages = 20): Promise<{ updated: number; seen: number }> {
  const cursorRow = await db.query.syncCursors.findFirst({ where: eq(schema.syncCursors.name, CURSOR) })
  let since = cursorRow?.value ?? new Date(0).toISOString()
  let updated = 0
  let seen = 0
  for (let page = 0; page < maxPages; page++) {
    const logins = await client.logins(since, pageSize)
    if (!logins.length) break
    seen += logins.length
    const rows = await db.query.appAccess.findMany({ where: inArray(schema.appAccess.email, logins.map((l) => l.email)), columns: { id: true, email: true } })
    const byEmail = new Map(logins.map((l) => [l.email, l]))
    for (const r of rows) {
      const l = byEmail.get(r.email)!
      await db.update(schema.appAccess).set({ lastLoginAt: new Date(l.lastLoginAt), loginCount: l.loginCount }).where(eq(schema.appAccess.id, r.id))
      updated++
    }
    since = logins[logins.length - 1]!.lastLoginAt
    if (logins.length < pageSize) break
  }
  await db
    .insert(schema.syncCursors)
    .values({ name: CURSOR, value: since, updatedAt: now })
    .onConflictDoUpdate({ target: schema.syncCursors.name, set: { value: since, updatedAt: now } })
  return { updated, seen }
}
