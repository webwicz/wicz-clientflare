import handler from '@tanstack/react-start/server-entry'
import { env } from 'cloudflare:workers'
import { runTaskReminders } from '#/features/tasks/server'
import { originStore } from '#/lib/origin'
import { getDb } from '#/db'
import { peekaboardFromEnv } from '#/features/peekaboard/server'
import { pullLogins } from '#/lib/peekaboard-sync'

/**
 * Baseline headers on every response. Routes that set their own (file downloads set a
 * sandbox CSP) keep theirs. frame-ancestors stops clickjacking; the referrer policy keeps
 * token-bearing URLs (/i/:token, portal links) from leaking to other sites.
 */
const BASELINE: Record<string, string> = {
  'content-security-policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
}

export function withSecurityHeaders(res: Response, https: boolean): Response {
  const out = new Response(res.body, res)
  for (const [k, v] of Object.entries(BASELINE)) if (!out.headers.has(k)) out.headers.set(k, v)
  if (https && !out.headers.has('strict-transport-security')) out.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains')
  return out
}

export default {
  fetch: async (request) => {
    const url = new URL(request.url)
    const res = await originStore.run(url.origin, () => handler.fetch(request))
    return withSecurityHeaders(res, url.protocol === 'https:')
  },

  /** Hourly. Each workspace gets its digest at 08:00 local time. */
  async scheduled(_event, _env, ctx) {
    ctx.waitUntil(
      runTaskReminders(env.APP_URL || null).then((r) => console.log(`task reminders: sent ${r.sent}`)),
    )
    // Last-login stamps from Peekaboard into app_access.
    const peekaboard = peekaboardFromEnv()
    if (peekaboard) {
      ctx.waitUntil(
        pullLogins(getDb(), peekaboard)
          .then((r) => console.log(`peekaboard logins: ${r.updated} updated of ${r.seen}`))
          .catch((e: unknown) => console.error('peekaboard login sync failed', e)),
      )
    }
  },
} satisfies ExportedHandler<Env>
