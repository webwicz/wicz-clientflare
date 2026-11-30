import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { organization } from './auth'
import { contacts } from './crm'

/** Statuses Peekaboard understands (its subscription table). */
export const APP_ACCESS_STATUSES = ['active', 'trialing', 'past_due', 'canceled', 'expired'] as const

/**
 * A contact's access to Peekaboard. This CRM is the source of truth: saving a row pushes it to
 * Peekaboard, and the hourly cron pulls last-login stamps back into it. One row per contact.
 */
export const appAccess = sqliteTable(
  'app_access',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    contactId: text('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    /** Lowercased; the teacher's sign-in email in Peekaboard. */
    email: text('email').notNull(),
    status: text('status', { enum: APP_ACCESS_STATUSES }).notNull(),
    plan: text('plan').notNull(),
    periodEnd: integer('period_end', { mode: 'timestamp_ms' }),
    lastLoginAt: integer('last_login_at', { mode: 'timestamp_ms' }),
    loginCount: integer('login_count').notNull().default(0),
    /** Last successful push to Peekaboard; null = never synced. */
    syncedAt: integer('synced_at', { mode: 'timestamp_ms' }),
    /** Last push error, cleared on success. */
    syncError: text('sync_error'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('app_access_contact_uidx').on(t.contactId), index('app_access_email_idx').on(t.email), index('app_access_workspace_idx').on(t.workspaceId)],
)

/** Install-wide sync cursors, e.g. the last login time pulled from Peekaboard. */
export const syncCursors = sqliteTable('sync_cursors', {
  name: text('name').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})
