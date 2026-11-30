import { createServerOnlyFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import { getDb, schema } from '#/db'
import { parseAdminEmails, signupDecision } from '#/lib/signup-policy'

/**
 * Install-wide settings, read side. Lives in lib so auth.ts can import it
 * without pulling in session.ts (which imports auth.ts). One deployment, one row. The instance admin is the
 * oldest verified account whose email is in ADMIN_EMAIL (see src/lib/signup-policy.ts).
 */

const ROW_ID = 'default'

export type InstanceSettings = { openSignup: boolean; membersCreateWorkspaces: boolean; requireEmailVerification: boolean }

// Invite-only until the admin opens it up.
const DEFAULTS: InstanceSettings = { openSignup: false, membersCreateWorkspaces: true, requireEmailVerification: false }

export const readInstanceSettings = createServerOnlyFn(async (): Promise<InstanceSettings> => {
  const row = await getDb().query.instanceSettings.findFirst({ where: eq(schema.instanceSettings.id, ROW_ID) })
  return row
    ? { openSignup: row.openSignup, membersCreateWorkspaces: row.membersCreateWorkspaces, requireEmailVerification: row.requireEmailVerification }
    : DEFAULTS
})

export const adminEmails = () => parseAdminEmails(env.ADMIN_EMAIL)

/** The instance admin: oldest verified account named in ADMIN_EMAIL. Null until they sign in. */
export const instanceAdminId = createServerOnlyFn(async (): Promise<string | null> => {
  const admins = adminEmails()
  if (!admins.length) return null
  const first = await getDb().query.user.findFirst({
    where: and(inArray(schema.user.email, admins), eq(schema.user.emailVerified, true)),
    orderBy: asc(schema.user.createdAt),
    columns: { id: true },
  })
  return first?.id ?? null
})

export const isInstanceAdmin = createServerOnlyFn(async (userId: string) => (await instanceAdminId()) === userId)

/** Whether `userId` may create a workspace right now. */
export const canCreateWorkspace = createServerOnlyFn(async (userId: string) => {
  const settings = await readInstanceSettings()
  if (settings.membersCreateWorkspaces) return true
  return isInstanceAdmin(userId)
})

/** Whether an account may be created for `email` through Better Auth `path`. */
export const signupCheck = createServerOnlyFn(async (email: string, path: string) => {
  const [adminId, settings] = await Promise.all([instanceAdminId(), readInstanceSettings()])
  const invite = await getDb().query.invitation.findFirst({
    where: and(eq(schema.invitation.email, email.toLowerCase()), eq(schema.invitation.status, 'pending'), gt(schema.invitation.expiresAt, new Date())),
    columns: { id: true },
  })
  return signupDecision({ email, path, admins: adminEmails(), adminExists: !!adminId, openSignup: settings.openSignup, invited: !!invite })
})
