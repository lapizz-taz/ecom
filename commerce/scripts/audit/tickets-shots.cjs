// Tickets (SQL 70): pictures of the page on the local Worker with sample data (computer and phone). Never deployed;
// no outside service is called. Run after the Cloudflare build (see phone-width-e2e.cjs): node scripts/audit/tickets-shots.cjs <outdir>
const { spawn } = require('node:child_process')
const { readFileSync, mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createClient } = require(join(__dirname, '../../node_modules/@supabase/supabase-js'))
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = join(__dirname, '../..')
const OUT = process.argv[2] || '.'
const port = 8000 + Math.floor(Math.random() * 900)
const base = `http://127.0.0.1:${port}`
const SERVICE = 'e2e-service-key-not-a-secret'
const ANON = 'sb_publishable_e2e'
const M1 = '00000000-0000-4000-8000-000000000001'
const persist = mkdtempSync(join(tmpdir(), 'tickets-'))
const dev = spawn(join(ROOT, 'node_modules/.bin/wrangler'),
  ['dev', '--local', '--config', join(__dirname, 'wrangler.jsonc'), '--port', String(port), '--ip', '127.0.0.1', '--persist-to', persist,
    '--var', `PLATFORM_URL:${base}`, '--var', `FUNCTIONS_URL:${base}/functions/v1`],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
let devLog = ''
dev.stdout.on('data', (d) => { devLog += d }); dev.stderr.on('data', (d) => { devLog += d })

async function call(method, path, { body, key = SERVICE, merchant = M1, prefer } = {}) {
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` }
  if (merchant) headers['x-merchant-id'] = merchant
  if (prefer) headers.Prefer = prefer
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  if (res.status >= 300) console.log('call', method, path, res.status, String(text).slice(0, 300))
  return { status: res.status, body: json }
}
const rpc = (fn, args) => call('POST', `/rest/v1/rpc/${fn}`, { body: args })
async function staff(email, role) {
  const user = await call('POST', '/auth/v1/admin/users', { body: { email, email_confirm: true, user_metadata: { full_name: 'Rima Akter' }, app_metadata: { clerk_user_id: `user_${email.split('@')[0]}` } } })
  await call('POST', '/rest/v1/rpc/admin_set_user_role', { body: { p_user_id: user.body?.id, p_role_code: role, p_is_active: true } })
  const server = createClient(base, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await server.auth.admin.generateLink({ type: 'magiclink', email })
  const client = createClient(base, ANON, { auth: { persistSession: false, autoRefreshToken: false } })
  const opened = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data?.properties?.hashed_token })
  return { id: user.body?.id, session: opened.data?.session, client }
}
// Sample pictures drawn in code (no real product or customer photos).
const svg = (body, bg) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="${bg}"/>${body}</svg>`)}`
const ring = (gem, bg = '#f3efe8') => svg(`<ellipse cx="100" cy="118" rx="52" ry="50" fill="none" stroke="#c9a24a" stroke-width="12"/><circle cx="100" cy="62" r="18" fill="${gem}" stroke="#a8842f" stroke-width="4"/>`, bg)
const broken = svg(`<path d="M52 120 A50 48 0 0 1 96 70" fill="none" stroke="#c9a24a" stroke-width="12"/><path d="M112 72 A50 48 0 0 1 150 128 A50 48 0 0 1 80 160" fill="none" stroke="#c9a24a" stroke-width="12"/><circle cx="128" cy="40" r="14" fill="#e8d9f1" stroke="#a8842f" stroke-width="4"/><path d="M98 64 l8 10 -6 4" stroke="#555" stroke-width="2" fill="none"/>`, '#e9e4dc')
const box = svg(`<rect x="40" y="70" width="120" height="80" rx="6" fill="#d6b98c"/><path d="M40 90 h120" stroke="#b89a6b" stroke-width="4"/><path d="M95 70 v80" stroke="#c9ae80" stroke-width="10"/>`, '#ede9e2')

;(async () => {
  let browser
  try {
    for (let i = 0; i < 180; i++) {
      try { const r = await fetch(`${base}/rest/v1/nothing`); if (r.status) break } catch { /* not up */ }
      await new Promise((r) => setTimeout(r, 1000))
    }
    const seeded = await fetch(`${base}/__seed`, { method: 'POST', body: readFileSync(join(ROOT, 'worker/db/generated/seed.sql'), 'utf8') })
    console.log('seed', seeded.status)
    const owner = await staff('tickets-owner@example.com', 'OWNER')
    const product = await owner.client.rpc('admin_save_product', { p_payload: { name: 'Moon Ring', slug: 'moon-ring', status: 'ACTIVE', price: 1250, cost_price: 400, track_inventory: true, requires_production: false,
      variants: [{ sku: 'MOON-RING-S7', title: 'Silver / 7', initial_stock: 10 }] } })
    const vid = (await call('GET', `/rest/v1/product_variants?product_id=eq.${product.data?.id}&select=id`)).body?.[0]?.id
    const place = async (name, phone, key) => fetch(`${base}/functions/v1/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}`, 'x-merchant-id': M1 },
      body: JSON.stringify({ action: 'place', customer: { full_name: name, phone }, shipping: { address: 'House 9, Road 2, Mirpur 10', district: 'Dhaka' }, items: [{ variant_id: vid, quantity: 1 }], payment_method: 'COD', idempotency_key: key }) })
    await place('Nadia Rahman', '01711000701', 'tickets-shot-000001')
    const order = (await call('GET', `/rest/v1/orders?merchant_id=eq.${M1}&select=id&order=created_at.desc&limit=1`)).body?.[0]
    await call('PATCH', `/rest/v1/order_items?order_id=eq.${order.id}`, { body: { image_url: ring('#e8d9f1', '#fff') } })
    const ch = await rpc('inbox_channel_save', { p: { platform: 'FACEBOOK', external_id: '5551234', name: 'Sample Jewellery' }, p_actor: null })
    const channel = Array.isArray(ch.body) ? ch.body[0].id : ch.body.id
    const ago = (m) => new Date(Date.now() - m * 60000).toISOString()
    const says = async (thread, name, body, minutes, attachments = []) => (await rpc('inbox_ingest', { p: { channel_id: channel, kind: 'MESSAGE', thread_key: thread,
      customer: { external_id: thread, name }, message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, attachments, created_at: ago(minutes) } } })).body
    // 1: a broken ring, with photos, the order, the number and what they want.
    const a1 = await says('psid-1', 'Nadia Rahman', 'Apu ring ta bhanga ashche, stone ta khule geche', 50)
    const a2 = await says('psid-1', 'Nadia Rahman', null, 48, [{ type: 'image', url: broken }])
    const a3 = await says('psid-1', 'Nadia Rahman', 'Ei je box er chobi', 47, [{ type: 'image', url: box }])
    await says('psid-1', 'Nadia Rahman', '01711000701, notun ring chai size 7', 45)
    const t1 = (await rpc('ai_create_ticket', { p_conversation: a1.conversation_id, p_kind: 'DAMAGED', p_summary: 'The Moon Ring arrived broken: the stone came off.', p_order_number: null,
      p_details: { wants: 'REPLACEMENT', wants_note: 'A new ring in size 7', phone: '01711000701', product: 'Moon Ring (Silver / 7)', photo_message_ids: [a2.message_id, a3.message_id] } })).body
    await call('PATCH', `/rest/v1/inbox_tickets?id=eq.${t1.id}`, { body: { order_id: order.id } })
    // 2: a late parcel, in progress.
    const b = await says('psid-2', 'Tanvir Hasan', 'Parcel ekhono pai nai, 6 din hoye gelo', 300)
    const t2 = (await rpc('ai_create_ticket', { p_conversation: b.conversation_id, p_kind: 'DELIVERY', p_summary: 'The parcel has not arrived after 6 days.', p_order_number: null, p_details: { wants: 'INFO', phone: '01811000432' } })).body
    await owner.client.rpc('inbox_ticket_update', { p_id: t2.id, p: { status: 'IN_PROGRESS', assigned_to: owner.id } })
    // 3: a return, on hold.
    const c = await says('psid-3', 'Sharmin Akter', 'Size ta boro hoye geche, return korte chai', 900, [{ type: 'image', url: ring('#bfe3d0') }])
    const t3 = (await rpc('ai_create_ticket', { p_conversation: c.conversation_id, p_kind: 'RETURN_REFUND', p_summary: 'The bracelet is too big. They want to return it.', p_order_number: null, p_details: { wants: 'RETURN', phone: '01911000218' } })).body
    await owner.client.rpc('inbox_ticket_update', { p_id: t3.id, p: { status: 'ON_HOLD', hold_reason: 'Waiting for the parcel to come back' } })
    // 4: a wrong colour, fixed.
    const d = await says('psid-4', 'Farhana Islam', 'Gold chaisilam, silver pathaise', 2000)
    const t4 = (await rpc('ai_create_ticket', { p_conversation: d.conversation_id, p_kind: 'WRONG_ITEM', p_summary: 'Ordered gold, received silver.', p_order_number: null, p_details: { wants: 'EXCHANGE', phone: '01611000990' } })).body
    await owner.client.rpc('inbox_ticket_update', { p_id: t4.id, p: { status: 'RESOLVED', resolution: 'Sent the gold one; the rider took the silver one back.' } })
    console.log('tickets', [t1, t2, t3, t4].map((t) => t?.number))

    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    const shoot = async (name, url, viewport, opts = {}) => {
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 })
      const page = await ctx.newPage()
      await page.goto(`${base}/admin/login`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await page.evaluate(([k, s]) => { localStorage.setItem(k, s); localStorage.setItem('admin-whats-new-seen', '9999-12-31'); localStorage.setItem('admin-major-update-seen', '9999-12-31|seen') },
        [`sb-${new URL(base).hostname.split('.')[0]}-auth-token`, JSON.stringify(owner.session)])
      await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await page.waitForSelector(opts.wait ?? '[data-testid=ticket-list]', { timeout: 45000 }).catch((e) => console.log('wait', name, e.message))
      await page.waitForTimeout(1500)
      if (opts.act) await opts.act(page)
      await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: !!opts.full })
      console.log('shot', name, await page.evaluate(() => document.body.innerText.slice(0, 120).replace(/\s+/g, ' ')))
      await ctx.close()
    }
    await shoot('1-computer-ticket', `/admin/tickets?t=${t1.id}`, { width: 1440, height: 1000 }, { wait: '[data-testid=ticket-detail]', full: true })
    await shoot('2-computer-hold', `/admin/tickets?t=${t1.id}`, { width: 1440, height: 900 }, { wait: '[data-testid=ticket-detail]',
      act: async (p) => { await p.click('[data-testid=ticket-hold]'); await p.waitForTimeout(600) } })
    await shoot('3-computer-rules', '/admin/tickets?tab=rules', { width: 1440, height: 900 }, { wait: '[data-testid=ticket-rules]' })
    await shoot('4-phone-list', '/admin/tickets?status=ALL', { width: 390, height: 844 })
    await shoot('5-phone-ticket', `/admin/tickets?t=${t1.id}`, { width: 390, height: 844 }, { wait: '[data-testid=ticket-detail]', full: true })
    await shoot('6-ai-messaging', `/admin/ai/tickets?t=${t3.id}`, { width: 1440, height: 900 }, { wait: '[data-testid=ticket-detail]' })
  } catch (e) {
    console.log('ERROR', e)
    console.log(devLog.slice(-3000))
  } finally {
    await browser?.close()
    dev.kill()
  }
})()
