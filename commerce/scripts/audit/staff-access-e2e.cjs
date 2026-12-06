// Staff access and sign-in (6 Dec 2026): an employee the owner gives access to reaches their dashboard without a
// reload or a second activation. Regression for the bugs found that day, through the owner's Team page and the
// employee's own browser, against the real Worker (site + backend functions + Cloudflare database) on this machine.
// Never deployed; no outside service is called. Clerk cannot be reached here, so the employee's sign-in does what
// clerk-auth does once Clerk has checked the person: refused while the login is switched off (banned), otherwise a
// one-time token the browser turns into a session.
//
//   1. Someone signed in before being added waits on "No access to a business yet"; once the owner adds them the open
//      page goes on to the dashboard by itself (it used to stay there until a reload).
//   2. A role change shows in an open tab when it comes back into view (it used to need a reload).
//   3. Deactivated: the open tab loses access (it used to keep working until a reload).
//   4. Deactivated, then given access again with "Add staff member": they can sign in (the old ban stayed: "This
//      sign-in is switched off" until Deactivate + Reactivate).
//   5. Deleted, then added again: the same.
//   6. The access check fails: "We couldn't check your access" with Try again, which works once the network is back
//      (it used to say "No business on this account yet").
//
// Run (from commerce/):
//   VITE_CLERK_PUBLISHABLE_KEY= VITE_DATABASE_BACKEND=cloudflare VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY=sb_publishable_e2e \
//     npx vite build --mode cloudflare --outDir scripts/audit/dist --emptyOutDir
//   node scripts/audit/staff-access-e2e.cjs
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
const persist = mkdtempSync(join(tmpdir(), 'audit-staff-access-'))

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
async function call(method, path, { body, key = SERVICE, token } = {}) {
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${token ?? key}`, 'x-merchant-id': M1 }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { status: res.status, body: json }
}
const rpc = (fn, body) => call('POST', `/rest/v1/rpc/${fn}`, { body })

/** A one-time token turned into a session, as the browser does after clerk-auth. */
async function verifySession(email) {
  const server = createClient(base, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await server.auth.admin.generateLink({ type: 'magiclink', email })
  if (link.error) return { error: link.error.message }
  const client = createClient(base, ANON, { auth: { persistSession: false, autoRefreshToken: false } })
  const opened = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data?.properties?.hashed_token })
  return opened.data?.session ? { session: opened.data.session } : { error: opened.error?.message ?? 'no session' }
}
/** clerk-auth's "session" step: the login of that e-mail (made on first use), refused while it is switched off. */
async function signIn(email) {
  const id = (await rpc('find_auth_user_id', { p_email: email })).body
  let user = typeof id === 'string' ? (await call('GET', `/auth/v1/admin/users/${id}`)).body : null
  const clerkId = `user_${email.split('@')[0].replace(/[^a-z0-9]/gi, '')}`
  if (!user) {
    user = (await call('POST', '/auth/v1/admin/users', { body: { email, email_confirm: true, app_metadata: { clerk_user_id: clerkId } } })).body
  } else {
    if (user.banned_until && Date.parse(user.banned_until) > Date.now()) return { error: 'ACCOUNT_DISABLED: This sign-in is switched off' }
    if (!user.email_confirmed_at || user.app_metadata?.clerk_user_id !== clerkId) {
      await call('PUT', `/auth/v1/admin/users/${user.id}`, { body: { email_confirm: true, app_metadata: { ...(user.app_metadata ?? {}), clerk_user_id: clerkId } } })
    }
  }
  return verifySession(email)
}
async function banned(email) {
  const id = (await rpc('find_auth_user_id', { p_email: email })).body
  const user = typeof id === 'string' ? (await call('GET', `/auth/v1/admin/users/${id}`)).body : null
  return Boolean(user?.banned_until && Date.parse(user.banned_until) > Date.now())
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
    const owner = await call('POST', '/auth/v1/admin/users', { body: { email: 'access-owner@example.com', email_confirm: true, user_metadata: { full_name: 'Rakib Khan' }, app_metadata: { clerk_user_id: 'user_accessowner' } } })
    await rpc('admin_set_user_role', { p_user_id: owner.body?.id, p_role_code: 'OWNER', p_is_active: true })
    const ownerSession = (await verifySession('access-owner@example.com')).session
    step('owner signed in', Boolean(ownerSession))

    browser = await chromium.launch()
    const key = `sb-${new URL(base).hostname.split('.')[0]}-auth-token`
    const open = async (session, path, route) => {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } })
      const page = await ctx.newPage()
      page.on('dialog', (d) => void d.accept())
      if (route) await page.route('**/rest/v1/rpc/get_my_access', route)
      await page.goto(`${base}/robots.txt`)
      await page.evaluate(([k, s]) => {
        if (s) localStorage.setItem(k, s)
        localStorage.setItem('admin-whats-new-seen', '9999-12-31'); localStorage.setItem('install-guide-seen', '1'); localStorage.setItem('admin-major-update-seen', '9999-12-31|x')
      }, [key, session ? JSON.stringify(session) : null])
      await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      return { ctx, page }
    }
    const text = (page) => page.evaluate(() => document.body?.innerText ?? '').catch(() => '')
    const until = async (page, test, ms) => {
      for (let waited = 0; waited < ms; waited += 500) {
        if (await test(page)) return true
        await page.waitForTimeout(500)
      }
      return false
    }
    const onDashboard = async (page) => /Your day|Figures for /.test(await text(page))
    const waiting = async (page) => /No access to a business yet/.test(await text(page))
    const hasLink = (name) => async (page) => (await page.locator('a').allInnerTexts().catch(() => [])).map((t) => t.trim()).includes(name)

    // The owner's Team page.
    const team = await open(ownerSession, '/admin/users')
    const op = team.page
    await op.getByRole('button', { name: /Add staff member/ }).waitFor({ timeout: 30000 })
    const row = (email) => op.locator('tr', { hasText: email })
    const add = async (email, name, roleName) => {
      await op.getByRole('button', { name: /Add staff member/ }).click()
      await op.locator('#inv-email').fill(email)
      await op.locator('#inv-name').fill(name)
      const dialog = op.getByRole('dialog')
      await dialog.getByRole('combobox').first().click()
      await op.getByRole('option', { name: roleName, exact: true }).click()
      await dialog.getByRole('button', { name: /Send invitation|Create account/ }).click()
      await op.waitForTimeout(1500)
      await op.keyboard.press('Escape').catch(() => {})
      await op.waitForTimeout(500)
    }
    const press = async (email, button) => { await row(email).getByRole('button', { name: button }).click(); await op.waitForTimeout(1500) }

    // 1. Waiting on "No access to a business yet", then added.
    {
      const email = 'access-waiting@example.com'
      const signed = await signIn(email)
      const tab = await open(signed.session, '/admin')
      step('1. signed in before being added: "No access to a business yet"', await until(tab.page, waiting, 15000), await text(tab.page))
      await add(email, 'Arif Rahman', 'Moderator')
      step('1. once added, the open page goes on to the dashboard (no reload)', await until(tab.page, onDashboard, 30000), (await text(tab.page)).slice(0, 300))
      await tab.ctx.close()
      await press(email, /Deactivate/)
    }

    // 2. A role change, then the tab comes back into view.
    {
      const email = 'access-role@example.com'
      await add(email, 'Sadia Karim', 'Moderator')
      const tab = await open((await signIn(email)).session, '/admin')
      await until(tab.page, onDashboard, 15000)
      step('2. Moderator: no Approved Orders in the menu', !(await hasLink('Approved Orders')(tab.page)))
      await row(email).getByRole('combobox').click()
      await op.getByRole('option', { name: 'Manager', exact: true }).click()
      await op.waitForTimeout(1500)
      await tab.page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      step('2. made Manager: the open tab shows Approved Orders when it comes back into view', await until(tab.page, hasLink('Approved Orders'), 8000))
      await tab.ctx.close()
      await press(email, /Deactivate/)
    }

    // 3. Deactivated while working.
    {
      const email = 'access-off@example.com'
      await add(email, 'Tanvir Ahmed', 'Moderator')
      const tab = await open((await signIn(email)).session, '/admin')
      await until(tab.page, onDashboard, 15000)
      await press(email, /Deactivate/)
      await tab.page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
      step('3. deactivated: the open tab loses access', await until(tab.page, waiting, 15000), (await text(tab.page)).slice(0, 300))
      step('3. deactivated: signing in is refused', Boolean((await signIn(email)).error))
      await tab.ctx.close()
    }

    // 4. Deactivated, then "Add staff member" again.
    {
      const email = 'access-again@example.com'
      await add(email, 'Mitu Rahman', 'Moderator')
      await press(email, /Deactivate/)
      await add(email, 'Mitu Rahman', 'Moderator')
      step('4. added again after Deactivate: the sign-in is not switched off', !(await banned(email)))
      const signed = await signIn(email)
      step('4. added again after Deactivate: signs in', Boolean(signed.session), signed.error)
      if (signed.session) {
        const tab = await open(signed.session, '/admin')
        step('4. added again after Deactivate: reaches the dashboard', await until(tab.page, onDashboard, 15000))
        await tab.ctx.close()
      }
      await press(email, /Deactivate/)
    }

    // 5. Deleted, then added again.
    {
      const email = 'access-back@example.com'
      await add(email, 'Fahim Reza', 'Moderator')
      await press(email, /Deactivate/)
      await press(email, /Delete/)
      await add(email, 'Fahim Reza', 'Moderator')
      const signed = await signIn(email)
      step('5. added again after Delete: listed active and signs in', (await row(email).innerText().catch(() => '')).includes('active') && Boolean(signed.session), signed.error)
      await press(email, /Deactivate/)
    }

    // 6. The access check fails, then the network comes back.
    {
      const email = 'access-net@example.com'
      await add(email, 'Lamia Haque', 'Moderator')
      let failing = true
      const tab = await open((await signIn(email)).session, '/admin', (route) => (failing ? route.abort('failed') : route.continue()))
      const shown = await until(tab.page, async (p) => /couldn.t check your access/i.test(await text(p)), 20000)
      step('6. access check fails: "We couldn\'t check your access" with Try again', shown && (await tab.page.getByRole('button', { name: /Try again/ }).count()) > 0, (await text(tab.page)).slice(0, 300))
      failing = false
      if (shown) await tab.page.getByRole('button', { name: /Try again/ }).click()
      step('6. Try again once the network is back: the dashboard', await until(tab.page, onDashboard, 15000))
      await tab.ctx.close()
      await press(email, /Deactivate/)
    }
    await team.ctx.close()
  } catch (e) {
    step('run finished without an exception', false, e && e.stack)
  } finally {
    await browser?.close()
    dev.kill('SIGTERM')
    writeFileSync(join(S, 'staff-access-results.json'), JSON.stringify(results, null, 2))
    writeFileSync(join(S, 'staff-access-dev.log'), devLog.slice(-30000))
    const failedN = results.filter((r) => !r.ok).length
    console.log(`\n${results.length - failedN}/${results.length} passed`)
    process.exit(failedN ? 1 : 0)
  }
})()
