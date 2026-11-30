/**
 * Who may create an account. Pure so it can be unit-tested; src/lib/instance.ts feeds it.
 *
 * The instance admin is named by ADMIN_EMAIL (comma-separated), never "whoever signs up
 * first": that let anyone who found a fresh deployment's URL take it over. An admin email
 * may only sign up by magic link, which proves they own the mailbox; a password signup
 * would let someone squat the address before its owner arrives.
 */

export function parseAdminEmails(raw: string | undefined | null): string[] {
  return (raw ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
}

export type SignupInput = {
  email: string
  /** Better Auth path: '/sign-up/email' (password) or '/sign-in/magic-link'. */
  path: string
  admins: readonly string[]
  /** A verified admin account already exists. */
  adminExists: boolean
  openSignup: boolean
  invited: boolean
}

export type SignupDecision = { ok: true } | { ok: false; message: string }

export function signupDecision(i: SignupInput): SignupDecision {
  const email = i.email.trim().toLowerCase()
  if (i.admins.length === 0) return { ok: false, message: 'This Clientflare is not set up yet: set ADMIN_EMAIL on the Worker.' }
  if (i.admins.includes(email)) {
    return i.path === '/sign-in/magic-link' ? { ok: true } : { ok: false, message: 'Admin accounts sign in with an emailed link. Use "Email me a link" on the sign-in page.' }
  }
  if (!i.adminExists) return { ok: false, message: 'This Clientflare is waiting for its admin to sign in first.' }
  if (i.openSignup || i.invited) return { ok: true }
  return { ok: false, message: 'Signup is invite-only on this Clientflare. Ask a workspace admin for an invitation.' }
}
