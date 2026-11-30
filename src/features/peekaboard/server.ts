import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { getDb, schema } from '#/db'
import { newId } from '#/lib/ids'
import { requireRole, requireWorkspace } from '#/lib/session'
import { hasRole } from '#/lib/access'
import { peekaboardClient } from '#/lib/peekaboard'
import { APP_ACCESS_STATUSES } from '#/db/schema/app-access'
import { pullLogins, push, removeAccess, saveAndPush } from '#/lib/peekaboard-sync'
import { activityInsert } from '#/features/activities/server'

/**
 * Peekaboard access, managed from the CRM. The CRM is the source of truth: Peekaboard only lets
 * emails with an active or trialing row sign in, and it reports last logins back (pulled hourly).
 * Reached over the PEEKABOARD service binding; PEEKABOARD_API_URL is a fallback for local dev.
 */
export const peekaboardFromEnv = createServerOnlyFn(() => {
  const token = env.INTEGRATION_TOKEN
  if (!token || token.length < 32) return null
  if (env.PEEKABOARD) return peekaboardClient((req) => env.PEEKABOARD!.fetch(req), token)
  const base = env.PEEKABOARD_API_URL?.replace(/\/$/, '')
  if (base) return peekaboardClient((req) => fetch(new Request(req.url.replace('https://peekaboard.internal', base), req)), token)
  return null
})

const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const accessInput = z.object({
  contactId: z.string(),
  email: z.string().trim().toLowerCase().email().max(254),
  status: z.enum(APP_ACCESS_STATUSES),
  plan: z.string().trim().min(1).max(40),
  /** Inclusive last day of access, YYYY-MM-DD; stored as the end of that day UTC. */
  periodEnd: ISO_DATE.nullable(),
})

const endOfDay = (d: string) => new Date(`${d}T23:59:59.999Z`)

async function contactInWorkspace(contactId: string, workspaceId: string) {
  const c = await getDb().query.contacts.findFirst({ where: and(eq(schema.contacts.id, contactId), eq(schema.contacts.workspaceId, workspaceId)), columns: { id: true, email: true } })
  if (!c) throw new Error('Contact not found')
  return c
}

export const getPeekaboardAccess = createServerFn({ method: 'GET' })
  .validator(z.object({ contactId: z.string() }))
  .handler(async ({ data }) => {
    const ctx = await requireWorkspace()
    await contactInWorkspace(data.contactId, ctx.workspaceId)
    const row = await getDb().query.appAccess.findFirst({ where: and(eq(schema.appAccess.contactId, data.contactId), eq(schema.appAccess.workspaceId, ctx.workspaceId)) })
    return { access: row ?? null, connected: !!peekaboardFromEnv(), canManage: hasRole(ctx.roles, 'admin') }
  })

export const setPeekaboardAccess = createServerFn({ method: 'POST' })
  .validator(accessInput)
  .handler(async ({ data }) => {
    const ctx = await requireRole('admin')
    await contactInWorkspace(data.contactId, ctx.workspaceId)
    const db = getDb()
    const row = await saveAndPush(db, peekaboardFromEnv(), ctx.workspaceId, data.contactId, {
      email: data.email,
      status: data.status,
      plan: data.plan,
      periodEnd: data.periodEnd ? endOfDay(data.periodEnd) : null,
    })
    await activityInsert({
      workspaceId: ctx.workspaceId,
      userId: ctx.user.id,
      targetType: 'contact',
      targetId: data.contactId,
      kind: 'system',
      body: `Peekaboard access: ${data.status} (${data.plan})${data.periodEnd ? ` until ${data.periodEnd}` : ''}${row.syncError ? ' (not synced yet)' : ''}`,
    })
    return row
  })

export const resyncPeekaboardAccess = createServerFn({ method: 'POST' })
  .validator(z.object({ contactId: z.string() }))
  .handler(async ({ data }) => {
    const ctx = await requireRole('admin')
    await contactInWorkspace(data.contactId, ctx.workspaceId)
    return push(getDb(), peekaboardFromEnv(), data.contactId)
  })

export const removePeekaboardAccess = createServerFn({ method: 'POST' })
  .validator(z.object({ contactId: z.string() }))
  .handler(async ({ data }) => {
    const ctx = await requireRole('admin')
    await contactInWorkspace(data.contactId, ctx.workspaceId)
    await removeAccess(getDb(), peekaboardFromEnv(), data.contactId)
    await activityInsert({ workspaceId: ctx.workspaceId, userId: ctx.user.id, targetType: 'contact', targetId: data.contactId, kind: 'system', body: 'Peekaboard access removed' })
    return { ok: true }
  })

/** Pull last-login stamps now (the cron does this hourly). */
export const syncPeekaboardLogins = createServerFn({ method: 'POST' }).handler(async () => {
  await requireRole('admin')
  const client = peekaboardFromEnv()
  if (!client) throw new Error('Peekaboard is not connected.')
  return pullLogins(getDb(), client)
})

export const getPeekaboardOverview = createServerFn({ method: 'GET' }).handler(async () => {
  const ctx = await requireWorkspace()
  const db = getDb()
  const [rows, cursor] = await Promise.all([
    db.query.appAccess.findMany({ where: eq(schema.appAccess.workspaceId, ctx.workspaceId), columns: { status: true, syncError: true } }),
    db.query.syncCursors.findFirst({ where: eq(schema.syncCursors.name, 'peekaboard-logins') }),
  ])
  return {
    connected: !!peekaboardFromEnv(),
    accounts: rows.length,
    unsynced: rows.filter((r) => r.syncError).length,
    lastLoginSyncAt: cursor?.updatedAt ?? null,
    canManage: hasRole(ctx.roles, 'admin'),
  }
})

export const DEMO = { email: 'demo@peekaboard.app', company: 'Peekaboard Demo School', firstName: 'Demo', lastName: 'Teacher', plan: 'demo' } as const

/** Create (or reuse) the demo school and teacher in this workspace and give them a year of trial access. */
export const createPeekaboardDemo = createServerFn({ method: 'POST' }).handler(async () => {
  const ctx = await requireRole('admin')
  const db = getDb()
  const now = new Date()
  let contact = await db.query.contacts.findFirst({ where: and(eq(schema.contacts.workspaceId, ctx.workspaceId), eq(schema.contacts.email, DEMO.email)) })
  if (!contact) {
    const company = await db.query.companies.findFirst({ where: and(eq(schema.companies.workspaceId, ctx.workspaceId), eq(schema.companies.name, DEMO.company)) })
    const companyId = company?.id ?? newId()
    const contactId = newId()
    if (!company) {
      await db.batch([
        db.insert(schema.companies).values({ id: companyId, workspaceId: ctx.workspaceId, name: DEMO.company, domain: 'peekaboard.app', notes: 'Demo account for showing Peekaboard. Not a customer.', ownerUserId: ctx.user.id, createdAt: now, updatedAt: now }),
        activityInsert({ workspaceId: ctx.workspaceId, userId: ctx.user.id, targetType: 'company', targetId: companyId, kind: 'created' }),
      ])
    }
    await db.batch([
      db.insert(schema.contacts).values({ id: contactId, workspaceId: ctx.workspaceId, companyId, firstName: DEMO.firstName, lastName: DEMO.lastName, email: DEMO.email, jobTitle: 'Demo teacher', ownerUserId: ctx.user.id, createdAt: now, updatedAt: now }),
      activityInsert({ workspaceId: ctx.workspaceId, userId: ctx.user.id, targetType: 'contact', targetId: contactId, kind: 'created' }),
    ])
    contact = (await db.query.contacts.findFirst({ where: eq(schema.contacts.id, contactId) }))!
  }
  const periodEnd = new Date(now.getTime() + 365 * 86_400_000)
  const access = await saveAndPush(db, peekaboardFromEnv(), ctx.workspaceId, contact.id, { email: DEMO.email, status: 'trialing', plan: DEMO.plan, periodEnd })
  return { contactId: contact.id, access }
})
