// Secrets live in .dev.vars / Worker secrets, so `wrangler types` only sees them
// when .dev.vars exists. Declare them here so the types never silently vanish.
declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string
    RESEND_API_KEY: string
    /** Optional dashboard variable; unset means "use the request's origin". */
    APP_URL?: string
    /** Comma-separated. The instance admin signs in by magic link with one of these. Required. */
    ADMIN_EMAIL?: string
    /** Shared with Peekaboard (its INTEGRATION_TOKEN); 32+ chars. Unset = Peekaboard not connected. */
    INTEGRATION_TOKEN?: string
    /** Service binding to the Peekaboard Worker (wrangler.jsonc `services`). */
    PEEKABOARD?: Fetcher
    /** Local dev only: Peekaboard's origin when there is no service binding. */
    PEEKABOARD_API_URL?: string
    /** Dev only: send Resend API calls to a stub instead of api.resend.com. */
    RESEND_BASE_URL?: string
  }
}
