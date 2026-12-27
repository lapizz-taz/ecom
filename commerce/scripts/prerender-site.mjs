// After `vite build`: the Fullfilio website's pages as HTML, in dist/_site/ (one file per page).
//
//   vite build --ssr src/site-prerender.tsx && node scripts/prerender-site.mjs [--mode cloudflare]
//
// The Worker puts each page's HTML inside <div id="root"> on fullfilio.com, so search engines
// and AI crawlers that do not run JavaScript still read the headings and text. A page that
// cannot be rendered is left out with a warning (the Worker then sends the plain app page, as
// before) and never stops the build.
//
// The plans and their prices are read once from the database (public_signup_options, the same
// public call the home page makes) so the pricing is in the HTML, and kept in dist/_site/offers.json
// for the home page's structured data (worker/site.ts). Without them (no database address, offline)
// the pricing is left empty and the build goes on.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadEnv } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist')
const modeAt = process.argv.indexOf('--mode')
const mode = modeAt > 0 ? process.argv[modeAt + 1] : 'production'

let site
try {
  site = await import(pathToFileURL(join(root, 'dist-ssr', 'site-prerender.js')).href)
} catch (error) {
  console.warn(`prerender-site: no server build (${error.message}); website pages are sent without HTML.`)
  process.exit(0)
}

/** The public plans, or null. */
async function signupOptions() {
  const env = loadEnv(mode, root, 'VITE_')
  const url = (env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')
  const key = env.VITE_SUPABASE_ANON_KEY ?? ''
  if (!url || !key || env.VITE_DATABASE_BACKEND === 'cloudflare') {
    console.warn('prerender-site: no database address; the pricing is left empty in the HTML.')
    return null
  }
  try {
    const res = await fetch(`${url}/rest/v1/rpc/public_signup_options`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return Array.isArray(data?.plans) && data.plans.length ? data : null
  } catch (error) {
    console.warn(`prerender-site: plans not read (${error.message}); the pricing is left empty in the HTML.`)
    return null
  }
}

const signup = await signupOptions()
rmSync(join(out, '_site'), { recursive: true, force: true })
mkdirSync(join(out, '_site'), { recursive: true })
if (signup) {
  const offers = signup.plans.map((p) => ({ name: String(p.name), price: Number(p.price), interval: String(p.billing_interval ?? 'MONTH'), product: String(p.product ?? 'ORDERS') }))
  writeFileSync(join(out, '_site', 'offers.json'), JSON.stringify(offers))
}
let made = 0
for (const path of site.paths()) {
  try {
    const html = site.render(path, signup)
    if (!html.includes('<h1')) throw new Error('no <h1> in the page')
    const file = join(out, site.siteFile(path))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${site.siteFileMark(path)}\n${html}`)
    made += 1
  } catch (error) {
    console.warn(`prerender-site: ${path} left out: ${error.message}`)
  }
}
console.log(`prerender-site: ${made} website pages written to dist/_site/${signup ? `, with ${signup.plans.length} plans` : ''}`)
