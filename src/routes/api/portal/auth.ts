import { createFileRoute } from '@tanstack/react-router'
import { appOrigin } from '#/lib/origin'
import { PORTAL_COOKIE, redeemPortalLink } from '#/features/portal/server'
import { confirmPage } from '#/lib/confirm-page'

/**
 * Magic-link landing. GET only shows a button (mail scanners open links but don't submit
 * forms); the POST spends the token, sets the portal cookie and redirects into /portal.
 */
export const Route = createFileRoute('/api/portal/auth')({
  server: {
    handlers: {
      GET: ({ request }) => {
        const token = new URL(request.url).searchParams.get('token') ?? ''
        if (token.length < 32) return Response.redirect(`${appOrigin()}/portal/login?error=expired`, 302)
        return confirmPage({ title: 'Open your portal', body: 'Press the button to sign in. The link works once.', button: 'Open portal', action: '/api/portal/auth', method: 'post', fields: { token } })
      },
      POST: async ({ request }) => {
        const base = appOrigin()
        // Only our own confirm page may post here (stops login CSRF into someone else's portal).
        if (request.headers.get('origin') !== base) return new Response('Forbidden', { status: 403 })
        const token = String((await request.formData()).get('token') ?? '')
        const result = token.length >= 32 ? await redeemPortalLink(token) : null
        if (!result) return Response.redirect(`${base}/portal/login?error=expired`, 302)
        const secure = base.startsWith('https://') ? '; Secure' : ''
        return new Response(null, {
          status: 303,
          headers: {
            location: `${base}/portal`,
            'set-cookie': `${PORTAL_COOKIE}=${result.sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${result.maxAge}${secure}`,
          },
        })
      },
    },
  },
})
