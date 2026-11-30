import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseAdminEmails, signupDecision } from '../src/lib/signup-policy.ts'

const base = { email: 'x@example.com', path: '/sign-up/email', admins: ['boss@example.com'], adminExists: true, openSignup: false, invited: false }

test('ADMIN_EMAIL parsing', () => {
  assert.deepEqual(parseAdminEmails(' Boss@Example.com, , two@x.io '), ['boss@example.com', 'two@x.io'])
  assert.deepEqual(parseAdminEmails(undefined), [])
})

test('fails closed without ADMIN_EMAIL', () => {
  assert.equal(signupDecision({ ...base, admins: [], openSignup: true }).ok, false)
})

test('a fresh deployment only accepts the named admin, and only by magic link', () => {
  const fresh = { ...base, adminExists: false, openSignup: true }
  assert.equal(signupDecision({ ...fresh, email: 'stranger@example.com' }).ok, false, 'first signup no longer becomes admin')
  assert.equal(signupDecision({ ...fresh, email: 'BOSS@example.com' }).ok, false, 'no password signup that could squat the admin address')
  assert.equal(signupDecision({ ...fresh, email: 'boss@example.com', path: '/sign-in/magic-link' }).ok, true)
})

test('after setup: invite-only by default, open signup when switched on', () => {
  assert.equal(signupDecision(base).ok, false)
  assert.equal(signupDecision({ ...base, invited: true }).ok, true)
  assert.equal(signupDecision({ ...base, openSignup: true }).ok, true)
})
