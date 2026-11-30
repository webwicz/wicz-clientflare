import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eq } from 'drizzle-orm'
import { testDb } from './support/db.ts'
import * as schema from '../src/db/schema/index.ts'
import { peekaboardClient } from '../src/lib/peekaboard.ts'
import type { PeekaboardLogin } from '../src/lib/peekaboard.ts'
import { pullLogins, removeAccess, saveAndPush } from '../src/lib/peekaboard-sync.ts'

const TOKEN = 't'.repeat(40)
const T0 = new Date('2026-11-30T12:00:00Z')

/** A stand-in for Peekaboard's /api/integration/*, same paths and shapes. */
function fakePeekaboard() {
  const accounts = new Map<string, { plan: string; status: string; currentPeriodEnd: string | null; crmRef: string | null }>()
  const logins: PeekaboardLogin[] = []
  const calls: string[] = []
  let down = false
  const send = async (req: Request) => {
    const url = new URL(req.url)
    calls.push(`${req.method} ${url.pathname}`)
    if (down) return new Response('{"error":"unavailable"}', { status: 503 })
    if (req.headers.get('authorization') !== `Bearer ${TOKEN}`) return Response.json({ error: 'unauthorized' }, { status: 401 })
    const m = /^\/api\/integration\/accounts\/(.+)$/.exec(url.pathname)
    if (m) {
      const email = decodeURIComponent(m[1]!)
      if (req.method === 'PUT') accounts.set(email, (await req.json()) as never)
      if (req.method === 'DELETE') {
        if (!accounts.delete(email)) return Response.json({ error: 'no account for that email' }, { status: 404 })
        return Response.json({ email, signedOut: 1 })
      }
      const l = logins.find((x) => x.email === email)
      return Response.json({ email, access: 'trial', lastLoginAt: l?.lastLoginAt ?? null, loginCount: l?.loginCount ?? 0 })
    }
    if (url.pathname === '/api/integration/logins') {
      const since = url.searchParams.get('since')!
      const limit = Number(url.searchParams.get('limit'))
      return Response.json(logins.filter((l) => l.lastLoginAt > since).sort((a, b) => a.lastLoginAt.localeCompare(b.lastLoginAt)).slice(0, limit))
    }
    return new Response('not found', { status: 404 })
  }
  return { accounts, logins, calls, send, setDown: (v: boolean) => (down = v) }
}

async function seed() {
  const { db } = testDb()
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@x.io', emailVerified: true, createdAt: T0, updatedAt: T0 })
  await db.insert(schema.organization).values({ id: 'ws', name: 'WS', slug: 'ws', createdAt: T0 })
  for (const id of ['c1', 'c2']) await db.insert(schema.contacts).values({ id, workspaceId: 'ws', firstName: id, createdAt: T0, updatedAt: T0 } as never)
  return db
}

test('saving access pushes it to Peekaboard by email, keyed to the contact', async () => {
  const db = await seed()
  const pb = fakePeekaboard()
  const client = peekaboardClient(pb.send, TOKEN)
  const row = await saveAndPush(db, client, 'ws', 'c1', { email: ' Teacher@School.org ', status: 'trialing', plan: 'teacher', periodEnd: new Date('2027-01-01T00:00:00Z') }, T0)
  assert.equal(row.email, 'teacher@school.org')
  assert.equal(row.syncedAt?.getTime(), T0.getTime())
  assert.equal(row.syncError, null)
  assert.deepEqual(pb.accounts.get('teacher@school.org'), { plan: 'teacher', status: 'trialing', currentPeriodEnd: '2027-01-01T00:00:00.000Z', crmRef: 'c1' })
})

test('changing the email removes the old address in Peekaboard', async () => {
  const db = await seed()
  const pb = fakePeekaboard()
  const client = peekaboardClient(pb.send, TOKEN)
  await saveAndPush(db, client, 'ws', 'c1', { email: 'old@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  await saveAndPush(db, client, 'ws', 'c1', { email: 'new@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  assert.deepEqual([...pb.accounts.keys()], ['new@school.org'])
  assert.equal((await db.query.appAccess.findMany()).length, 1)
})

test('a failed push keeps the row and records the error; the next save clears it', async () => {
  const db = await seed()
  const pb = fakePeekaboard()
  const client = peekaboardClient(pb.send, TOKEN)
  pb.setDown(true)
  const failed = await saveAndPush(db, client, 'ws', 'c1', { email: 'a@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  assert.match(failed.syncError ?? '', /Peekaboard 503/)
  assert.equal(failed.syncedAt, null)
  pb.setDown(false)
  const ok = await saveAndPush(db, client, 'ws', 'c1', { email: 'a@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  assert.equal(ok.syncError, null)

  const unconnected = await saveAndPush(db, null, 'ws', 'c2', { email: 'b@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  assert.match(unconnected.syncError ?? '', /not connected/)
  const wrongToken = await saveAndPush(db, peekaboardClient(pb.send, 'x'.repeat(40)), 'ws', 'c2', { email: 'b@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  assert.match(wrongToken.syncError ?? '', /Peekaboard 401/)
})

test('removing access deletes it in Peekaboard too, and tolerates an account already gone', async () => {
  const db = await seed()
  const pb = fakePeekaboard()
  const client = peekaboardClient(pb.send, TOKEN)
  await saveAndPush(db, client, 'ws', 'c1', { email: 'a@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  pb.accounts.clear()
  await removeAccess(db, client, 'c1')
  assert.equal((await db.query.appAccess.findMany()).length, 0)
})

test('login stamps are pulled from a cursor, paged, and skip emails the CRM does not track', async () => {
  const db = await seed()
  const pb = fakePeekaboard()
  const client = peekaboardClient(pb.send, TOKEN)
  await saveAndPush(db, client, 'ws', 'c1', { email: 'a@school.org', status: 'active', plan: 'teacher', periodEnd: null }, T0)
  pb.logins.push(
    { email: 'stranger@x.io', lastLoginAt: '2026-11-30T08:00:00.000Z', loginCount: 1 },
    { email: 'a@school.org', lastLoginAt: '2026-11-30T09:00:00.000Z', loginCount: 3 },
    { email: 'other@x.io', lastLoginAt: '2026-11-30T10:00:00.000Z', loginCount: 1 },
  )
  assert.deepEqual(await pullLogins(db, client, T0, 2), { updated: 1, seen: 3 })
  const row = await db.query.appAccess.findFirst({ where: eq(schema.appAccess.contactId, 'c1') })
  assert.equal(row?.lastLoginAt?.toISOString(), '2026-11-30T09:00:00.000Z')
  assert.equal(row?.loginCount, 3)
  assert.equal((await db.query.syncCursors.findFirst())?.value, '2026-11-30T10:00:00.000Z')

  pb.calls.length = 0
  assert.deepEqual(await pullLogins(db, client, T0, 2), { updated: 0, seen: 0 }, 'nothing new after the cursor')
  assert.deepEqual(pb.calls, ['GET /api/integration/logins'])
})
