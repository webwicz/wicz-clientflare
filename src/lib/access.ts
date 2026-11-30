import { and, eq } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import * as schema from '#/db/schema'

/**
 * Workspace access rules, with the database passed in so they run against D1 in the
 * Worker and against in-memory SQLite in tests. Membership is read from D1 on every
 * call: Better Auth keeps `session.activeOrganizationId` after someone is removed from
 * a workspace, so the session alone must never grant access.
 */

export type AccessDb = BaseSQLiteDatabase<'async', any, typeof schema> & {
  /** D1 and the test driver both batch; the base type doesn't declare it. */
  batch(queries: readonly [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]): Promise<unknown>
}
export type Role = 'owner' | 'admin' | 'member'
const RANK: Record<Role, number> = { member: 0, admin: 1, owner: 2 }

/** Roles the user holds in the workspace, or null when they are not a member. */
export async function memberRoles(db: AccessDb, workspaceId: string, userId: string): Promise<Role[] | null> {
  const row = await db.query.member.findFirst({
    where: and(eq(schema.member.organizationId, workspaceId), eq(schema.member.userId, userId)),
    columns: { role: true },
  })
  if (!row) return null
  return row.role.split(',').map((r) => r.trim()).filter((r): r is Role => r in RANK)
}

export function hasRole(roles: readonly Role[], minimum: Role): boolean {
  return Math.max(-1, ...roles.map((r) => RANK[r])) >= RANK[minimum]
}

export type TokenRow = typeof schema.apiTokens.$inferSelect
export type TokenUser = typeof schema.user.$inferSelect

/**
 * Resolve a token hash to its row and owner. Null if unknown, expired, or the owner is no
 * longer a member of the token's workspace (the token is deleted in that case).
 */
export async function resolveToken(db: AccessDb, tokenHash: string, now = new Date()): Promise<{ row: TokenRow; user: TokenUser } | null> {
  const row = await db.query.apiTokens.findFirst({ where: eq(schema.apiTokens.tokenHash, tokenHash) })
  if (!row) return null
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return null
  if (!(await memberRoles(db, row.workspaceId, row.userId))) {
    await db.delete(schema.apiTokens).where(eq(schema.apiTokens.id, row.id))
    return null
  }
  const user = await db.query.user.findFirst({ where: eq(schema.user.id, row.userId) })
  if (!user) return null
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
    await db.update(schema.apiTokens).set({ lastUsedAt: now }).where(eq(schema.apiTokens.id, row.id))
  }
  return { row, user }
}

/**
 * Cut a former member off: delete their API tokens for the workspace and clear it as the
 * active workspace on all of their sessions. Call after the membership row is gone.
 */
export async function revokeWorkspaceAccess(db: AccessDb, workspaceId: string, userId: string) {
  await db.batch([
    db.delete(schema.apiTokens).where(and(eq(schema.apiTokens.workspaceId, workspaceId), eq(schema.apiTokens.userId, userId))),
    db
      .update(schema.session)
      .set({ activeOrganizationId: null })
      .where(and(eq(schema.session.userId, userId), eq(schema.session.activeOrganizationId, workspaceId))),
  ])
}
