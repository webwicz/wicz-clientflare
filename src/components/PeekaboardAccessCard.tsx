import { useCallback, useEffect, useState } from 'react'
import { getPeekaboardAccess, removePeekaboardAccess, resyncPeekaboardAccess, setPeekaboardAccess } from '#/features/peekaboard/server'
import { errorMessage, formatDateTime } from '#/lib/format'
import { Badge, Card, CardHeader, Notice } from './Card'
import { Button, Spinner } from './Button'
import { Field, Input, Select } from './Field'
import { ConfirmDialog } from './Modal'
import { useApp } from './useApp'

type Loaded = Awaited<ReturnType<typeof getPeekaboardAccess>>
type Status = 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired'

const STATUS_LABEL: Record<Status, string> = {
  active: 'Active (paid)',
  trialing: 'Trial',
  past_due: 'Past due (grace until end date)',
  canceled: 'Canceled (access until end date)',
  expired: 'Expired (no access)',
}

/** Whether Peekaboard will let them in right now (mirrors Peekaboard's own rule). */
function canSignIn(status: Status, periodEnd: Date | null, now = Date.now()) {
  if (status === 'expired') return false
  if (periodEnd && periodEnd.getTime() <= now) return false
  if (status === 'canceled' && !periodEnd) return false
  return true
}

/**
 * Peekaboard access for one contact. The CRM decides who may sign in to Peekaboard; saving
 * here pushes to it at once, and last logins come back hourly.
 */
export function PeekaboardAccessCard({ contactId, email }: { contactId: string; email: string | null | undefined }) {
  const app = useApp()
  const [data, setData] = useState<Loaded | undefined>(undefined)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ email: '', status: 'trialing' as Status, plan: 'teacher', periodEnd: '' })
  const [pending, setPending] = useState<'save' | 'sync' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await getPeekaboardAccess({ data: { contactId } }))
    } catch (err) {
      setError(errorMessage(err, 'Could not load Peekaboard access.'))
    }
  }, [contactId])

  useEffect(() => {
    setData(undefined)
    setEditing(false)
    void load()
  }, [load])

  const access = data?.access ?? null
  function startEdit() {
    setForm({
      email: access?.email ?? email ?? '',
      status: (access?.status as Status) ?? 'trialing',
      plan: access?.plan ?? 'teacher',
      periodEnd: access?.periodEnd ? new Date(access.periodEnd).toISOString().slice(0, 10) : '',
    })
    setError(null)
    setEditing(true)
  }

  async function run(kind: 'save' | 'sync' | 'remove', fn: () => Promise<unknown>) {
    setPending(kind)
    setError(null)
    try {
      await fn()
      await load()
      return true
    } catch (err) {
      setError(errorMessage(err, 'Could not update Peekaboard access.'))
      return false
    } finally {
      setPending(null)
    }
  }

  const save = async () => {
    const ok = await run('save', () => setPeekaboardAccess({ data: { contactId, email: form.email, status: form.status, plan: form.plan, periodEnd: form.periodEnd || null } }))
    if (ok) setEditing(false)
  }

  const live = access ? canSignIn(access.status as Status, access.periodEnd ? new Date(access.periodEnd) : null) : false
  const tz = app.workspace.timezone

  return (
    <Card>
      <CardHeader
        title="Peekaboard"
        description="Whether they can sign in to Peekaboard, and when they last did."
        actions={data === undefined ? <Spinner className="text-fg-subtle" /> : !access ? <Badge>No access</Badge> : live ? <Badge tone="accent">Can sign in</Badge> : <Badge tone="danger">Locked out</Badge>}
      />
      <div className="flex flex-col gap-3 p-4 text-sm">
        {data && !data.connected && <Notice tone="warn">Peekaboard isn't connected on this deployment, so changes are saved here but not pushed.</Notice>}
        {access && !editing && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
            <dt className="text-fg-muted">Email</dt>
            <dd className="break-all">{access.email}</dd>
            <dt className="text-fg-muted">Status</dt>
            <dd>{STATUS_LABEL[access.status as Status]}</dd>
            <dt className="text-fg-muted">Plan</dt>
            <dd>{access.plan}</dd>
            <dt className="text-fg-muted">Access until</dt>
            <dd>{access.periodEnd ? formatDateTime(access.periodEnd, tz) : 'No end date'}</dd>
            <dt className="text-fg-muted">Last login</dt>
            <dd>{access.lastLoginAt ? `${formatDateTime(access.lastLoginAt, tz)} (${access.loginCount} total)` : 'Never'}</dd>
            <dt className="text-fg-muted">Synced</dt>
            <dd>{access.syncError ? <span className="text-danger">{access.syncError}</span> : access.syncedAt ? formatDateTime(access.syncedAt, tz) : 'Not yet'}</dd>
          </dl>
        )}
        {editing && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <Field label="Sign-in email" htmlFor="pb-email" hint="The address they type into Peekaboard.">
              <Input id="pb-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Status" htmlFor="pb-status">
              <Select id="pb-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Status })}>
                {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Plan" htmlFor="pb-plan">
              <Input id="pb-plan" required maxLength={40} value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })} />
            </Field>
            <Field label="Access until" htmlFor="pb-end" hint="Last day of access. Leave empty for no end date.">
              <Input id="pb-end" type="date" value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" size="sm" variant="primary" pending={pending === 'save'}>
                Save and push
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={!!pending}>
                Cancel
              </Button>
            </div>
          </form>
        )}
        {error && (
          <Notice tone="danger" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        )}
        {data?.canManage && !editing && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={access ? 'secondary' : 'primary'} onClick={startEdit} disabled={data === undefined}>
              {access ? 'Change access' : 'Give access'}
            </Button>
            {access?.syncError && (
              <Button size="sm" variant="ghost" pending={pending === 'sync'} onClick={() => void run('sync', () => resyncPeekaboardAccess({ data: { contactId } }))}>
                Retry sync
              </Button>
            )}
            {access && (
              <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} disabled={!!pending}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          if (await run('remove', () => removePeekaboardAccess({ data: { contactId } }))) setConfirming(false)
        }}
        pending={pending === 'remove'}
        confirmLabel="Remove access"
        title="Remove Peekaboard access?"
        body="They are signed out of Peekaboard and can't get a sign-in code. Their boards are kept."
      />
    </Card>
  )
}
