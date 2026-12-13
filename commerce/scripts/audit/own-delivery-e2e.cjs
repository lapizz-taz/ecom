// Own Delivery end to end on this machine (docs/OWN-DELIVERY.md): the platform enrols the store, the owner switches
// Own Delivery on as "Deluxe Delivery", adds a Delivery man, books three orders with the own courier, dispatches two,
// and the rider works them in the rider app at 360 px (delivered; partly delivered, which waits for approval). The
// office approves, sees the cash, and a customer opens the public tracking page. A Delivery man who opens an admin
// page is refused with no menu. Then pictures into docs/own-delivery-screens/.
//
// The real Worker (site + backend functions + Cloudflare database) on this machine. Never deployed; no outside service
// is called, no SMS or courier booking leaves the machine.
//
// Run (from commerce/):
//   VITE_CLERK_PUBLISHABLE_KEY= VITE_DATABASE_BACKEND=cloudflare VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY=sb_publishable_e2e \
//     npx vite build --mode cloudflare --outDir scripts/audit/dist --emptyOutDir
//   node scripts/audit/own-delivery-e2e.cjs
// Needs Chromium and worker/db/generated/seed.sql (npm run db:seed).
const { spawn } = require('node:child_process')
const { readFileSync, mkdtempSync, mkdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createClient } = require(join(__dirname, '../../node_modules/@supabase/supabase-js'))
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = join(__dirname, '../..')
const S = __dirname
const OUT = process.env.OUT || join(ROOT, 'docs/own-delivery-screens')
const DSF = Number(process.env.DSF || 2)
const port = 8000 + Math.floor(Math.random() * 900)
const base = `http://127.0.0.1:${port}`
const SERVICE = 'e2e-service-key-not-a-secret'
const ANON = 'sb_publishable_e2e'
const M1 = '00000000-0000-4000-8000-000000000001'
const persist = mkdtempSync(join(tmpdir(), 'audit-od-'))
mkdirSync(OUT, { recursive: true })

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
  const client = createClient(base, ANON, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { 'x-merchant-id': M1 } } })
  const opened = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data?.properties?.hashed_token })
  return { session: opened.data?.session, client, error: link.error ?? opened.error }
}
async function staff(email, role, name) {
  const user = await call('POST', '/auth/v1/admin/users', { body: { email, email_confirm: true, user_metadata: { full_name: name ?? email.split('@')[0] }, app_metadata: { clerk_user_id: `user_${email.split('@')[0]}` } } })
  const set = await call('POST', '/rest/v1/rpc/admin_set_user_role', { body: { p_user_id: user.body?.id, p_role_code: role, p_is_active: true } })
  const s = await sessionFor(email)
  return { ...s, id: user.body?.id, setError: set.status >= 300 ? set.body : null }
}
async function place(variantId, name, phone, key, quantity, address) {
  const res = await fetch(`${base}/functions/v1/checkout`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}`, 'x-merchant-id': M1 },
    body: JSON.stringify({ action: 'place', customer: { full_name: name, phone }, shipping: { address, district: 'Dhaka' },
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
const tokenKey = `sb-${new URL(base).hostname.split('.')[0]}-auth-token`
async function signedIn(browser, user, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: DSF })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message))
  await page.goto(`${base}/admin/login`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.evaluate(([k, s]) => { localStorage.setItem(k, s); localStorage.setItem('admin-whats-new-seen', '9999-12-31'); localStorage.setItem('admin-major-update-seen', '9999-12-31|seen') }, [tokenKey, JSON.stringify(user.session)])
  return { ctx, page, errs }
}
async function shot(page, name, full = false) {
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full })
}

;(async () => {
  let browser
  try {
    for (let i = 0; i < 180; i++) {
      try { const r = await fetch(`${base}/rest/v1/nothing`); if (r.status) break } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 1000))
    }
    const seeded = await fetch(`${base}/__seed`, { method: 'POST', body: readFileSync(join(ROOT, 'worker/db/generated/seed.sql'), 'utf8') })
    step('schema and reference data load', seeded.status === 200, await seeded.text().catch(() => ''))
    const owner = await staff('od-owner@example.com', 'OWNER', 'Nadia Rahman')
    step('owner signed in', Boolean(owner.session), JSON.stringify(owner.error ?? owner.setError))

    // --- the platform enrols the store (BETA, off for everyone) --------------------------------------
    const before = await owner.client.rpc('own_delivery_settings')
    step('before enrolment: the feature is off for the store', !before.error && before.data?.feature === false, JSON.stringify(before.error ?? before.data))
    const g = await call('PATCH', '/rest/v1/features?code=eq.own_delivery', { body: { globally_enabled: true } })
    const e = await call('POST', '/rest/v1/merchant_features', { body: { merchant_id: M1, feature_code: 'own_delivery', enabled: true }, prefer: 'resolution=merge-duplicates' })
    step('platform switches the feature on and enrols the store', g.status < 300 && e.status < 300, JSON.stringify([g, e]))

    // --- the owner switches it on and adds a rider -------------------------------------------------
    const on = await owner.client.rpc('own_delivery_set_enabled', { p_on: true, p_brand_name: 'Deluxe Delivery' })
    const courierId = on.data?.courier?.id
    step('owner switches Own Delivery on as "Deluxe Delivery" (a courier with provider own)', !on.error && Boolean(courierId), JSON.stringify(on.error ?? on.data))
    await owner.client.rpc('own_delivery_save_settings', { p: { dispatch_phone: '01700000001' } })
    const riderUser = await staff('od-rider@example.com', 'DELIVERY_MAN', 'Rakib Hasan')
    step('Delivery man login made', Boolean(riderUser.session), JSON.stringify(riderUser.error ?? riderUser.setError))
    const rider = await owner.client.rpc('rider_save', { p: { name: 'Rakib Hasan', phone: '01711000222', vehicle: 'BIKE', profile_id: riderUser.id, areas: ['Dhanmondi', 'Mirpur'] } })
    step('owner adds the rider with his areas (Dhanmondi, Mirpur)', !rider.error && Boolean(rider.data?.id) && rider.data?.areas?.length === 2, JSON.stringify(rider.error ?? rider.data))
    const arman = await owner.client.rpc('rider_save', { p: { name: 'Arman', phone: '01711000333', vehicle: 'BIKE', areas: ['Banani'] } })
    step('a second rider covers Banani', !arman.error && arman.data?.areas?.[0] === 'Banani', JSON.stringify(arman.error ?? arman.data))

    // --- three orders booked with the own courier --------------------------------------------------
    const product = await owner.client.rpc('admin_save_product', { p_payload: { name: 'Linen Shirt', slug: 'linen-shirt', status: 'ACTIVE', price: 1450, cost_price: 600, track_inventory: true, requires_production: false,
      variants: [{ sku: 'LS-M', title: 'M', initial_stock: 20 }] } })
    const vid = (await call('GET', `/rest/v1/product_variants?product_id=eq.${product.data?.id}&select=id`)).body?.[0]?.id
    const customers = [['Farhana Akter', '01812345671', 'House 12, Road 5, Dhanmondi', 1], ['Imran Hossain', '01912345672', 'Flat 3B, Block C, Mirpur 10', 2], ['Sadia Islam', '01612345673', '45 Lake Road, Uttara Sector 7', 1]]
    const orders = []
    for (const [i, [name, phone, address, qty]] of customers.entries()) {
      const placed = await place(vid, name, phone, `od-e2e-order-${i}-000001`, qty, address)
      const id = placed.body?.order?.id
      for (const to of ['CONFIRMED', 'PROCESSING', 'PACKING', 'READY_TO_SHIP']) await owner.client.rpc('transition_order_status', { p_order_id: id, p_to: to })
      const booked = await owner.client.rpc('assign_courier', { p_order_id: id, p_courier_id: courierId, p_tracking_number: null, p_shipping_cost: null })
      orders.push({ id, booked })
    }
    // A fourth order, ready to ship and not booked yet, for the Book courier dialog.
    const fourth = await place(vid, 'Tanvir Ahmed', '01512345674', 'od-e2e-order-3-000001', 1, 'Road 11, Banani')
    const fourthId = fourth.body?.order?.id
    for (const to of ['CONFIRMED', 'PROCESSING', 'PACKING', 'READY_TO_SHIP']) await owner.client.rpc('transition_order_status', { p_order_id: fourthId, p_to: to })
    const fourthNo = (await call('GET', `/rest/v1/orders?id=eq.${fourthId}&select=order_number`)).body?.[0]?.order_number
    {
      const bk = await owner.client.rpc('own_delivery_bookable')
      step('the order in Arman\'s area (Banani) is listed to book with Deluxe Delivery', bk.data?.total === 1 && bk.data?.orders?.[0]?.id === fourthId && bk.data?.orders?.[0]?.rider === 'Arman', JSON.stringify(bk.error ?? bk.data))
    }

    const parcels = (await call('GET', `/rest/v1/own_parcels?merchant_id=eq.${M1}&select=tracking_code,shipment_id,shipments(order_id,status)`)).body ?? []
    const byOrder = (id) => parcels.find((p) => p.shipments?.order_id === id)
    step('three parcels booked, each with its own tracking code', parcels.length === 3 && parcels.every((p) => /^[A-Z]{2,4}[A-HJ-NP-Z2-9]{8}$/.test(p.tracking_code) && p.shipments?.status === 'BOOKED'),
      JSON.stringify([orders.map((o) => o.booked.error), parcels]))
    const [p1, p2, p3] = orders.map((o) => byOrder(o.id))
    {
      const assigned = (await call('GET', `/rest/v1/own_parcels?merchant_id=eq.${M1}&select=shipment_id,rider_id`)).body ?? []
      const riderOf = (p) => assigned.find((a) => a.shipment_id === p.shipment_id)?.rider_id
      step('booking gives the Dhanmondi and Mirpur parcels to Rakib (his areas), Uttara to nobody', riderOf(p1) === rider.data.id && riderOf(p2) === rider.data.id && !riderOf(p3), JSON.stringify(assigned))
      const early = await owner.client.rpc('dispatch_scan', { p_code: p1.tracking_code, p_rider: rider.data.id, p_action: 'OUT' })
      step('dispatch: a parcel whose label is not printed cannot go out', early.data?.result === 'ERROR' && /Print the label first/.test(early.data?.message ?? ''), JSON.stringify(early.error ?? early.data))
      const printed = await owner.client.rpc('mark_labels_printed', { p_order_ids: orders.map((o) => o.id), p_format: 'A6' })
      step('labels printed', !printed.error, JSON.stringify(printed.error))
    }
    for (const p of [p1, p2]) {
      const r = await owner.client.rpc('dispatch_scan', { p_code: p.tracking_code, p_rider: rider.data.id, p_action: 'OUT' })
      step(`dispatch: ${p.tracking_code} out with the rider`, r.data?.result === 'OK', JSON.stringify(r.error ?? r.data))
    }

    browser = await chromium.launch()

    // --- the office on a computer ------------------------------------------------------------------
    const office = await signedIn(browser, owner, { width: 1440, height: 900 })
    const go = async (path, re, name) => {
      await office.page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      const ok = await settle(office.page, re)
      step(`office: ${path} shows ${re}`, ok, (await text(office.page)).slice(0, 500))
      await shot(office.page, name)
    }
    await go('/admin/own-delivery', /Out for delivery[\s\S]*Deluxe Delivery|Deluxe Delivery[\s\S]*Out for delivery/i, 'desktop-overview')
    {
      const guide = office.page.getByRole('button', { name: /How Fullfilio Delivery works/ })
      step('overview: the guide starts closed', (await guide.getAttribute('aria-expanded')) === 'false')
      const guideHeight = () => office.page.evaluate(() => document.getElementById('od-how-it-works')?.getBoundingClientRect().height ?? -1)
      step('overview: closed guide shows no steps', (await guideHeight()) < 2, String(await guideHeight()))
      await guide.click()
      await office.page.waitForTimeout(700)
      step('overview: tapping opens the guide', (await guide.getAttribute('aria-expanded')) === 'true'
        && (await guideHeight()) > 100 && await office.page.getByText('Give each rider their areas').isVisible())
      await shot(office.page, 'desktop-overview-guide-open')
      await guide.click()
      await office.page.waitForTimeout(500)
      step('overview: tapping again closes it', (await guide.getAttribute('aria-expanded')) === 'false' && (await guideHeight()) < 2)
    }
    {
      // Every fold-open part of the admin opens the same way (components/ui/expand.tsx): Help Center's questions.
      await office.page.goto(`${base}/admin/help`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      const q = office.page.locator('button[aria-expanded]').filter({ hasText: /\?$/ }).first()
      await q.waitFor({ timeout: 30000 })
      const panel = q.locator('xpath=following-sibling::div[1]')
      const h = () => panel.evaluate((el) => el.getBoundingClientRect().height)
      step('help center: a question starts closed', (await q.getAttribute('aria-expanded')) === 'false' && (await h()) < 2)
      await q.click()
      await office.page.waitForTimeout(150)
      const mid = await h()
      await office.page.waitForTimeout(600)
      const full = await h()
      step('help center: the answer grows open, not at once', mid < full && full > 20, `mid ${mid}, full ${full}`)
      await shot(office.page, 'desktop-help-answer-open')
      await q.click()
      await office.page.waitForTimeout(500)
      step('help center: it folds shut again', (await h()) < 2)
    }
    await go('/admin/orders/approved', /Book 1 order with Deluxe Delivery[\s\S]*Arman 1/, 'desktop-approved-book-banner')
    await go('/admin/own-delivery/riders', /Rakib Hasan[\s\S]*Dhanmondi, Mirpur|Arman[\s\S]*Banani/, 'desktop-riders-areas')
    const nav = await text(office.page)
    step('office: "Own Delivery" is in the menu', /Own Delivery/.test(nav), nav.slice(0, 300))
    await go('/admin/own-delivery/parcels', new RegExp(p1.tracking_code), 'desktop-parcels')
    await go(`/admin/own-delivery/parcels/${p1.shipment_id}`, new RegExp(p1.tracking_code), 'desktop-parcel')
    await go('/admin/own-delivery/dispatch', /Rakib|Assign|Dispatch/i, 'desktop-dispatch')
    await go('/admin/own-delivery/dispatch?mode=scan', /Scan/i, 'desktop-dispatch-scan')
    await go(`/admin/own-delivery/dispatch?rider=${rider.data.id}`, /Cash with Rakib Hasan[\s\S]*Their earnings[\s\S]*They hand over/, 'desktop-dispatch-rider-money')
    step('dispatch: no cash limit warning for a rider under the limit', !/over the .* cash limit/.test(await text(office.page)))
    await go('/admin/own-delivery/riders', /Rakib Hasan/, 'desktop-riders')
    // The Book courier dialog lists the own courier under its brand name, like any courier (not started here).
    await office.page.goto(`${base}/admin/orders/approved`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await settle(office.page, /Ready to ship/)
    await office.page.locator('a, button, [role=tab]').filter({ hasText: /^\s*Ready to ship/ }).first().click({ timeout: 10000 }).catch(() => undefined)
    const listed = await settle(office.page, /Tanvir Ahmed/)
    const row = office.page.locator('tr', { hasText: 'Tanvir Ahmed' }).first()
    if (listed && await row.count()) {
      await row.getByRole('checkbox').first().click({ timeout: 10000 })
      await office.page.getByRole('button', { name: /^Actions/ }).first().click({ timeout: 10000 })
      await office.page.getByRole('menuitem', { name: /Book courier/ }).first().click({ timeout: 10000 })
      const box = office.page.getByRole('dialog')
      let dialog = false
      for (let i = 0; i < 40 && !dialog; i++) { dialog = /Deluxe Delivery/.test(await box.innerText().catch(() => '')); if (!dialog) await office.page.waitForTimeout(500) }
      step('Book courier dialog offers "Deluxe Delivery"', dialog, await box.innerText().catch((x) => String(x)))
      await shot(office.page, 'desktop-book-courier-dialog')
      await office.page.keyboard.press('Escape')
    } else step('Book courier dialog offers "Deluxe Delivery"', false, `order ${fourthNo} not listed: ${(await text(office.page)).slice(-700)}`)
    await go('/admin/own-delivery/settings', /Deluxe Delivery/, 'desktop-settings')
    await go('/admin/couriers', /Fullfilio Delivery[\s\S]*On · your own riders/, 'desktop-couriers-card')
    // One click on Courier Integration: off, then on again with everything set up, named Fullfilio Delivery.
    await office.page.getByRole('button', { name: 'Turn off' }).click()
    const offOk = await settle(office.page, /Fullfilio Delivery[\s\S]*Not turned on/)
    step('Courier Integration: Turn off shows Fullfilio Delivery with a Turn on button', offOk && await office.page.getByRole('button', { name: 'Turn on' }).isVisible(), (await text(office.page)).slice(0, 600))
    await shot(office.page, 'desktop-couriers-off')
    await office.page.getByRole('button', { name: 'Turn on' }).click()
    const onOk = await settle(office.page, /Fullfilio Delivery[\s\S]*On · your own riders/)
    const after = await owner.client.rpc('own_delivery_settings')
    step('Courier Integration: one click turns it back on as Fullfilio Delivery, courier active', onOk && after.data?.active === true && after.data?.courier?.is_active === true && after.data?.brand_name === 'Fullfilio Delivery' && after.data?.courier?.name === 'Fullfilio Delivery',
      JSON.stringify(after.error ?? { active: after.data?.active, brand: after.data?.brand_name, courier: after.data?.courier }))

    // --- Settings audit (13 Dec 2026): what is Fullfilio's own is not on the shop's screens ---------
    await go('/admin/settings?tab=delivery', /Delivery zones[\s\S]*Delivery options[\s\S]*Offer express delivery/, 'desktop-settings-delivery')
    {
      const st = await text(office.page)
      step('settings: delivery has no district list and no method codes', !/Districts offered at checkout|Add method|Code · name/.test(st), st.slice(0, 600))
    }
    await go('/admin/settings?tab=fraud', /Fraud detection[\s\S]*Store history/, 'desktop-settings-fraud')
    {
      const st = await text(office.page)
      step('settings: fraud has no other API, score bands, unknown score or reuse time', !/Other courier-history API|Medium risk from score|Score for unknown numbers|Reuse a check for/.test(st), st.slice(0, 600))
    }
    await go('/admin/settings?tab=advanced', /Order numbers[\s\S]*Order number prefix/, 'desktop-settings-advanced')
    {
      const st = await text(office.page)
      step('settings: advanced keeps only the order prefix', !/Currency code|Time zone|Phone country code|Local phone pattern/.test(st), st.slice(0, 600))
    }
    {
      const ph = await signedIn(browser, owner, { width: 390, height: 844 })
      await ph.page.goto(`${base}/admin/settings?tab=delivery`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      const ok = await settle(ph.page, /Delivery zones[\s\S]*Delivery[\s\S]*Return/)
      const wideSet = await ph.page.evaluate(() => document.documentElement.scrollWidth)
      step('settings: delivery zones read on a phone (no sideways scroll)', ok && wideSet <= 390, `${wideSet} ${(await text(ph.page)).slice(0, 400)}`)
      await shot(ph.page, 'phone-settings-delivery', true)
      await ph.ctx?.close?.()
    }
    // --- the rider on a phone (360 px) -------------------------------------------------------------
    const phone = await signedIn(browser, riderUser, { width: 360, height: 800 })
    await phone.page.goto(`${base}/admin`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    for (let i = 0; i < 40 && !/\/rider\/$/.test(phone.page.url()); i++) await phone.page.waitForTimeout(500)
    step('Delivery man: /admin takes them to /rider/', /\/rider\/$/.test(phone.page.url()), phone.page.url())
    const today = await settle(phone.page, /Farhana Akter[\s\S]*Imran Hossain|Imran Hossain[\s\S]*Farhana Akter/)
    const tt = await text(phone.page)
    step('rider: today lists both parcels in English only, with what to collect and no prices', today && /Today/.test(tt) && /To collect/.test(tt) && !/[\u0980-\u09F2\u09F4-\u09FF]/.test(tt) && !/1,450/.test(tt), tt.slice(0, 600))
    await shot(phone.page, 'rider-360-today')
    const wide = await phone.page.evaluate(() => document.documentElement.scrollWidth)
    step('rider: no sideways scrolling at 360 px', wide <= 360, String(wide))
    step('rider: no language switch', (await phone.page.getByRole('button', { name: /English|Bangla/ }).count()) === 0)

    await phone.page.getByText('Farhana Akter').first().click()
    await settle(phone.page, /Delivered[\s\S]*Other outcome/)
    const pt = await text(phone.page)
    step('rider: the parcel shows the address, items and collect amount, no item prices', /Dhanmondi/.test(pt) && /Linen Shirt/.test(pt) && !/1,450/.test(pt.replace(/৳[\d,]+/g, '')), pt.slice(0, 600))
    await shot(phone.page, 'rider-360-parcel', true)
    await phone.page.getByRole('button', { name: 'Delivered' }).first().click()
    await settle(phone.page, /Mark delivered\?/)
    await shot(phone.page, 'rider-360-delivered-form', true)
    await phone.page.getByRole('button', { name: 'Save' }).click()
    const done = await settle(phone.page, /Saved|Delivered/)
    await phone.page.waitForTimeout(1500)
    const s1 = (await call('GET', `/rest/v1/shipments?id=eq.${p1.shipment_id}&select=status`)).body?.[0]?.status
    step('rider: Delivered is recorded', done && s1 === 'DELIVERED', String(s1))

    await phone.page.goto(`${base}/rider/parcel/${p2.shipment_id}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await settle(phone.page, /Other outcome/)
    await phone.page.getByRole('button', { name: 'Other outcome' }).click()
    await settle(phone.page, /What happened at the door\?/)
    await shot(phone.page, 'rider-360-other-outcomes')
    await phone.page.getByRole('button', { name: /Partly delivered/ }).click()
    await settle(phone.page, /What did the customer keep\?/)
    await phone.page.getByRole('button', { name: '−' }).first().click()
    await phone.page.waitForTimeout(800)
    await shot(phone.page, 'rider-360-partial-form', true)
    await phone.page.getByRole('button', { name: 'Save' }).click()
    const waiting = await settle(phone.page, /Waiting for approval/)
    step('rider: a partial delivery waits for the office', waiting, (await text(phone.page)).slice(0, 600))
    await shot(phone.page, 'rider-360-waiting-approval', true)

    // --- the office approves; cash ----------------------------------------------------------------
    await go('/admin/own-delivery/approvals', /Imran Hossain|Approve/, 'desktop-approvals')
    const decided = office.page.waitForResponse((r) => /rpc\/own_delivery_approval_decide/.test(r.url()), { timeout: 30000 })
    await office.page.getByRole('button', { name: 'Approve', exact: true }).first().click()
    const answer = await decided.then(async (r) => `${r.status()} ${(await r.text()).slice(0, 400)}`).catch((x) => String(x))
    await settle(office.page, /Approved/)
    await office.page.waitForTimeout(1500)
    const s2 = (await call('GET', `/rest/v1/shipments?id=eq.${p2.shipment_id}&select=status`)).body?.[0]?.status
    step('office: approving records the partial delivery', s2 === 'PARTIALLY_DELIVERED', `${s2} :: ${answer}`)
    await go('/admin/own-delivery/cash', /Rakib Hasan/, 'desktop-cash')
    await go('/admin/own-delivery/reports', /Rakib Hasan/, 'desktop-reports')

    await phone.page.goto(`${base}/rider/cash`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    const ct = await settle(phone.page, /Cash with you/)
    const cashText = await text(phone.page)
    step('rider: My cash shows the cash collected (two parcels)', ct && /৳[\d,]+/.test(cashText), cashText.slice(0, 400))
    await shot(phone.page, 'rider-360-cash')
    await phone.page.goto(`${base}/rider/scan`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await settle(phone.page, /Scan a parcel/)
    await shot(phone.page, 'rider-360-scan')

    // --- a Delivery man on an admin page: no access, no menu ---------------------------------------
    await phone.page.goto(`${base}/admin/finance`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    const denied = await settle(phone.page, /You don't have access to this page/)
    const dt = await text(phone.page)
    step('Delivery man: /admin/finance says no access and shows no admin menu', denied && !/Approved Orders|Web Orders|Inventory/.test(dt), dt.slice(0, 400))
    await shot(phone.page, 'rider-360-admin-refused')

    // --- the customer's tracking page ---------------------------------------------------------------
    await owner.client.rpc('dispatch_scan', { p_code: p3.tracking_code, p_rider: rider.data.id, p_action: 'OUT' })
    const pub = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: DSF })
    const cp = await pub.newPage()
    await cp.goto(`${base}/t/${p3.tracking_code}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    const pubOk = await settle(cp, /Out for delivery/)
    const pubText = await text(cp)
    step('public page: English only (no language switch), Fullfilio Delivery with the Fullfilio logo, out for delivery, the rider\'s first name and the amount to pay', pubOk && /Fullfilio Delivery/.test(pubText) && /Rakib/.test(pubText) && /৳/.test(pubText) && !/Hasan/.test(pubText) && !/[\u0980-\u09F2\u09F4-\u09FF]/.test(pubText) && (await cp.getByRole('button', { name: /English|Bangla/ }).count()) === 0 && (await cp.locator('header svg[aria-label="Fullfilio"]').count()) === 1, pubText.slice(0, 500))
    await shot(cp, 'public-tracking', true)
    await cp.goto(`${base}/t/ZZZZ23456789`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    step('public page: an unknown code says so', await settle(cp, /No parcel has this code/))
    const robots = await fetch(`${base}/t/${p3.tracking_code}`).then((r) => r.headers.get('x-robots-tag')).catch(() => null)
    step('public page: kept out of search engines (X-Robots-Tag)', /noindex/.test(String(robots)), String(robots))

    step('no page errors (office)', office.errs.length === 0, office.errs.join(' | '))
    step('no page errors (rider)', phone.errs.length === 0, phone.errs.join(' | '))
  } catch (err) {
    step('run finished without an exception', false, err && err.stack)
  } finally {
    await browser?.close().catch(() => undefined)
    dev.kill('SIGTERM')
    const failed = results.filter((r) => !r.ok)
    console.log(`\n${results.length - failed.length} of ${results.length} checks passed`)
    if (failed.length) console.log(devLog.split('\n').filter((l) => /error|Error/.test(l)).slice(-30).join('\n'))
    process.exit(failed.length ? 1 : 0)
  }
})()
