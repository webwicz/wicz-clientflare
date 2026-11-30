// Lets `node --test` import app modules the way Vite does: `#/x` → src/x, and
// extensionless relative imports → .ts or /index.ts. No dependency, tests only.
import { register } from 'node:module'

register(
  'data:text/javascript,' +
    encodeURIComponent(`
import { existsSync, statSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = ${JSON.stringify(new URL('../../src/', import.meta.url).href)}
function pick(base) {
  const p = fileURLToPath(base)
  if (existsSync(p) && statSync(p).isFile()) return base
  for (const c of [p + '.ts', p + '.tsx', p + '/index.ts']) if (existsSync(c)) return pathToFileURL(c).href
  return null
}
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('#/')) {
    const hit = pick(new URL(spec.slice(2), root).href)
    if (hit) return { url: hit, shortCircuit: true }
  } else if ((spec.startsWith('./') || spec.startsWith('../')) && ctx.parentURL?.startsWith('file:')) {
    const hit = pick(new URL(spec, ctx.parentURL).href)
    if (hit) return { url: hit, shortCircuit: true }
  }
  return next(spec, ctx)
}`),
)
