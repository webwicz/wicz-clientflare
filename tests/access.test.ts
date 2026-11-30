import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eq } from 'drizzle-orm'
import { testDb } from './support/db.ts'
import * as schema from '../src/db/schema/index.ts'
import { hasRole, memberRoles, resolveToken, revokeWorkspaceAccess } from '../src/lib/access.ts'
import { sha256Hex } from '../src/lib/tokens.ts'

const T0 = new Date('2026-11-30T12:00:00Z')

async function seed() {
  const { db } = testDb()
  for (const [id, email] of [['u-owner', 'owner@example.com'], ['u-gone', 'gone@example.com']]) {
    await db.insert(schema.user).values({ id, name: id, email, emailVerified: true, createdAt: T0, updatedAt: T0 })
  }
  await db.insert(schema.organization).values({ id: 'ws', name: 'WS', slug: 'ws', createdAt: T0 })
  await db.insert(schema.member).values([
    { id: 'm-owner', organizationId: 'ws', userId: 'u-owner', role: 'owner', createdAt: T0 },
    { id: 'm-gone', organizationId: 'ws', userId: 'u-gone', role: 'admin', createdAt: T0 },
  ])
  await db.insert(schema.session).values({ id: 's-gone', token: 'tok', userId: 'u-gone', expiresAt: new Date(T0.getTime() + 86_400_000), createdAt: T0, updatedAt: T0, activeOrganizationId: 'ws' })
  const hash = await sha256Hex('cf_gone_token')
  await db.insert(schema.apiTokens).values({ id: 't-gone', userId: 'u-gone', workspaceId: 'ws', name: 'x', tokenHash: hash, tokenPrefix: 'cf_gone', createdAt: T0 })
  return { db, hash }
}

test('roles: members have them, non-members get null, ranks compare', async () => {
  const { db } = await seed()
  assert.deepEqual(await memberRoles(db, 'ws', 'u-owner'), ['owner'])
  assert.equal(await memberRoles(db, 'ws', 'nobody'), null)
  assert.equal(await memberRoles(db, 'other-ws', 'u-owner'), null)
  assert.ok(hasRole(['owner'], 'admin'))
  assert.ok(hasRole(['member', 'admin'], 'admin'))
  assert.ok(!hasRole(['member'], 'admin'))
  assert.ok(!hasRole([], 'member'))
})

test('a removed member loses token and workspace access, even with a live session', async () => {
  const { db, hash } = await seed()
  assert.ok(await resolveToken(db, hash, T0), 'token works while a member')

  // What Better Auth's removeMember does: drop the membership row, nothing else.
  await db.delete(schema.member).where(eq(schema.member.id, 'm-gone'))
  const session = await db.query.session.findFirst({ where: eq(schema.session.id, 's-gone') })
  assert.equal(session?.activeOrganizationId, 'ws', 'Better Auth leaves the session pointing at the workspace')
  assert.equal(await memberRoles(db, 'ws', 'u-gone'), null, 'so requireWorkspace must refuse it')

  assert.equal(await resolveToken(db, hash, T0), null)
  assert.equal(await db.query.apiTokens.findFirst({ where: eq(schema.apiTokens.id, 't-gone') }), undefined, 'and the orphaned token is deleted')
})

test('revokeWorkspaceAccess clears sessions and tokens for that workspace only', async () => {
  const { db } = await seed()
  await db.insert(schema.organization).values({ id: 'ws2', name: 'WS2', slug: 'ws2', createdAt: T0 })
  await db.insert(schema.apiTokens).values({ id: 't-other', userId: 'u-gone', workspaceId: 'ws2', name: 'y', tokenHash: 'h2', tokenPrefix: 'cf_o', createdAt: T0 })
  await revokeWorkspaceAccess(db, 'ws', 'u-gone')
  assert.equal((await db.query.session.findFirst({ where: eq(schema.session.id, 's-gone') }))?.activeOrganizationId, null)
  assert.equal(await db.query.apiTokens.findFirst({ where: eq(schema.apiTokens.id, 't-gone') }), undefined)
  assert.ok(await db.query.apiTokens.findFirst({ where: eq(schema.apiTokens.id, 't-other') }))
})

test('expired tokens are refused; unexpired ones work and record use', async () => {
  const { db, hash } = await seed()
  await db.update(schema.apiTokens).set({ expiresAt: new Date(T0.getTime() + 1000) }).where(eq(schema.apiTokens.id, 't-gone'))
  const ok = await resolveToken(db, hash, T0)
  assert.equal(ok?.user.id, 'u-gone')
  assert.equal((await db.query.apiTokens.findFirst({ where: eq(schema.apiTokens.id, 't-gone') }))?.lastUsedAt?.getTime(), T0.getTime())
  assert.equal(await resolveToken(db, hash, new Date(T0.getTime() + 1000)), null)
  assert.equal(await resolveToken(db, 'unknown', T0), null)
})
