/**
 * Client for Peekaboard's integration API (/api/integration/* in the Peekaboard repo).
 * Pure: the caller hands in how to send a request, so it runs over a service binding in
 * the Worker and over a fake in tests. The bearer token is INTEGRATION_TOKEN on both sides.
 */
export type PeekaboardStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired'
export type Send = (request: Request) => Promise<Response>

export interface PeekaboardAccount {
  email: string
  access: 'paid' | 'trial' | 'expired' | 'none'
  lastLoginAt: string | null
  loginCount: number
  signedOut?: number
}
export interface PeekaboardLogin { email: string; lastLoginAt: string; loginCount: number }

export class PeekaboardError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

// The host is ignored by a service binding; it only has to be a valid URL.
const BASE = 'https://peekaboard.internal/api/integration'

export function peekaboardClient(send: Send, token: string) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await send(
      new Request(`${BASE}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    )
    if (!res.ok) {
      const msg = ((await res.json().catch(() => ({}))) as { error?: string }).error
      throw new PeekaboardError(`Peekaboard ${res.status}: ${msg ?? res.statusText}`, res.status)
    }
    return (await res.json()) as T
  }
  const enc = (email: string) => encodeURIComponent(email.toLowerCase())
  return {
    putAccount: (email: string, a: { plan: string; status: PeekaboardStatus; currentPeriodEnd: string | null; crmRef: string | null }) =>
      call<PeekaboardAccount>('PUT', `/accounts/${enc(email)}`, a),
    getAccount: (email: string) => call<PeekaboardAccount>('GET', `/accounts/${enc(email)}`),
    removeAccount: (email: string) => call<{ email: string; signedOut: number }>('DELETE', `/accounts/${enc(email)}`),
    logins: (since: string, limit = 500) => call<PeekaboardLogin[]>('GET', `/logins?since=${encodeURIComponent(since)}&limit=${limit}`),
  }
}
export type PeekaboardClient = ReturnType<typeof peekaboardClient>
