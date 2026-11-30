import { test } from 'node:test'
import assert from 'node:assert/strict'
import { testDb } from './support/db.ts'
import * as schema from '../src/db/schema/index.ts'
import { confirmLinkUrl, confirmPage, parseConfirmNext } from '../src/lib/confirm-page.ts'
import { portalLinkAllowed } from '../src/lib/portal-throttle.ts'

test('confirm links only ever target Better Auth endpoints', () => {
  const url = confirmLinkUrl('https://crm.example.com', 'https://crm.example.com/api/auth/magic-link/verify?token=abc&callbackURL=%2Fapp')
  assert.equal(url, 'https://crm.example.com/api/confirm?next=%2Fapi%2Fauth%2Fmagic-link%2Fverify%3Ftoken%3Dabc%26callbackURL%3D%252Fapp')
  const next = new URL(url).searchParams.get('next')
  assert.deepEqual(parseConfirmNext(next), { path: '/api/auth/magic-link/verify', params: { token: 'abc', callbackURL: '/app' } })
  for (const bad of [null, '', 'https://evil.example/api/auth/x', '//evil.example/api/auth/x', '/app/settings', '/api/auth/..//evil', '/api/auth\\..\\x']) {
    assert.equal(parseConfirmNext(bad), null, String(bad))
  }
})

test('the confirm page needs a click: the token sits in a form, escaped', async () => {
  const res = confirmPage({ title: 'T', body: 'B', button: 'Go', action: '/api/portal/auth', method: 'post', fields: { token: '"><script>x</script>' } })
  const html = await res.text()
  assert.match(html, /<form method="post" action="\/api\/portal\/auth">/)
  assert.ok(!html.includes('<script>x'), 'field values are escaped')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
})

test('portal links: one a minute and five an hour per contact', async () => {
  const { db } = testDb()
  const t0 = new Date('2026-11-30T12:00:00Z')
  await db.insert(schema.user).values({ id: 'u', name: 'u', email: 'u@x.io', emailVerified: true, createdAt: t0, updatedAt: t0 })
  await db.insert(schema.organization).values({ id: 'ws', name: 'WS', slug: 'ws', createdAt: t0 })
  await db.insert(schema.contacts).values({ id: 'c', workspaceId: 'ws', firstName: 'C', createdAt: t0, updatedAt: t0 } as never)
  await db.insert(schema.portalAccess).values({ id: 'a', workspaceId: 'ws', contactId: 'c', email: 'c@x.io', enabled: true, createdAt: t0 })
  const at = (min: number) => new Date(t0.getTime() + min * 60_000)
  const send = (min: number) => db.insert(schema.portalLinks).values({ tokenHash: `h${min}`, accessId: 'a', expiresAt: at(min + 15), createdAt: at(min) })

  assert.ok(await portalLinkAllowed(db, 'a', at(0)))
  await send(0)
  assert.ok(!(await portalLinkAllowed(db, 'a', at(0.5))), 'too soon')
  for (const m of [2, 4, 6, 8]) await send(m)
  assert.ok(!(await portalLinkAllowed(db, 'a', at(10))), 'five in the last hour')
  assert.ok(await portalLinkAllowed(db, 'a', at(61)), 'the oldest one aged out')
})
