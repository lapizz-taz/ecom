// Phone width, every admin page and every tab on it: nothing may be wider than the screen (28 Dec 2026, the
// owner's Shopify sync Settings card was 443 px wide on every phone). Same local Worker as admin-pages-e2e.cjs.
// (Shared set-up below.) Pass 3: the order lifecycle, stock, profit & loss, the Call role and a second
// store, against the real Worker (site + backend functions + Cloudflare database) on this machine.
// Never deployed; no outside service is called.
//
// Run (from commerce/):
//   VITE_CLERK_PUBLISHABLE_KEY= VITE_DATABASE_BACKEND=cloudflare VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY=sb_publishable_e2e \
//     npx vite build --mode cloudflare --outDir scripts/audit/dist --emptyOutDir
//   node scripts/audit/phone-width-e2e.cjs [width]
// Needs Chromium (PLAYWRIGHT_BROWSERS_PATH) and worker/db/generated/seed.sql (npm run db:seed).
const { spawn } = require('node:child_process')
const { readFileSync, writeFileSync, mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createClient } = require(join(__dirname, '../../node_modules/@supabase/supabase-js'))
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = join(__dirname, '../..')
const S = __dirname
const port = 8000 + Math.floor(Math.random() * 900)
const base = `http://127.0.0.1:${port}`
const SERVICE = 'e2e-service-key-not-a-secret'
const ANON = 'sb_publishable_e2e'
const M1 = '00000000-0000-4000-8000-000000000001'
const persist = mkdtempSync(join(tmpdir(), 'phone-width-'))

const dev = spawn(join(ROOT, 'node_modules/.bin/wrangler'),
  ['dev', '--local', '--config', join(S, 'wrangler.jsonc'), '--port', String(port), '--ip', '127.0.0.1', '--persist-to', persist,
    '--var', `PLATFORM_URL:${base}`, '--var', `FUNCTIONS_URL:${base}/functions/v1`],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
let devLog = ''
dev.stdout.on('data', (d) => { devLog += d })
dev.stderr.on('data', (d) => { devLog += d })

const results = []
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail: String(detail).slice(0, 900) })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${String(detail).slice(0, 900)}`}`)
}
async function call(method, path, { body, key = SERVICE, token, merchant = M1, prefer } = {}) {
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${token ?? key}` }
  if (merchant) headers['x-merchant-id'] = merchant
  if (prefer) headers.Prefer = prefer
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { status: res.status, body: json }
}
async function sessionFor(email) {
  const server = createClient(base, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await server.auth.admin.generateLink({ type: 'magiclink', email })
  const client = createClient(base, ANON, { auth: { persistSession: false, autoRefreshToken: false } })
  const opened = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data?.properties?.hashed_token })
  return { session: opened.data?.session, client, error: link.error ?? opened.error }
}
async function staff(email, role, merchant = M1) {
  const user = await call('POST', '/auth/v1/admin/users', { merchant, body: { email, email_confirm: true, user_metadata: { full_name: email.split('@')[0] }, app_metadata: { clerk_user_id: `user_${email.split('@')[0]}` } } })
  const set = await call('POST', '/rest/v1/rpc/admin_set_user_role', { merchant, body: { p_user_id: user.body?.id, p_role_code: role, p_is_active: true } })
  const s = await sessionFor(email)
  return { ...s, id: user.body?.id, setError: set.status >= 300 ? set.body : null }
}
async function place(variantId, name, phone, key, quantity = 1) {
  const res = await fetch(`${base}/functions/v1/checkout`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}`, 'x-merchant-id': M1 },
    body: JSON.stringify({ action: 'place', customer: { full_name: name, phone }, shipping: { address: 'House 7, Road 3, Dhanmondi', district: 'Dhaka' },
      items: [{ variant_id: variantId, quantity }], payment_method: 'COD', idempotency_key: key }) })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
async function settle(page, re, ms = 30000) {
  for (let waited = 0; waited < ms; waited += 500) {
    if (re.test(await text(page))) return true
    await page.waitForTimeout(500)
  }
  return false
}
const inv = async (vid) => (await call('GET', `/rest/v1/inventory?variant_id=eq.${vid}&select=on_hand,reserved,available`)).body?.[0]
const order = async (id) => (await call('GET', `/rest/v1/orders?id=eq.${id}&select=id,order_number,status,subtotal,delivery_charge,total_amount,cost_total`)).body?.[0]



// Every page the router has (`admin('…')` in src/routes/router.tsx); ":id" pages open the sample record.
const ROUTES = ["account", "ads", "announcements", "audit-logs", "channels", "coupons", "courier-invoices", "courier-management", "couriers", "customers", "customers/:id", "email", "email/:id", "finance", "finance/accounts", "finance/cash-flow", "finance/cod-wallet", "finance/expenses", "finance/income", "finance/income-expense", "finance/profit-loss", "finance/refunds", "help", "hr", "hr/attendance", "hr/departments", "hr/report", "hr/requests", "hr/settings", "hr/shifts", "inbox", "inbox/auto-replies", "inbox/channels", "inbox/comments", "inbox/live", "inbox/meta-callback", "inventory", "inventory/adjustments", "inventory/branches", "inventory/branches/setup", "inventory/movements", "label-builder", "labels", "marketing", "marketing/google", "marketing/tiktok", "orders", "orders/:id", "orders/:id/edit", "orders/:id/invoice", "orders/:id/packing-slip", "orders/abandoned", "orders/approved", "orders/auto-pick", "orders/block-list", "orders/call-center", "orders/calls", "orders/dashboard", "orders/exchanges", "orders/fraud", "orders/incomplete/:id", "orders/new", "orders/sheets", "orders/super-edit", "orders/web", "own-delivery", "own-delivery/approvals", "own-delivery/cash", "own-delivery/dispatch", "own-delivery/parcels", "own-delivery/parcels/:id", "own-delivery/reports", "own-delivery/returns", "own-delivery/riders", "own-delivery/runs", "own-delivery/settings", "packing", "production", "production/:id", "products", "products/:id", "products/new", "purchases", "purchases/:id", "purchases/new", "reports", "scan", "search", "settings", "settings/apps", "settings/billing", "settings/developers", "settings/devices", "settings/pbx", "settings/voicedrive-pbx", "sms", "status", "store/seo", "store/shopify-sync", "store/sync", "store/theme", "store/theme/editor", "store/website", "support/bugs", "support/feedback", "system-logs", "updates", "users", "warehouse", "whatsapp", "whatsapp/:id"]
const WIDTH = Number(process.argv[2] || 360)
// Optional: only routes containing this text, and a screenshot of every view (SHOTS=1).
const ONLY = process.argv[3] || ''
const SHOTS = process.env.SHOTS === '1'
const FIELDS = process.env.FIELDS || ''
const fieldLog = {}

// What sticks out past the right edge of the screen and is not inside a box meant to swipe sideways.
function measure() {
  const main = document.querySelector('main') ?? document.body
  // The right edge content must stay inside: the screen's, or the page scroller's when that is narrower.
  let vw = window.innerWidth
  const scrollers = []
  for (let a = main; a; a = a.parentElement) {
    if (a.scrollWidth - a.clientWidth > 1) {
      const b = a.getBoundingClientRect()
      scrollers.push({ tag: a.tagName.toLowerCase(), cls: (typeof a.className === 'string' ? a.className : '').slice(0, 80), over: a.scrollWidth - a.clientWidth })
      vw = Math.min(vw, b.left + a.clientWidth)
    }
  }
  const over = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.right > vw + 1 }
  // Wider content is fine only inside a box made to swipe sideways (a tab row, a table) that itself fits the screen.
  // The admin page scrolls inside a container above <main>, so only boxes inside <main> count.
  const inSwipeBox = (el) => {
    for (let a = el.parentElement; a && a !== main; a = a.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(a).overflowX) && !over(a)) return true
    }
    return false
  }
  const reportable = (el) => {
    if (!over(el)) return false
    const s = getComputedStyle(el)
    if (s.position === 'fixed' || s.visibility === 'hidden') return false
    if (el.closest('[aria-hidden=true],[data-radix-popper-content-wrapper],[role=dialog],[data-skeleton]')) return false
    return !inSwipeBox(el)
  }
  let sideways = 0
  for (let a = main; a; a = a.parentElement) sideways = Math.max(sideways, a.scrollWidth - a.clientWidth)
  const scope = main.parentElement ?? main
  const all = [...scope.querySelectorAll('*')].filter(reportable)
  const set = new Set(all)
  const out = []
  for (const el of all) {
    // The innermost: none of its own descendants is also too wide.
    let inner = true
    for (const d of el.querySelectorAll('*')) if (set.has(d)) { inner = false; break }
    if (!inner) continue
    const r = el.getBoundingClientRect()
    const cls = typeof el.className === 'string' ? el.className : (el.className?.baseVal ?? '')
    out.push({ right: Math.round(r.right), width: Math.round(r.width), tag: el.tagName.toLowerCase(), slot: el.getAttribute('data-slot') ?? '', cls: cls.slice(0, 110), text: (el.textContent ?? '').trim().slice(0, 60) })
  }
  out.sort((a, b) => b.right - a.right)
  return { page: Math.max(sideways, document.scrollingElement.scrollWidth - window.innerWidth), items: out.slice(0, 5), count: out.length, scrollers }
}

;(async () => {
  let browser
  const found = []
  try {
    for (let i = 0; i < 180; i++) {
      try { const r = await fetch(`${base}/rest/v1/nothing`); if (r.status) break } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 1000))
    }
    const seeded = await fetch(`${base}/__seed`, { method: 'POST', body: readFileSync(join(ROOT, 'worker/db/generated/seed.sql'), 'utf8') })
    step('schema and reference data load', seeded.status === 200, await seeded.text().catch(() => ''))
    const cur = await call('GET', `/rest/v1/settings?merchant_id=eq.${M1}&key=eq.storefront&select=value`)
    await call('PATCH', `/rest/v1/settings?merchant_id=eq.${M1}&key=eq.storefront`, { body: { value: { ...(cur.body?.[0]?.value ?? {}), mode: 'OWN' } } })
    const owner = await staff('phone-width@example.com', 'OWNER')
    const product = await owner.client.rpc('admin_save_product', { p_payload: { name: 'Gold Plated Stainless Steel Four Leaf Clover Bracelet', slug: 'clover-bracelet', status: 'ACTIVE', price: 1250, cost_price: 400, track_inventory: true, requires_production: false,
      variants: [{ sku: 'CLOVER-BRACELET-GOLD-18K', title: 'Default', initial_stock: 10 }] } })
    const vid = (await call('GET', `/rest/v1/product_variants?product_id=eq.${product.data?.id}&select=id`)).body?.[0]?.id
    const placed = await place(vid, 'Mohammad Abdur Rahman Chowdhury', '01812345678', 'phone-width-000001', 2)
    const orderId = (await call('GET', `/rest/v1/orders?merchant_id=eq.${M1}&select=id,customer_id&order=created_at.desc&limit=1`)).body?.[0]
    // A connected Shopify store, so the store sync page shows its tabs and Settings.
    const shop = await call('POST', '/rest/v1/sales_channels', { prefer: 'return=representation', body: { merchant_id: M1, platform: 'SHOPIFY', name: 'Sample Jewellery Bangladesh', shop_domain: 'sample-jewellery-bd.myshopify.com', status: 'CONNECTED', auth_mode: 'OAUTH',
      scopes: ['write_inventory', 'read_locations', 'write_merchant_managed_fulfillment_orders', 'read_products', 'write_fulfillments', 'write_orders', 'write_products'],
      settings: { import_orders: true, fulfill_on_ship: true, inventory_sync: true, external_changes: 'TWO_WAY', location_id: 'gid://shopify/Location/1' },
      locations: [{ id: 'gid://shopify/Location/1', name: 'Shop location, House 12, Road 5, Dhanmondi, Dhaka 1209', active: true }], first_sync_at: new Date().toISOString() } })
    step('owner and sample data', Boolean(owner.session && vid && orderId?.id), JSON.stringify({ placed: placed.status, shop: shop.status }))
    const ids = { 'orders/:id': orderId?.id, 'orders/:id/edit': orderId?.id, 'orders/:id/invoice': orderId?.id, 'orders/:id/packing-slip': orderId?.id,
      'products/:id': product.data?.id, 'customers/:id': orderId?.customer_id }

    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    const ctx = await browser.newContext({ viewport: { width: WIDTH, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
    const page = await ctx.newPage()
    await page.goto(`${base}/admin/login`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.evaluate(([k, s]) => { localStorage.setItem(k, s); localStorage.setItem('admin-whats-new-seen', '9999-12-31'); localStorage.setItem('admin-major-update-seen', '9999-12-31|seen') }, [`sb-${new URL(base).hostname.split('.')[0]}-auth-token`, JSON.stringify(owner.session)])
    // The check must see a box that is too wide: put one in the page and expect it found.
    await page.goto(`${base}/admin/settings`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForTimeout(2500)
    const control = await page.evaluate((fn) => {
      const main = document.querySelector('main')
      const wide = document.createElement('div')
      wide.style.cssText = 'width:600px;height:20px'
      wide.textContent = 'control'
      main.appendChild(wide)
      const m = (0, eval)(`(${fn})`)()
      wide.remove()
      return m
    }, measure.toString())
    step('the check finds a box wider than the screen', control.page > 1 || control.count > 0, JSON.stringify(control))
    for (const route of ROUTES) {
      if (ONLY && !new RegExp(ONLY).test(route)) continue
      let path = route
      if (route.includes(':')) { if (!ids[route]) continue; path = route.replace(':id', ids[route]) }
      await page.goto(`${base}/admin/${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
      await page.waitForTimeout(2500)
      const rendered = await page.evaluate(() => ({ len: document.querySelector('main')?.innerText.length ?? 0, url: location.pathname }))
      if (rendered.len < 40 || /login/.test(rendered.url)) step(`[${WIDTH}] /admin/${route} shows a page`, false, JSON.stringify(rendered))
      const shot = async (v) => { if (SHOTS) await page.screenshot({ path: join(S, `pw-${route.replace(/[/:]/g, '_')}-${v.replace(/[^a-z0-9]+/gi, '_')}.png`), fullPage: true }) }
      const fieldsNow = async (v) => {
        if (!FIELDS) return
        fieldLog[`${route} | ${v}`] = await page.evaluate(() => [...document.querySelectorAll('main div.grid.content-start')]
          .filter((d) => d.firstElementChild?.tagName === 'LABEL')
          .map((d, i) => { const b = d.getBoundingClientRect(); return [`${i}:${d.firstElementChild.textContent.trim().slice(0, 30)}`, Math.round(b.width), Math.round(Math.max(0, ...[...d.children].map((c) => c.getBoundingClientRect().right)) - b.right)] })).catch(() => [])
      }
      const views = [{ view: '(first view)', m: await page.evaluate(measure).catch(() => null) }]
      await fieldsNow('(first view)')
      await shot('first')
      const tabs = await page.$$('[role=tablist] [role=tab]:not([data-state=active]):not([disabled])')
      for (const tab of tabs.slice(0, 14)) {
        const name = ((await tab.textContent().catch(() => '')) || '').trim().slice(0, 30)
        try {
          await tab.scrollIntoViewIfNeeded({ timeout: 2000 })
          await tab.click({ timeout: 2000 })
          await page.waitForTimeout(900)
          views.push({ view: `tab: ${name}`, m: await page.evaluate(measure) })
          await fieldsNow(`tab: ${name}`)
          await shot(name)
        } catch { /* gone after an earlier tab changed the page */ }
      }
      for (const v of views) {
        if (!v.m) continue
        const bad = v.m.page > 1 || v.m.count > 0
        if (bad) found.push({ route, view: v.view, page: v.m.page, count: v.m.count, items: v.m.items, scrollers: v.m.scrollers })
      }
      step(`[${WIDTH}] /admin/${route}`, views.every((v) => !v.m || (v.m.page <= 1 && v.m.count === 0)), `${views.length} views`)
    }
    await ctx.close()
  } catch (e) {
    step('run finished without an exception', false, e && e.stack)
  } finally {
    await browser?.close()
    dev.kill('SIGTERM')
    writeFileSync(join(S, `phone-width-${WIDTH}.json`), JSON.stringify(found, null, 2))
    if (FIELDS) writeFileSync(join(S, `phone-width-${WIDTH}-fields-${FIELDS}.json`), JSON.stringify(fieldLog, null, 1))
    writeFileSync(join(S, 'phone-width-dev.log'), devLog.slice(-30000))
    const failedN = results.filter((r) => !r.ok).length
    console.log(`\n${results.length - failedN}/${results.length} passed; ${found.length} views wider than ${WIDTH} px`)
    process.exit(failedN ? 1 : 0)
  }
})()
