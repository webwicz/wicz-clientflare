import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { getRequestHeaders, getRequestUrl } from '@tanstack/react-start/server'
import { redirect } from '@tanstack/react-router'
import { getAuth } from '#/lib/auth'
import { getDb } from '#/db'
import { sha256Hex } from '#/lib/tokens'
import { hasRole, memberRoles, resolveToken } from '#/lib/access'
import type { Role } from '#/lib/access'
import { readInstanceSettings } from '#/lib/instance'

export const TOKEN_PREFIX = 'cf_'

type AuthSession = NonNullable<Awaited<ReturnType<typeof getSession>>>

export const getSession = createServerFn({ method: 'GET' }).handler(async () => {
  return getAuth().api.getSession({ headers: getRequestHeaders() })
})

/** Bearer tokens are only honoured on the MCP endpoint, never on app server functions. */
export const MCP_PATH = '/api/mcp'

/**
 * `Authorization: Bearer cf_…` on /api/mcp resolves to the token owner acting inside the
 * token's workspace, while they are still a member and the token hasn't expired.
 */
export const sessionFromToken = createServerOnlyFn(async (headers: Headers, path: string): Promise<(AuthSession & { tokenScope: 'read' | 'write' }) | null> => {
  if (path !== MCP_PATH) return null
  const header = headers.get('authorization') ?? ''
  if (!header.toLowerCase().startsWith('bearer ')) return null
  const token = header.slice(7).trim()
  if (!token.startsWith(TOKEN_PREFIX) || token.length < 40) return null
  const now = new Date()
  const found = await resolveToken(getDb(), await sha256Hex(token), now)
  if (!found) return null
  const { row, user } = found
  const session = {
    id: `token:${row.id}`,
    token: '',
    userId: user.id,
    activeOrganizationId: row.workspaceId,
    createdAt: row.createdAt,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    ipAddress: null,
    userAgent: null,
  }
  return { user, session, tokenScope: row.scope } as unknown as AuthSession & { tokenScope: 'read' | 'write' }
})

/** For use inside other server functions. Throws a redirect to /login when signed out. */
export const requireSession = createServerOnlyFn(async () => {
  const headers = getRequestHeaders()
  const session = (await sessionFromToken(headers, getRequestUrl().pathname)) ?? (await getAuth().api.getSession({ headers }))
  if (!session) throw redirect({ to: '/login' })
  // Instance setting: hold unverified accounts at /verify-email. Checked only for
  // unverified users so verified ones pay nothing. Magic-link sign-in verifies.
  if (!session.user.emailVerified && (await readInstanceSettings()).requireEmailVerification) {
    throw redirect({ to: '/verify-email' })
  }
  return session
})

/**
 * Session + active workspace + the caller's roles in it, or a redirect to workspace
 * creation. Membership is checked in D1 on every call, so removal takes effect at once.
 */
export const requireWorkspace = createServerOnlyFn(async () => {
  const session = await requireSession()
  const workspaceId = session.session.activeOrganizationId
  if (!workspaceId) throw redirect({ to: '/app/workspaces/new' })
  const roles = await memberRoles(getDb(), workspaceId, session.user.id)
  if (!roles) throw redirect({ to: '/app/workspaces/new' })
  return { ...session, workspaceId, roles }
})

export type { Role }

export const requireRole = createServerOnlyFn(async (minimum: Role) => {
  const ctx = await requireWorkspace()
  if (!hasRole(ctx.roles, minimum)) throw new Error('Forbidden')
  return { ...ctx, role: ctx.roles }
})
