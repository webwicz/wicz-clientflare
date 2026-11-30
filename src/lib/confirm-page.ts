const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * A tiny page with one button, used as the landing page for emailed one-time links.
 * School and company mail scanners open every link in a message before the person does;
 * a GET that spends the token would leave them with a dead link. Scanners don't submit
 * forms, so the token is only spent when a person presses the button.
 */
export function confirmPage(args: { title: string; body: string; button: string; action: string; method: 'get' | 'post'; fields: Record<string, string> }): Response {
  const inputs = Object.entries(args.fields)
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
    .join('')
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(args.title)}</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f6f4;color:#111}
main{max-width:420px;padding:32px;text-align:center}button{font:inherit;font-weight:600;background:#111;color:#fff;border:0;border-radius:8px;padding:12px 20px;cursor:pointer}
p{color:#555}@media (prefers-color-scheme:dark){body{background:#151515;color:#eee}p{color:#aaa}button{background:#eee;color:#111}}</style></head>
<body><main><h1>${escapeHtml(args.title)}</h1><p>${escapeHtml(args.body)}</p>
<form method="${args.method}" action="${escapeHtml(args.action)}">${inputs}<button type="submit">${escapeHtml(args.button)}</button></form></main></body></html>`
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  })
}

/** Turn a Better Auth link (magic link, email verification) into a confirm-page link. */
export function confirmLinkUrl(origin: string, authUrl: string): string {
  const u = new URL(authUrl)
  return `${origin}/api/confirm?next=${encodeURIComponent(u.pathname + u.search)}`
}

/** Only Better Auth's own GET endpoints may be the target, so this is never an open redirect. */
export function parseConfirmNext(next: string | null): { path: string; params: Record<string, string> } | null {
  if (!next || !next.startsWith('/api/auth/') || next.includes('//') || next.includes('\\')) return null
  const u = new URL(next, 'http://x')
  if (u.origin !== 'http://x') return null
  return { path: u.pathname, params: Object.fromEntries(u.searchParams) }
}
