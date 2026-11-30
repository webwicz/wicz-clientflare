import { createFileRoute } from '@tanstack/react-router'
import { confirmPage, parseConfirmNext } from '#/lib/confirm-page'

/** Landing page for emailed sign-in and verification links. See src/lib/confirm-page.ts. */
export const Route = createFileRoute('/api/confirm')({
  server: {
    handlers: {
      GET: ({ request }) => {
        const target = parseConfirmNext(new URL(request.url).searchParams.get('next'))
        if (!target) return new Response('Not found', { status: 404 })
        const verify = target.path.includes('verify-email')
        return confirmPage({
          title: verify ? 'Verify your email' : 'Sign in to Clientflare',
          body: verify ? 'Press the button to confirm this address.' : 'Press the button to finish signing in. The link works once.',
          button: verify ? 'Verify email' : 'Sign in',
          action: target.path,
          method: 'get',
          fields: target.params,
        })
      },
    },
  },
})
