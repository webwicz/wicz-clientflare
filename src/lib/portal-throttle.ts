import { and, eq, gt } from 'drizzle-orm'
import * as schema from '#/db/schema'
import type { AccessDb } from '#/lib/access'

/**
 * Portal sign-in emails per contact: one a minute, five an hour. The request form is
 * public, so without this anyone could flood a client's inbox and burn the mail quota.
 */
export const PORTAL_LINK_LIMITS = { minGapMs: 60_000, perHour: 5 } as const

export async function portalLinkAllowed(db: AccessDb, accessId: string, now = new Date()): Promise<boolean> {
  const hourAgo = new Date(now.getTime() - 3_600_000)
  const recent = await db.query.portalLinks.findMany({
    where: and(eq(schema.portalLinks.accessId, accessId), gt(schema.portalLinks.createdAt, hourAgo)),
    columns: { createdAt: true },
  })
  if (recent.length >= PORTAL_LINK_LIMITS.perHour) return false
  return !recent.some((l) => now.getTime() - l.createdAt.getTime() < PORTAL_LINK_LIMITS.minGapMs)
}
