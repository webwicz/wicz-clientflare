import { useState } from 'react'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { createPeekaboardDemo, getPeekaboardOverview, syncPeekaboardLogins } from '#/features/peekaboard/server'
import { errorMessage, formatDateTime } from '#/lib/format'
import { Badge, Card, CardHeader, Notice } from './Card'
import { Button } from './Button'
import { useApp } from './useApp'

type Overview = Awaited<ReturnType<typeof getPeekaboardOverview>>

/** Settings → Peekaboard: connection state, login sync and the demo client. */
export function PeekaboardSettings({ overview }: { overview: Overview }) {
  const app = useApp()
  const router = useRouter()
  const navigate = useNavigate()
  const [pending, setPending] = useState<'sync' | 'demo' | null>(null)
  const [message, setMessage] = useState<{ tone: 'accent' | 'danger'; text: string } | null>(null)

  async function run(kind: 'sync' | 'demo', fn: () => Promise<string | void>) {
    setPending(kind)
    setMessage(null)
    try {
      const text = await fn()
      if (text) setMessage({ tone: 'accent', text })
      await router.invalidate()
    } catch (err) {
      setMessage({ tone: 'danger', text: errorMessage(err, 'Something went wrong.') })
    } finally {
      setPending(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title="Peekaboard"
          description="This CRM decides who can sign in to Peekaboard. Set access on a contact; it is pushed at once. Last logins come back every hour."
          actions={overview.connected ? <Badge tone="accent">Connected</Badge> : <Badge tone="warn">Not connected</Badge>}
        />
        <div className="flex flex-col gap-3 p-4 text-sm">
          {!overview.connected && (
            <Notice tone="warn">
              Set the <span className="font-mono">INTEGRATION_TOKEN</span> secret (the same value as Peekaboard's) and the <span className="font-mono">PEEKABOARD</span> service binding.
            </Notice>
          )}
          <p className="text-fg-muted">
            {overview.accounts} {overview.accounts === 1 ? 'contact has' : 'contacts have'} Peekaboard access in this workspace
            {overview.unsynced ? `, ${overview.unsynced} not synced yet` : ''}. Last login sync:{' '}
            {overview.lastLoginSyncAt ? formatDateTime(overview.lastLoginSyncAt, app.workspace.timezone) : 'never'}.
          </p>
          {message && (
            <Notice tone={message.tone} onDismiss={() => setMessage(null)}>
              {message.text}
            </Notice>
          )}
          {overview.canManage && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                pending={pending === 'sync'}
                disabled={!overview.connected}
                onClick={() => void run('sync', async () => {
                  const r = await syncPeekaboardLogins()
                  return `Pulled ${r.seen} ${r.seen === 1 ? 'login' : 'logins'}; updated ${r.updated} ${r.updated === 1 ? 'contact' : 'contacts'}.`
                })}
              >
                Sync logins now
              </Button>
              <Button
                size="sm"
                variant="primary"
                pending={pending === 'demo'}
                onClick={() => void run('demo', async () => {
                  const r = await createPeekaboardDemo()
                  await navigate({ to: '/app/contacts/$contactId', params: { contactId: r.contactId } })
                })}
              >
                Create demo client
              </Button>
            </div>
          )}
          <p className="text-[13px] text-fg-muted">
            The demo client is “Demo Teacher” (demo@peekaboard.app) at “Peekaboard Demo School”, with a one-year trial. Running it again reuses them.
          </p>
        </div>
      </Card>
    </div>
  )
}
