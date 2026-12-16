// The picture each blog post shows when it is shared (Facebook, WhatsApp, X, LinkedIn): 1200 × 630,
// in the website's look (the warm near-black, Instrument Sans, the logo's blue), with the post's
// title and topic. Written to public/media/blog/<slug>.png and committed; run again after adding a
// post or changing a title:
//
//   node scripts/make-blog-images.mjs            (every post that has no picture yet)
//   node scripts/make-blog-images.mjs --all      (every post)
//
// Needs Playwright with its Chromium, from the project or installed globally (`npm i -g playwright`).
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

let chromium
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'))
} catch {
  console.error('make-blog-images: Playwright is not installed (npm i -g playwright && npx playwright install chromium).')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'media', 'blog')
const all = process.argv.includes('--all')

// The posts, read from the source (blog-posts.ts and the guides it lists).
const bundle = join(tmpdir(), `fullfilio-posts-${process.pid}.mjs`)
await build({ entryPoints: [join(root, 'src/features/site/blog-posts.ts')], bundle: true, format: 'esm', platform: 'node', outfile: bundle, logLevel: 'error' })
const { POSTS } = await import(pathToFileURL(bundle).href)
rmSync(bundle, { force: true })

// Fonts go in as data: a page set with setContent cannot load file:// addresses.
const font = (pkg, file) => `data:font/woff2;base64,${readFileSync(join(root, 'node_modules', '@fontsource', pkg, 'files', file)).toString('base64')}`
const wordmark = readFileSync(join(root, 'public', 'fullfilio-wordmark.svg'), 'utf8').replace('fill="#18181b"', 'fill="#efe9de"')
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const TOPICS = {
  Guide: 'Guide', Integrations: 'Integrations', Couriers: 'Couriers', Fraud: 'Fraud check',
  Inventory: 'Stock', Profit: 'Profit', AI: 'AI assistant', Comparison: 'Buyer’s guide',
}

const page = (post) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: IS; font-weight: 400; src: url(${font('instrument-sans', 'instrument-sans-latin-400-normal.woff2')}) format('woff2') }
@font-face { font-family: IS; font-weight: 500; src: url(${font('instrument-sans', 'instrument-sans-latin-500-normal.woff2')}) format('woff2') }
@font-face { font-family: GM; font-weight: 400; src: url(${font('geist-mono', 'geist-mono-latin-400-normal.woff2')}) format('woff2') }
* { margin: 0; box-sizing: border-box }
body { width: 1200px; height: 630px; overflow: hidden; background: #12110f; color: #efe9de; font-family: IS, sans-serif; position: relative }
.glow { position: absolute; inset: 0; background: radial-gradient(900px 420px at 8% -12%, rgb(33 66 231 / .42), transparent 62%) }
.grid { position: absolute; inset: 0; background-image: linear-gradient(rgb(239 233 222 / .035) 1px, transparent 1px), linear-gradient(90deg, rgb(239 233 222 / .035) 1px, transparent 1px); background-size: 60px 60px }
.wrap { position: absolute; inset: 0; padding: 72px 84px; display: flex; flex-direction: column }
.top { display: flex; align-items: center; justify-content: space-between }
.top svg { height: 36px; width: auto }
.site { font-size: 22px; color: #8f887d }
.tag { margin-top: auto; font-family: GM, monospace; font-size: 22px; color: #8ea0ff; letter-spacing: .02em }
h1 { margin-top: 18px; font-weight: 500; letter-spacing: -0.03em; line-height: 1.06; max-width: 1010px; text-wrap: balance }
.foot { margin-top: 34px; display: flex; gap: 12px }
.chip { border: 1px solid rgb(239 233 222 / .16); border-radius: 999px; padding: 10px 20px; font-size: 20px; color: #c4bdb1 }
</style></head><body><div class="glow"></div><div class="grid"></div><div class="wrap">
<div class="top">${wordmark}<span class="site">fullfilio.com/blog</span></div>
<p class="tag">${esc(TOPICS[post.tag] ?? post.tag)} · ${post.minutes} min read</p>
<h1 id="t">${esc(post.title)}</h1>
<div class="foot"><span class="chip">For COD sellers in Bangladesh</span></div>
</div></body></html>`

mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
let made = 0
for (const post of POSTS) {
  const file = join(out, `${post.slug}.png`)
  if (!all && existsSync(file)) continue
  await tab.setContent(page(post), { waitUntil: 'load' })
  await tab.evaluate(async () => { await Promise.all([...document.fonts].map((f) => f.load())); await document.fonts.ready })
  // The largest title size that fits in three lines.
  await tab.evaluate(() => {
    const t = document.getElementById('t')
    for (let size = 76; size >= 44; size -= 2) {
      t.style.fontSize = `${size}px`
      if (t.getBoundingClientRect().height <= size * 1.06 * 3 + 2) break
    }
  })
  await tab.screenshot({ path: file, type: 'png' })
  made += 1
}
await browser.close()
console.log(`make-blog-images: ${made} picture(s) written to public/media/blog/`)
