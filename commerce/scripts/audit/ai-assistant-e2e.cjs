// The AI assistant end to end on this machine: Super Admin saves the Gemini key (checked with Gemini first), a
// store turns the assistant on for its Messenger Page, Instagram account and WhatsApp number (no approval to wait for),
// and customers write through signed Meta webhooks: a ring photo, "etar price koto?", "silver ta nibo", their details,
// "ji confirm" (one order, the real number in the reply; Meta's retry and a second "ji" make nothing), a look-alike
// necklace (both shown, the customer asked to choose), a Bangla voice note on WhatsApp asking for an order (tracking
// link), a change to a printed order (locked) and to an unprinted one (changed after a yes). The team takes over and
// hands back; a staff reply pauses the assistant. AI Management (6 Dec 2026): the connected Shopify store's sizes and
// stock ("Is this ring available in size 7?" stays Active; Shopify selling the last one changes the next answer), the
// confirmed order as one order request (resolved when the team approves it), "My ring arrived damaged" straight to
// Tickets (and a Banglish report the model missed, caught by the problem check), an unanswered question (only the
// store's handoff message, once; Unreplied; still awaiting; no second message; a moderator takes over and replies in
// the same thread), teaching that reply as an approved answer, and the next customer answered from it. Then pictures.
//
// Gemini and Meta are stand-ins on this machine (a scripted model: it tests the plumbing and the rules, not the real
// model's Bangla); nothing is sent to anyone. Same local Worker as admin-pages-e2e.cjs. Never deployed.
//
// Run (from commerce/):
//   VITE_CLERK_PUBLISHABLE_KEY= VITE_DATABASE_BACKEND=cloudflare VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY=sb_publishable_e2e \
//     npx vite build --mode cloudflare --outDir scripts/audit/dist --emptyOutDir
//   node scripts/audit/ai-assistant-e2e.cjs
// Needs Chromium and worker/db/generated/seed.sql (npm run db:seed).
const { spawn } = require('node:child_process')
const http = require('node:http')
const { createHash, createHmac, randomBytes } = require('node:crypto')
const { readFileSync, writeFileSync, mkdtempSync, mkdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createClient } = require(join(__dirname, '../../node_modules/@supabase/supabase-js'))
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

const ROOT = join(__dirname, '../..')
const S = __dirname
const OUT = process.env.OUT || join(S, 'ai-shots')
const DSF = Number(process.env.DSF || 2)
const port = 8000 + Math.floor(Math.random() * 900)
const fakePort = port + 1000
const base = `http://127.0.0.1:${port}`
const fake = `http://127.0.0.1:${fakePort}`
const SERVICE = 'e2e-service-key-not-a-secret'
const ANON = 'sb_publishable_e2e'
const M1 = '00000000-0000-4000-8000-000000000001'
// Test-only values for this local run.
const META = { app_id: '1000000000', app_secret: 'meta-app-secret-test', login_config_id: '2000000000', verify_token: 'meta-verify-token-test' }
const GEMINI_KEY = 'AIzaLocalStandInKeyOnly0000000000000'
const OPENAI_KEY = 'sk-proj-LocalStandInKeyOnly000000000000000000'
const PAGE = '1111111111'
const IG = '2222222222'
const WA_PHONE = '3333333333'
const WABA = '4444444444'
const persist = mkdtempSync(join(tmpdir(), 'audit-ai-'))
mkdirSync(OUT, { recursive: true })

const results = []
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail: String(detail).slice(0, 900) })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${String(detail).slice(0, 900)}`}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ------------------------------------------------------------------ pictures (drawn, saved next to the built site)
const svg = (bg, body, w = 480, h = 480) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 120 120"><rect width="120" height="120" fill="${bg}"/>${body}</svg>`
const ring = (metal, shine) => `<ellipse cx="60" cy="98" rx="30" ry="5" fill="#000" opacity=".08"/><circle cx="60" cy="68" r="25" stroke="${metal}" stroke-width="7" fill="none"/><circle cx="60" cy="68" r="25" stroke="${shine}" stroke-width="1.6" fill="none" stroke-dasharray="14 60" stroke-dashoffset="8"/><path d="M52 42 L60 31 L68 42 L60 48Z" fill="#9b2b2b"/><path d="M56 40 L60 34 L62 39Z" fill="#e8a0a0"/>`
const clover = (stone, chain) => `<path d="M22 18 Q60 62 98 18" stroke="${chain}" stroke-width="1.6" fill="none"/><g transform="translate(60 74)"><g fill="${stone}" stroke="${chain}" stroke-width="1.6"><circle cx="-10" cy="-10" r="10"/><circle cx="10" cy="-10" r="10"/><circle cx="-10" cy="10" r="10"/><circle cx="10" cy="10" r="10"/></g><circle r="2.6" fill="${chain}"/></g>`
const cuff = (c) => `<path d="M28 76 a32 24 0 1 1 64 0" stroke="${c}" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M34 70 a26 18 0 0 1 30 -26" stroke="#fff" stroke-width="1.5" fill="none" opacity=".6"/>`
const chain = (c) => `<path d="M22 22 Q60 100 98 22" stroke="${c}" stroke-width="2.4" stroke-dasharray="3 2" fill="none"/><path d="M60 70 l3 6 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1Z" fill="${c}"/>`
const studs = (c) => `<g fill="${c}"><path d="M40 50 q8 -18 16 0 q-8 18 -16 0Z"/><path d="M64 50 q8 -18 16 0 q-8 18 -16 0Z"/></g><g stroke="#8a6d2c" stroke-width="1"><path d="M48 40 v20"/><path d="M72 40 v20"/></g>`
const IMAGES = [
  ['ring-silver', svg('#ecedf0', ring('#b9bec7', '#ffffff'))],
  ['ring-gold', svg('#f4ecdc', ring('#c9a24a', '#f7e3a6'))],
  ['clover-black', svg('#efe6da', clover('#1d1d1f', '#c9a24a'))],
  ['clover-onyx', svg('#ebe5dc', clover('#2b2f36', '#c9a24a'))],
  ['cuff-silver', svg('#e6e8ec', cuff('#a7adb7'))],
  ['chain-silver', svg('#e3e4e4', chain('#8e9198'))],
  ['studs-gold', svg('#f3ead7', studs('#c9a24a'))],
  // What customers send: a photo of the ring on a table, and a screenshot of the necklace from someone's post.
  ['customer-ring', svg('#8a7a68', `<rect x="0" y="80" width="120" height="40" fill="#6f604f"/>${ring('#c3c7cf', '#fff')}`), 'ring'],
  ['customer-clover', svg('#ffffff', `<rect width="120" height="14" fill="#1877f2"/><circle cx="8" cy="7" r="4" fill="#fff"/><rect x="16" y="5" width="34" height="4" rx="2" fill="#fff" opacity=".8"/><g transform="translate(0 8)">${clover('#202124', '#c9a24a')}</g><rect x="8" y="108" width="60" height="4" rx="2" fill="#ccd0d5"/>`), 'clover'],
]
const media = (name) => `${base}/media/ai-e2e/${name}.png`

async function drawPictures() {
  const dir = join(S, 'dist/media/ai-e2e')
  mkdirSync(dir, { recursive: true })
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 480, height: 480 } })
  for (const [name, markup, label] of IMAGES) {
    await page.setContent(`<html><body style="margin:0">${markup}</body></html>`)
    const png = await page.locator('svg').screenshot({ type: 'png' })
    // The stand-in model reads what a customer photo shows from a note after the picture's end (viewers ignore it).
    writeFileSync(join(dir, `${name}.png`), label ? Buffer.concat([png, Buffer.from(`FAKE-LABEL:${label}`)]) : png)
  }
  await browser.close()
}

// ------------------------------------------------------------------ the stand-in Gemini and Meta Graph API
const seen = { gemini: [], openai: [], sends: [], signatureEchoed: false, keyChecks: 0, openaiKeyChecks: 0 }
// WhatsApp voice notes: what they "say" rides inside the bytes, read back by the stand-in transcription.
const VOICE = {
  7000000001: Buffer.concat([Buffer.from('OggS\u0000fake-opus\u0000'), Buffer.from('TRANSCRIPT:আমার অর্ডারটা কোথায় আছে? কবে পাবো?', 'utf8')]),
}
const PROFILES = {
  9001: { first_name: 'Nusrat', last_name: 'Jahan' }, 9002: { first_name: 'Karim', last_name: 'Mia' }, 9003: { first_name: 'Farhana', last_name: 'Rahman' },
  9004: { first_name: 'Tania', last_name: 'Akter' }, 9005: { first_name: 'Sadia', last_name: 'Islam' }, 9006: { first_name: 'Mehedi', last_name: 'Hasan' },
  9007: { first_name: 'Rumana', last_name: 'Chowdhury' }, 9008: { first_name: 'Nabila', last_name: 'Haque' }, 9009: { first_name: 'Shirin', last_name: 'Akter' },
}
const HANDOFF = 'Someone from our team will get back to you as soon as possible.'
let counter = 0

function labelOf(b64) {
  const s = Buffer.from(b64, 'base64').toString('latin1')
  return /FAKE-LABEL:([a-z]+)/.exec(s)?.[1] ?? null
}
const json = (v) => [{ text: JSON.stringify(v) }]
const textOf = (c) => (c?.parts ?? []).filter((p) => typeof p.text === 'string').map((p) => p.text).join(' ')

function fakeGemini(body) {
  const first = body.contents?.[0]
  // A voice note to text.
  if (!body.systemInstruction && /^This is a voice note/.test(textOf(first))) {
    const data = Buffer.from(first.parts.find((p) => p.inlineData).inlineData.data, 'base64')
    const at = data.indexOf('TRANSCRIPT:')
    return [{ text: at >= 0 ? data.subarray(at + 11).toString('utf8') : '[?]' }]
  }
  // Photo against products (JSON).
  if (body.generationConfig?.responseMimeType === 'application/json') {
    const parts = first.parts
    const photo = parts[parts.findIndex((p) => p.text === 'Customer photo:') + 1]
    const label = photo?.inlineData ? labelOf(photo.inlineData.data) : null
    const products = parts.map((p) => /^Product (\d+): (.*)$/.exec(p.text ?? '')).filter(Boolean).map((m) => ({ n: Number(m[1]), name: m[2] }))
    const find = (re) => products.find((p) => re.test(p.name))
    if (label === 'ring') {
      const p = find(/Ancient Ring/)
      return json({ description: 'A silver ring with a small red stone', matches: p ? [{ product: p.n, confidence: 0.91, why: 'same band and red stone' }] : [] })
    }
    if (label === 'clover') {
      const a = find(/Clover Necklace Black/)
      const b = find(/Clover Necklace Onyx/)
      return json({ description: 'A dark four leaf clover pendant on a gold chain', matches: [a && { product: a.n, confidence: 0.64, why: 'black clover, gold chain' }, b && { product: b.n, confidence: 0.58, why: 'same clover, darker stone' }].filter(Boolean) })
    }
    return json({ description: 'Something that is not in the shop', matches: [] })
  }
  // A product photo described for matching (the background job).
  if (!body.systemInstruction) return [{ text: `${/product "([^"]+)"/.exec(textOf(first))?.[1] ?? 'A product'}: the item on a plain background.` }]
  return turn(body)
}

/** A scripted shop assistant: reads the conversation and the tool results like a model would, and calls the tools. */
function turn(body) {
  const system = body.systemInstruction.parts[0].text
  const contents = body.contents
  // The model's earlier tool calls come back with their signature (Gemini needs it).
  if (contents.some((c) => c.role === 'model' && c.parts.some((p) => /^sig-/.test(p.thoughtSignature ?? '')))) seen.signatureEchoed = true
  const lang = /Write this answer in (Bangla script|English|Banglish)/.exec(system)?.[1] ?? 'Banglish'
  const t = (bn, banglish, en) => (lang === 'Bangla script' ? bn : lang === 'English' ? en : banglish)
  let lastUser = -1
  for (let i = contents.length - 1; i >= 0; i--) if (contents[i].role === 'user' && !contents[i].parts.some((p) => p.functionResponse)) { lastUser = i; break }
  const latest = textOf(contents[lastUser])
  const low = latest.toLowerCase()
  const results = contents.slice(lastUser + 1).flatMap((c) => c.parts.filter((p) => p.functionResponse).map((p) => p.functionResponse))
  const last = results[results.length - 1]
  const focus = /Product the conversation is about: (.+?) \(product_id ([0-9a-f-]{36})\)/.exec(system)
  const pendingNew = /An order summary was sent and is waiting/.test(system)
  const pendingChange = /A change to order (\S+) was sent and is waiting/.test(system)
  const allUser = contents.filter((c) => c.role === 'user').map(textOf).join(' \n ').toLowerCase()
  const customerWords = latest.split(/\[m\d+\]\s*/).filter(Boolean).pop()?.trim() ?? latest
  const call = (name, args) => [{ functionCall: { name, args }, thoughtSignature: `sig-${seen.gemini.length}` }]
  const say = (text) => [{ text }]
  const yes = /\b(ji|jee|hae|haan|ok|okay|confirm|yes)\b|হ্যাঁ|জি/.test(low)
  const number = /\b(\d{4})\b/.exec(latest)?.[1]
  const phone = /\b(01[3-9]\d{8})\b/.exec(latest)?.[1]

  if (!last) {
    if (/\(photo\)/.test(latest)) {
      const refs = [...latest.matchAll(/\[(m\d+)\][^[]*\(photo\)/g)].map((m) => m[1])
      return call('match_photo', { message: refs[refs.length - 1] })
    }
    if (/(manush|person|human|refund|complain)/.test(low)) return call('hand_over', { reason: 'The customer asked for a person' })
    if (/pre-?order/.test(low)) return call('search_products', { query: 'moon pendant' })
    // AI Management: a problem report opens a ticket; a size question is checked in the store; a question outside the
    // store's data is handed over, unless the team approved an answer for it.
    if (/(arrived damaged|is damaged|was damaged|broken)/.test(low)) return call('report_problem', { kind: 'DAMAGED', summary: 'The ring arrived damaged' })
    if (/available in size \d+/.test(low)) return call('search_products', { query: 'ring' })
    if (/japan/.test(low)) {
      const taught = /Customer: Do you ship to Japan\?\nReply: (.+)/.exec(system)
      return taught ? say(taught[1]) : call('hand_over', { reason: 'Shipping to Japan is not in the store data or the approved answers' })
    }
    if (/engrave/.test(low)) return call('hand_over', { reason: 'Engraving a name is not in the store data or the approved answers' })
    if (pendingNew && yes) return call('place_order', { confirmation: customerWords })
    if (pendingChange && yes) return call('apply_order_change', { confirmation: customerWords })
    if (/(change|bodlate|bodle|poriborton)/.test(low) && number) {
      const address = latest.split(':').slice(1).join(':').trim()
      return call('prepare_order_change', { order_number: number, ...(address ? { address } : {}) })
    }
    if ((/(order|অর্ডার)/.test(low) || number) && /(kothay|koi|kobe|status|track|khobor|কোথায়|কবে)/.test(low)) {
      return call('find_orders', { ...(number ? { order_number: number } : {}), ...(phone ? { phone } : {}) })
    }
    // A chat from an ad: "price koto?" means the ad's product (found by the ad's words).
    const adTitle = /WHERE THIS CHAT STARTED[\s\S]*?\nTitle: "([^"]+)"/.exec(system)?.[1]
    if (adTitle && !focus && /(price|dam) koto/.test(low)) return call('search_products', { query: adTitle.split(/\s+/).slice(0, 2).join(' ') })
    // The shop's documents: the answer from the passage it was given.
    const passage = /FROM THE SHOP'S DOCUMENTS[^\n]*\nPassage 1 \(([^)]*)\):\n([^\n]+)/.exec(system)
    if (passage && /(return|ferot)/.test(low)) return say(t(`জি: ${passage[2]}`, `Ji apu: ${passage[2]}`, passage[2]))
    if (focus && (/(price|dam|koto|nibo|nebo)/.test(low) || phone)) return call('get_product', { product_id: focus[2] })
    // "price koto?" with no product in the chat: the common-sense rule says ask which one.
    if (/(price|dam) koto/.test(low)) return say(t('কোন প্রোডাক্টের দাম জানতে চান? নাম বা একটা স্ক্রিনশট পাঠান।', 'Kon product er dam jante chan apu? Nam ba ekta screenshot pathan.', 'Which product would you like the price of? Send its name or a screenshot.'))
    if (yes) return call('place_order', { confirmation: customerWords })
    return say(t('জি, বলুন কীভাবে সাহায্য করতে পারি?', 'Ji, bolun kivabe help korte pari?', 'Sure, how can I help?'))
  }

  const r = last.response
  switch (last.name) {
    case 'search_products':
      return r.products?.length ? call('get_product', { product_id: r.products[0].product_id }) : say('Sorry, we do not have that.')
    case 'report_problem':
      return say(t(`দুঃখিত, আংটিটা নষ্ট অবস্থায় পৌঁছেছে। আপনার টিকিট নম্বর ${r.ticket_number}।`, `Dukkhito apu, ring ta nosto obosthay pouchheche. Apnar ticket number ${r.ticket_number}.`,
        `I am sorry your ring arrived damaged. Your ticket number is ${r.ticket_number}.`))
    case 'match_photo': {
      if (!r.matches?.length) return say(t('দুঃখিত, এটা আমাদের কাছে নেই।', 'Dukkito, eta amader kache nei.', 'Sorry, we do not have this one.'))
      if (/More than one/.test(r.advice)) return call('send_product_photos', { product_ids: r.matches.map((m) => m.product_id) })
      return call('get_product', { product_id: r.matches[0].product_id })
    }
    case 'send_product_photos': {
      const names = (results.find((x) => x.name === 'match_photo')?.response.matches ?? []).map((m) => m.name)
      return say(t(`দুটো ডিজাইন প্রায় একই রকম: ${names.join(' আর ')}। আপনি কোনটা চাইছেন?`, `Duita design pray eki rokom: ${names.join(' ar ')}. Apni kon ta chacchen?`, `Two designs look alike: ${names.join(' and ')}. Which one do you mean?`))
    }
    case 'get_product': {
      const p = r
      // A pre-order: only when the shop opened this product to pre-orders and it is out of stock.
      const pre = /pre-?order/.test(low) ? /\.\s*([^.,]+),\s*(01[3-9]\d{8}),\s*(.+)$/.exec(latest.replace(/\[m\d+\]\s*/g, '')) : null
      if (pre && p.pre_order && p.variants.every((v) => !v.in_stock)) {
        return call('request_preorder', { product_id: p.product_id, quantity: 1, customer_name: pre[1].trim(), phone: pre[2], address: pre[3].trim() })
      }
      if (pre) return say(`Sorry, the ${p.name} cannot be pre-ordered.`)
      const sizeAsk = /available in size (\d+)/.exec(low)
      if (sizeAsk) {
        const metalAsk = /\b(gold|silver)\b/.exec(low)?.[1]
        const sameSize = p.variants.filter((v) => v.size === sizeAsk[1])
        const ok = sameSize.filter((v) => v.in_stock && (!metalAsk || (v.color ?? v.title).toLowerCase().includes(metalAsk)))
        const price = (v) => `৳${v.price.toLocaleString('en-IN')}`
        if (ok.length) return say(`Yes, the ${p.name} is available in size ${sizeAsk[1]}: ${ok.map((v) => `${v.color ?? v.title} ${price(v)}`).join(', ')}.`)
        const other = sameSize.filter((v) => v.in_stock)
        return say(`Sorry, the ${p.name}${metalAsk ? ` in ${metalAsk}` : ''} is out of stock in size ${sizeAsk[1]} right now.${other.length ? ` ${other.map((v) => `${v.color ?? v.title} size ${sizeAsk[1]} is available for ${price(v)}`).join('; ')}.` : ''}`)
      }
      const metal = [...allUser.matchAll(/\b(silver|gold)\b/g)].map((m) => m[1]).pop()
      const size = [...allUser.matchAll(/size\s*(\d+)/g)].map((m) => m[1]).pop()
      const pick = p.variants.find((v) => (!metal || (v.color ?? v.title).toLowerCase().includes(metal)) && (!size || v.size === size) && v.in_stock)
      if (phone && pick) {
        const [name] = latest.replace(/\[m\d+\]\s*/g, '').split(',')
        const address = latest.slice(latest.indexOf(phone) + phone.length).replace(/^[\s,]+/, '').trim()
        const coupon = /coupon\s+([a-z0-9_-]{3,32})/i.exec(allUser)?.[1]
        return call('prepare_order', { items: [{ variant_id: pick.variant_id, quantity: 1 }], customer_name: name.trim(), phone, address: address.replace(/,?\s*coupon\s+\S+/i, ''), ...(coupon ? { coupon_code: coupon } : {}) })
      }
      if (/(nibo|nebo)/.test(low) && pick) {
        return say(t(`জি, ${p.name} – ${pick.title} (৳${pick.price})। অর্ডার করতে আপনার নাম, মোবাইল নম্বর আর পুরো ঠিকানা দিন।`,
          `Ji, ${p.name} – ${pick.title} (৳${pick.price.toLocaleString('en-IN')}). Order korte apnar nam, mobile number ar full address din.`,
          `Sure: ${p.name} – ${pick.title} (৳${pick.price.toLocaleString('en-IN')}). To order, please send your name, mobile number and full address.`))
      }
      const groups = {}
      for (const v of p.variants) {
        const k = v.color ?? v.title
        groups[k] ??= { price: v.price, out: [] }
        if (!v.in_stock) groups[k].out.push(v.size)
      }
      const list = Object.entries(groups).map(([k, g]) => `${k} ৳${g.price.toLocaleString('en-IN')}`).join(', ')
      const out = Object.entries(groups).filter(([, g]) => g.out.length).map(([k, g]) => `${k} size ${g.out.join(', ')}`)
      return say(t(`এটা আমাদের ${p.name}: ${list}।${out.length ? ` ${out.join(', ')} এখন স্টকে নেই।` : ''} কোনটা নেবেন?`,
        `Apu, eta amader ${p.name}: ${list}.${out.length ? ` ${out.join(', ')} ekhon stock e nei.` : ''} Kon ta niben?`,
        `This is our ${p.name}: ${list}.${out.length ? ` ${out.join(', ')} is out of stock.` : ''} Which one would you like?`))
    }
    case 'prepare_order':
      if (r.coupon_problem) return say(`Sorry, ${r.coupon_problem}. Coupon chara order korben?`)
      if (r.summary) return say(t('অর্ডারটা কনফার্ম করবেন? "জি" লিখে জানান।', 'Order ta confirm korben? "Ji" likhe janan.', 'Shall I place the order? Reply "yes" to confirm.'))
      return say(t(`দয়া করে দিন: ${(r.missing ?? r.stock_problems ?? []).join(', ')}`, `Please din: ${(r.missing ?? r.stock_problems ?? []).join(', ')}`, `Please send: ${(r.missing ?? r.stock_problems ?? []).join(', ')}`))
    case 'place_order':
      if (r.order_number) return say(t(`ধন্যবাদ! আপনার অর্ডার নম্বর ${r.order_number}।`, `Dhonnobad! Apnar order number ${r.order_number}. Amader team call kore confirm korbe.`, `Thank you! Your order number is ${r.order_number}.`))
      return say(t('অর্ডার করতে আগে সামারিতে "জি" লিখে কনফার্ম করুন।', 'Notun order korte chaile product ta bolun, ami summary pathabo.', 'To order again, tell me the product and I will send a summary.'))
    case 'find_orders': {
      if (!r.found) return say(t('অর্ডার নম্বর আর অর্ডারের মোবাইল নম্বরটা দিন।', 'Order number ar order er mobile number ta din please.', 'Please send the order number and the mobile number used on it.'))
      if (r.found > 1 && !number) return say(t(`আপনার ${r.found}টা অর্ডার পাচ্ছি: ${r.orders.map((o) => o.order_number).join(', ')}। কোনটার কথা জানতে চান?`, `Apnar ${r.found} ta order pacchi: ${r.orders.map((o) => o.order_number).join(', ')}. Kon ta jante chan?`, `I found ${r.found} orders: ${r.orders.map((o) => o.order_number).join(', ')}. Which one?`))
      const o = r.orders[0]
      return say(`${o.status_line}${o.tracking_link && !o.status_line.includes(o.tracking_link) ? ` ${o.tracking_link}` : ''}`)
    }
    case 'prepare_order_change':
      if (r.can_change === false) return say(`${r.reason} ${t('চাইলে আমি টিমকে জানিয়ে দিতে পারি।', 'Chaile ami team ke janiye dite pari.', 'I can pass your request to the team if you like.')}`)
      if (r.summary) return say(t('এই পরিবর্তনটা কনফার্ম করবেন?', 'Ei change ta confirm korben?', 'Shall I make this change?'))
      return say(r.error ?? 'Ki change korte chan?')
    case 'apply_order_change':
      if (r.changed) return say(t(`অর্ডার ${r.order.order_number} আপডেট হয়েছে।`, `Order ${r.order.order_number} update hoyeche. Total ৳${Number(r.order.total).toLocaleString('en-IN')}.`, `Order ${r.order.order_number} is updated.`))
      return say(r.reason ?? r.error ?? 'Change ta kora gelo na.')
    case 'request_preorder':
      if (r.item) return say(t(`জি, ${r.item} প্রি-অর্ডারটা আমাদের টিমের কাছে পাঠিয়েছি। অ্যাডভান্স ${r.advance}, সময় লাগবে ${r.takes}; টিম কনফার্ম করবে।`,
        `Ji apu, ${r.item} er pre-order ta amader team er kache pathiyechi. Advance ${r.advance}, ${r.takes} lagbe; team confirm korbe.`,
        `Your pre-order for ${r.item} is with our team. Advance: ${r.advance}; it takes ${r.takes}. The team will confirm it.`))
      return say(r.error ?? 'Pre-order ta neya gelo na.')
    case 'hand_over':
      return say(t('জি, আমাদের টিমের একজন শীঘ্রই উত্তর দেবেন।', 'Ji, amader team er ekjon shiggiri reply diben.', 'A member of our team will reply shortly.'))
    default:
      return say('Ji.')
  }
}

// The OpenAI stand-in speaks Chat Completions in front of the same scripted model: the request as Gemini would get it,
// and the scripted answer as OpenAI sends it (tool calls with ids).
function chatToGemini(b) {
  const names = {}
  const contents = []
  for (const m of b.messages) {
    if (m.role === 'user') {
      contents.push({ role: 'user', parts: typeof m.content === 'string' ? [{ text: m.content }] : m.content.map((p) => (p.type === 'text' ? { text: p.text }
        : { inlineData: { mimeType: p.image_url.url.slice(5, p.image_url.url.indexOf(';')), data: p.image_url.url.slice(p.image_url.url.indexOf(',') + 1) } })) })
    } else if (m.role === 'assistant') {
      const parts = m.content ? [{ text: m.content }] : []
      for (const c of m.tool_calls ?? []) { names[c.id] = c.function.name; parts.push({ functionCall: { name: c.function.name, args: JSON.parse(c.function.arguments || '{}'), id: c.id } }) }
      contents.push({ role: 'model', parts })
    } else if (m.role === 'tool') {
      const part = { functionResponse: { name: names[m.tool_call_id], response: JSON.parse(m.content), id: m.tool_call_id } }
      const last = contents[contents.length - 1]
      if (last && last.role === 'user' && last.parts.every((x) => x.functionResponse)) last.parts.push(part)
      else contents.push({ role: 'user', parts: [part] })
    }
  }
  const system = b.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n')
  return { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents, ...(b.tools ? { tools: [{ functionDeclarations: b.tools.map((t) => t.function) }] } : {}),
    generationConfig: b.response_format ? { responseMimeType: 'application/json' } : {} }
}
function geminiToChat(parts, size) {
  const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('')
  const calls = parts.filter((p) => p.functionCall).map((p) => ({ id: `call_${++counter}`, type: 'function', function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args ?? {}) } }))
  return { id: `chatcmpl-${counter}`, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: calls.length ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: Math.round(size / 4), completion_tokens: 40 } }
}

const server = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks).toString('utf8')
  const url = new URL(req.url, fake)
  const reply = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type })
    res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body))
  }
  try {
    if (url.pathname.startsWith('/v1beta/models/')) {
      if (req.headers['x-goog-api-key'] !== GEMINI_KEY) return reply(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } })
      if (req.method === 'GET') { seen.keyChecks++; return reply(200, { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' }) }
      const body = JSON.parse(raw)
      const parts = fakeGemini(body)
      seen.gemini.push({ body, parts })
      return reply(200, { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: Math.round(raw.length / 4), candidatesTokenCount: 40 } })
    }
    if (url.pathname.startsWith('/openai/v1/')) {
      if (req.headers.authorization !== `Bearer ${OPENAI_KEY}`) return reply(401, { error: { message: 'Incorrect API key provided: sk-proj-****. You can find your API key at https://platform.openai.com/account/api-keys.', type: 'invalid_request_error', code: 'invalid_api_key' } })
      const path = url.pathname.slice('/openai/v1/'.length)
      if (req.method === 'GET' && path.startsWith('models/')) { seen.openaiKeyChecks++; return reply(200, { id: decodeURIComponent(path.slice('models/'.length)), object: 'model', owned_by: 'openai' }) }
      if (req.method === 'POST' && path === 'chat/completions') {
        const body = JSON.parse(raw)
        const parts = fakeGemini(chatToGemini(body))
        seen.openai.push({ body, parts })
        return reply(200, geminiToChat(parts, raw.length))
      }
      return reply(404, { error: { message: 'not here' } })
    }
    const m = /^\/v[0-9.]+\/(.+)$/.exec(url.pathname)
    if (m) {
      const path = m[1]
      if (req.method === 'POST' && path.endsWith('/messages')) {
        const b = JSON.parse(raw)
        const n = ++counter
        seen.sends.push({ account: path.split('/')[0], to: b.recipient?.id ?? b.to, text: b.message?.text ?? b.text?.body ?? b.image?.caption ?? null,
          image: b.message?.attachment?.payload?.url ?? b.image?.link ?? null, at: Date.now() })
        return reply(200, { recipient_id: b.recipient?.id ?? b.to, message_id: `m_out_${n}`, messaging_product: 'whatsapp', messages: [{ id: `wamid.out.${n}` }] })
      }
      if (req.method === 'GET' && VOICE[path]) return reply(200, { id: path, url: `${fake}/wa-media/${path}`, mime_type: 'audio/ogg; codecs=opus', file_size: VOICE[path].length })
      if (req.method === 'GET') return reply(200, PROFILES[path] ?? { first_name: 'Customer' })
    }
    if (url.pathname.startsWith('/wa-media/')) return reply(200, VOICE[url.pathname.slice('/wa-media/'.length)], 'audio/ogg')
    reply(404, { error: { message: 'not here' } })
  } catch (e) {
    reply(500, { error: { message: String(e) } })
  }
})

// ------------------------------------------------------------------ local Worker helpers
let dev
let devLog = ''
async function call(method, path, { body, key = SERVICE, token, merchant = M1, prefer } = {}) {
  const headers = { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${token ?? key}` }
  if (merchant) headers['x-merchant-id'] = merchant
  if (prefer) headers.Prefer = prefer
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let out = null
  try { out = text ? JSON.parse(text) : null } catch { out = text }
  return { status: res.status, body: out }
}
const rpc = (fn, args, token) => call('POST', `/rest/v1/rpc/${fn}`, { body: args, ...(token ? { token, key: ANON } : {}) })
async function sessionFor(email) {
  const srv = createClient(base, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })
  const link = await srv.auth.admin.generateLink({ type: 'magiclink', email })
  const client = createClient(base, ANON, { auth: { persistSession: false, autoRefreshToken: false } })
  const opened = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data?.properties?.hashed_token })
  return opened.data?.session
}
async function fn(name, body, token) {
  const res = await fetch(`${base}/functions/v1/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${token}`, 'x-merchant-id': M1 }, body: JSON.stringify(body) })
  const text = await res.text()
  let out = null
  try { out = JSON.parse(text) } catch { out = text }
  return { status: res.status, body: out }
}
async function hook(payload) {
  const raw = JSON.stringify(payload)
  const res = await fetch(`${base}/functions/v1/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', META.app_secret).update(raw).digest('hex')}` }, body: raw })
  return res.status
}
const messenger = (psid, mid, message) => ({ object: 'page', entry: [{ id: PAGE, time: Date.now(), messaging: [{ sender: { id: psid }, recipient: { id: PAGE }, timestamp: Date.now(), message: { mid, ...message } }] }] })
const instagram = (igsid, mid, text) => ({ object: 'instagram', entry: [{ id: IG, time: Date.now(), messaging: [{ sender: { id: igsid }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, text } }] }] })
const whatsapp = (from, name, id, msg) => ({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value: {
  messaging_product: 'whatsapp', metadata: { display_phone_number: '8801300000000', phone_number_id: WA_PHONE }, contacts: [{ profile: { name }, wa_id: from }],
  messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] } }] }] })

const conversationOf = async (thread) => (await call('GET', `/rest/v1/inbox_conversations?thread_key=eq.${thread}&select=id`)).body?.[0]?.id
const runsOf = async (conv) => (await call('GET', `/rest/v1/ai_runs?conversation_id=eq.${conv}&select=id,status,reply,error,steps,order_id&order=created_at`)).body ?? []
/** Sends a customer message and waits for the assistant's answer (a new run), returning what went out to that customer. */
async function say(thread, payload, { expectRun = true, wait = 35000 } = {}) {
  const conv0 = await conversationOf(thread)
  const before = conv0 ? (await runsOf(conv0)).length : 0
  const sent0 = seen.sends.length
  const status = await hook(payload)
  let conv = conv0
  let runs = []
  for (let waited = 0; waited < wait; waited += 500) {
    await sleep(500)
    conv ??= await conversationOf(thread)
    if (!conv) continue
    runs = await runsOf(conv)
    if (runs.length > before) break
  }
  if (expectRun) await sleep(600)
  const out = seen.sends.slice(sent0).filter((x) => x.to === thread)
  return { status, conv, run: runs.length > before ? runs[runs.length - 1] : null, out, text: out.map((x) => x.text ?? '').join('\n') }
}

;(async () => {
  let browser
  try {
    await drawPictures()
    await new Promise((r) => server.listen(fakePort, '127.0.0.1', r))
    dev = spawn(join(ROOT, 'node_modules/.bin/wrangler'),
      ['dev', '--local', '--config', join(S, 'wrangler.jsonc'), '--port', String(port), '--ip', '127.0.0.1', '--persist-to', persist,
        '--var', `PLATFORM_URL:${base}`, '--var', `FUNCTIONS_URL:${base}/functions/v1`, '--var', `GEMINI_API_URL:${fake}/v1beta`, '--var', `OPENAI_API_URL:${fake}/openai/v1`, '--var', `META_GRAPH_URL:${fake}`],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
    dev.stdout.on('data', (d) => { devLog += d })
    dev.stderr.on('data', (d) => { devLog += d })
    for (let i = 0; i < 180; i++) {
      try { const r = await fetch(`${base}/rest/v1/nothing`); if (r.status) break } catch { /* not up yet */ }
      await sleep(1000)
    }
    const seeded = await fetch(`${base}/__seed`, { method: 'POST', body: readFileSync(join(ROOT, 'worker/db/generated/seed.sql'), 'utf8') })
    step('schema and reference data load', seeded.status === 200, await seeded.text().catch(() => ''))

    // ---- people: the owner, a Call agent, Super Admin staff
    const mk = async (email, name, role) => {
      const u = await call('POST', '/auth/v1/admin/users', { body: { email, email_confirm: true, user_metadata: { full_name: name }, app_metadata: { clerk_user_id: `user_${email.split('@')[0]}` } } })
      if (role) await rpc('admin_set_user_role', { p_user_id: u.body?.id, p_role_code: role, p_is_active: true })
      return { id: u.body?.id, session: await sessionFor(email) }
    }
    const owner = await mk('rakib@example.com', 'Rakib Khan', 'OWNER')
    const T = owner.session?.access_token
    const pu = await call('POST', '/auth/v1/admin/users', { merchant: null, body: { email: 'platform@example.com', email_confirm: true, user_metadata: { full_name: 'Platform Team' } } })
    const role = (await call('GET', '/rest/v1/platform_roles?code=eq.SUPER_ADMIN&select=id', { merchant: null })).body?.[0]?.id
    await call('POST', '/rest/v1/platform_staff', { merchant: null, body: { user_id: pu.body?.id, email: 'platform@example.com', full_name: 'Platform Team', role_id: role, merchant_scope: 'ALL' } })
    const platform = await sessionFor('platform@example.com')
    step('owner and Super Admin staff signed in', Boolean(T && platform?.access_token))
    await call('PATCH', `/rest/v1/merchants?id=eq.${M1}`, { body: { name: 'Sonar Jewellery' } })

    // ---- catalog: a ring in silver and gold (one size out of stock), two look-alike necklaces, three more
    const products = {}
    const variants = {}
    const PRODUCTS = [
      ['Ancient Ring', 'ring-silver', 1250, [['ANR-S7', 'Silver / 7', 'Silver', '7', 1250, 6], ['ANR-S8', 'Silver / 8', 'Silver', '8', 1250, 4], ['ANR-G7', 'Gold / 7', 'Gold', '7', 1450, 3], ['ANR-G8', 'Gold / 8', 'Gold', '8', 1450, 0]]],
      ['Four Leaf Clover Necklace Black', 'clover-black', 549, [['FLC-BLK', 'Default', null, null, 549, 24]]],
      ['Four Leaf Clover Necklace Onyx', 'clover-onyx', 599, [['FLC-ONX', 'Default', null, null, 599, 10]]],
      ['Irregular C Cuff Bracelet Silver', 'cuff-silver', 799, [['ICC-SLV', 'Default', null, null, 799, 18]]],
      ['Star Chain Silver', 'chain-silver', 820, [['STC-SLV', 'Default', null, null, 820, 30]]],
      ['Leaf Stud Earrings Gold', 'studs-gold', 299, [['LSE-GLD', 'Default', null, null, 299, 40]]],
      ['Moon Pendant Gold', 'chain-silver', 1150, [['MPG-GLD', 'Default', null, null, 1150, 0]]],
    ]
    for (const [name, img, price, vs] of PRODUCTS) {
      const p = await rpc('admin_save_product', { p_payload: { name, slug: name.toLowerCase().replace(/\s+/g, '-'), status: 'ACTIVE', price, cost_price: Math.round(price * 0.4), track_inventory: true, requires_production: false,
        variants: vs.map(([sku, title, color, size, vprice, stock]) => ({ sku, title, color, size, price: vprice, initial_stock: stock })) } }, T)
      products[name] = p.body?.id
      await call('POST', '/rest/v1/product_images', { body: { product_id: p.body?.id, url: media(img), position: 0, is_primary: true } })
      for (const v of (await call('GET', `/rest/v1/product_variants?product_id=eq.${p.body?.id}&select=id,sku`)).body ?? []) variants[v.sku] = v.id
    }
    if (products['Ancient Ring']) await call('POST', '/rest/v1/product_images', { body: { product_id: products['Ancient Ring'], url: media('ring-gold'), position: 1, is_primary: false } })
    step('catalog with pictures (the Moon Pendant sold out)', Object.keys(variants).length === 10, JSON.stringify(variants))

    // ---- orders of the WhatsApp customer: one shipped (Steadfast), one printed while Pending, one never printed
    const courier = (await call('POST', '/rest/v1/couriers', { body: { name: 'Steadfast', provider: 'steadfast', api_enabled: true, is_active: true }, prefer: 'return=representation' })).body?.[0]?.id
    const make = async (sku, qty) => {
      const r = await rpc('admin_create_order', { p_payload: { customer: { full_name: 'Rahim Uddin', phone: '01712345058' }, shipping: { address: 'House 9, Road 2, Mirpur 10, Dhaka', district: 'Dhaka' },
        items: [{ variant_id: variants[sku], quantity: qty }], delivery_method: 'standard', payment_method: 'COD' }, p_confirm: true }, T)
      return typeof r.body === 'string' ? r.body : r.body?.id ?? r.body?.order_id
    }
    const shippedId = await make('STC-SLV', 1)
    for (const to of ['PROCESSING', 'READY_TO_SHIP']) await rpc('transition_order_status', { p_order_id: shippedId, p_to: to }, T)
    const ship = await rpc('assign_courier', { p_order_id: shippedId, p_courier_id: courier, p_tracking_number: 'SF2688101', p_shipping_cost: 70 }, T)
    await rpc('apply_shipment_status', { p_shipment_id: ship.body?.id, p_status: 'PICKED_UP', p_description: 'Picked up from the shop', p_location: 'Mirpur hub', p_occurred_at: null, p_source: 'WEBHOOK', p_raw: null, p_event_key: `PU-${ship.body?.id}` })
    const printedId = await make('ICC-SLV', 1)
    await rpc('mark_labels_printed', { p_order_ids: [printedId] }, T)
    const openId = await make('LSE-GLD', 2)
    const ord = async (id) => (await call('GET', `/rest/v1/orders?id=eq.${id}&select=id,order_number,status,shipping_address,label_print_count,total_amount,delivery_charge`)).body?.[0]
    const [shipped, printed, open] = [await ord(shippedId), await ord(printedId), await ord(openId)]
    step('three orders for the WhatsApp customer (shipped, printed while Pending, never printed)', shipped?.status === 'SHIPPED' && printed?.status === 'CONFIRMED' && printed?.label_print_count > 0 && open?.status === 'CONFIRMED',
      JSON.stringify([shipped, printed, open]))

    // ---- Super Admin: the Meta app and the Gemini key (a wrong key is refused before anything is saved)
    await rpc('platform_secret_store', { p_key: 'meta.inbox_app', p_value: META, p_hint: 'test', p_actor: null })
    const bad = await fn('platform-admin', { action: 'ai_service_save', enabled: true, model: 'gemini-2.5-flash', instagram_approved: false, api_key: 'AIzaWrongKeyWrongKeyWrongKey00' }, platform.access_token)
    const status0 = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('Super Admin: a key Gemini refuses is not saved', bad.status === 422 && /did not accept the API key/.test(JSON.stringify(bad.body)) && status0.body?.has_key === false, JSON.stringify([bad, status0.body]))
    const good = await fn('platform-admin', { action: 'ai_service_save', enabled: true, model: 'gemini-2.5-flash', instagram_approved: false, api_key: GEMINI_KEY }, platform.access_token)
    const status1 = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('Super Admin: the key is checked with Gemini, saved encrypted, shown only as a hint', good.status === 200 && good.body?.tested === true && status1.body?.has_key === true && status1.body?.key_hint === 'AIza…0000'
      && !JSON.stringify(status1.body).includes(GEMINI_KEY), JSON.stringify([good, status1.body]))
    const ownerTry = await fn('platform-admin', { action: 'ai_service_status' }, T)
    step('a store owner cannot read or change the Gemini settings', ownerTry.status === 403 || ownerTry.status === 401, JSON.stringify(ownerTry))

    // ---- the store's channels: a Page, an Instagram account, a WhatsApp number
    const channel = async (p) => {
      const r = await rpc('inbox_channel_save', { p, p_actor: null })
      const id = Array.isArray(r.body) ? r.body[0]?.id : r.body?.id
      await rpc('integration_secret_store', { p_key: `inbox.channel.${id.replace(/-/g, '')}`, p_value: { access_token: `local-token-${p.platform.toLowerCase()}` }, p_hint: 'test', p_actor: null })
      return id
    }
    const fb = await channel({ platform: 'FACEBOOK', external_id: PAGE, name: 'Sonar Jewellery' })
    const ig = await channel({ platform: 'INSTAGRAM', external_id: IG, page_id: PAGE, name: 'Sonar Jewellery', username: 'getfromsonar' })
    const wa = await channel({ platform: 'WHATSAPP', external_id: WA_PHONE, waba_id: WABA, name: 'Sonar Jewellery', display_phone: '+880 1300-000000' })

    const view0 = await rpc('ai_settings_view', {}, T)
    const igRow = view0.body?.channels?.find((c) => c.id === ig)
    step('settings: Gemini connected; Instagram is off until the store turns it on, with no approval to wait for', view0.body?.platform?.ready === true && !!igRow && !('waiting_approval' in igRow)
      && igRow.live === false && !('instagram_approved' in (view0.body?.platform ?? {})), JSON.stringify(view0.body?.channels))
    // ---- the setup (7 Dec 2026): the store answers what the assistant needs to know before it can be turned on
    const early = await rpc('ai_settings_save', { p: { enabled: true, channel_ids: [fb] } }, T)
    step('the assistant cannot be turned on before the setup is finished', early.status >= 400 && /SETUP_NEEDED/.test(JSON.stringify(early.body)), JSON.stringify(early))
    let zonesNow = (await call('GET', '/rest/v1/delivery_zones?select=id,name,charge,estimated_days,is_default&is_active=eq.true&order=sort_order')).body ?? []
    if (!zonesNow.length) {
      await call('POST', '/rest/v1/delivery_zones', { body: [
        { name: 'Inside Dhaka', districts: ['dhaka'], areas: [], charge: 80, return_charge: 60, estimated_days: '1-2', is_default: false, is_active: true, sort_order: 10 },
        { name: 'Around Dhaka', districts: ['gazipur', 'narayanganj', 'munshiganj', 'manikganj'], areas: ['savar', 'keraniganj', 'dhamrai', 'nawabganj', 'dohar'], charge: 110, return_charge: 60, estimated_days: '2-3', is_default: false, is_active: true, sort_order: 20 },
        { name: 'Rest of Bangladesh', districts: [], areas: [], charge: 130, return_charge: 60, estimated_days: '3-5', is_default: true, is_active: true, sort_order: 30 },
      ] })
      zonesNow = (await call('GET', '/rest/v1/delivery_zones?select=id,name,charge,estimated_days,is_default&is_active=eq.true&order=sort_order')).body ?? []
    }
    const SETUP = {
      store_name: 'Sonar Jewellery', sells: 'Gold-plated and silver rings, earrings, necklaces and bracelets for women, ৳300 to ৳2,000.',
      no_delivery: "Saint Martin's Island",
      payment_methods: ['COD', 'BKASH', 'NAGAD'], advance_rule: 'OUTSIDE_DHAKA', advance_note: 'The delivery charge to bKash 01711-000000 (Payment), with your name as reference.',
      return_days: 3, return_conditions: 'Unused, in the box; an unboxing video for a damaged item.', return_pays_damaged: 'SHOP', return_pays_wrong: 'SHOP', return_pays_mind: 'CUSTOMER',
      style_example: 'Ji apu, ei ring ta available. Size bolle ami check kore dicchi.', support_hours: 'Every day, 10 AM to 10 PM',
      open_parcel: 'RIDER', open_parcel_check: 'The product, colour and size, in front of the rider.',
      pickup: true, pickup_address: 'Shop 12, Level 4, Bashundhara City, Dhaka', pickup_hours: '11 AM to 8 PM, closed Tuesday', pickup_note: 'Message us before coming.',
      preorder: 'SOME', preorder_advance: '50% by bKash', preorder_days: '15 to 20 days',
    }
    const half = await rpc('ai_setup_save', { p: { knowledge: { sells: SETUP.sells }, step: 2 } }, T)
    step('the setup says what is still needed', half.status === 200 && JSON.stringify(half.body?.missing) === JSON.stringify(['Payment methods', 'Returns and exchanges']), JSON.stringify(half.body?.missing ?? half.body))
    await rpc('ai_setup_save', { p: { knowledge: SETUP, settings: { reply_language: 'AUTO', handover_notes: 'Wholesale orders, more than 5 pieces, custom designs.' },
      preorder_products: [products['Moon Pendant Gold']], step: 11 } }, T)
    for (const [q, a] of [['Delivery koto din lage?', 'Dhakar moddhe 1-2 din, Dhakar baire 3-5 din lage apu.'], ['Cash on delivery ache?', 'Ji apu, sara Bangladesh e cash on delivery ache. Dhakar baire delivery charge ta agey bKash e pathate hobe.']]) {
      await rpc('ai_example_save', { p: { customer_text: q, reply_text: a, note: 'From the setup', source: 'MANUAL' } }, T)
    }
    const done = await rpc('ai_setup_save', { p: { finish: true } }, T)
    step('the setup is finished: answers, delivery areas, common questions; orders are taken in the chat', done.status === 200 && !!done.body?.done_at && done.body?.missing?.length === 0
      && done.body?.knowledge?.open_parcel === 'RIDER' && done.body?.delivery?.zones?.length === zonesNow.length && done.body?.settings?.can_take_orders === true && (done.body?.facts ?? []).length === 0,
      JSON.stringify({ done_at: done.body?.done_at, missing: done.body?.missing, zones: done.body?.delivery?.zones?.length }))
    step('pre-orders: the setup lists the products out of stock now, and the Moon Pendant is open to pre-orders',
      (done.body?.out_of_stock ?? []).some((x) => x.id === products['Moon Pendant Gold']) && !(done.body?.out_of_stock ?? []).some((x) => x.id === products['Star Chain Silver'])
        && JSON.stringify(done.body?.preorder_products) === JSON.stringify([products['Moon Pendant Gold']]), JSON.stringify({ out: done.body?.out_of_stock, picked: done.body?.preorder_products }))
    const on = await rpc('ai_settings_save', { p: { enabled: true, channel_ids: [fb, ig, wa], reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', pause_minutes: 60,
      shop_notes: 'Delivery: 1-2 days inside Dhaka (৳80), 3-5 days outside (৳130). Cash on delivery. Ring sizes 6 to 9; silver is 925 sterling.' } }, T)
    step('assistant on for the Page, the Instagram account and the WhatsApp number', on.status === 200 && on.body?.channels?.filter((c) => c.live).length === 3
      && on.body?.channels?.find((c) => c.id === ig)?.live === true, JSON.stringify(on.body?.channels ?? on.body))
    for (const [c, r] of [['delivery charge koto dhakar baire?', 'Apu, Dhakar baire delivery charge 130 taka, 3-5 diner moddhe pouche jabe.'], ['ring er size ki ki ache?', 'Ring 6 theke 9 size porjonto ache apu. Apnar size jana na thakle ekta suta angule pechiye mape niben.']]) {
      await rpc('ai_example_save', { p: { customer_text: c, reply_text: r } }, T)
    }

    // =========================================================== Messenger: the photo → price → "silver ta nibo" → order
    const A = '9001'
    let r = await say(A, messenger(A, 'm.a1', { attachments: [{ type: 'image', payload: { url: media('customer-ring') } }] }))
    const matchCall = seen.gemini.find((g) => g.body.generationConfig?.responseMimeType === 'application/json')
    step('a ring photo: matched against the shop\'s own product photos, price from the catalog', r.status === 200 && r.run?.status === 'REPLIED' && /Ancient Ring/.test(r.text) && /৳1,250/.test(r.text) && /৳1,450/.test(r.text)
      && r.run.steps.map((s) => s.tool).join(',') === 'match_photo,get_product' && (matchCall?.body.contents[0].parts.filter((p) => p.inlineData).length ?? 0) >= 7,
      JSON.stringify({ status: r.status, run: r.run, text: r.text }))
    step('the out-of-stock size is said honestly', /Gold size 8/.test(r.text), r.text)
    step('the reply is sent in the customer\'s own Messenger thread', r.out.length >= 1 && r.out.every((x) => x.account === PAGE && x.to === A), JSON.stringify(r.out))

    r = await say(A, messenger(A, 'm.a2', { text: 'etar price koto?' }))
    const lastTurn = seen.gemini.filter((g) => g.body.systemInstruction).pop()
    step('"etar price koto?" — remembers which ring', r.run?.status === 'REPLIED' && /Ancient Ring/.test(r.text) && /Product the conversation is about: Ancient Ring/.test(lastTurn?.body.systemInstruction.parts[0].text ?? ''), r.text)
    step('Banglish customer → Banglish reply (Auto)', /Write this answer in Banglish/.test(lastTurn?.body.systemInstruction.parts[0].text ?? '') && /Apu, eta amader/.test(r.text), r.text)

    r = await say(A, messenger(A, 'm.a3', { text: 'silver ta nibo, size 7' }))
    step('"silver ta nibo, size 7" — the right variant, asks for name, mobile and address', r.run?.status === 'REPLIED' && /Silver \/ 7/.test(r.text) && /nam, mobile number ar full address/.test(r.text), r.text)

    r = await say(A, messenger(A, 'm.a4', { text: 'Nusrat Jahan, 01839382035, House 12, Road 5, Shewrapara, Mirpur, Dhaka' }))
    const conv = r.conv
    const pendingRow = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${conv}&select=pending`)).body?.[0]?.pending
    step('details → an itemized summary with the delivery charge and total in taka (sent before any order)', r.run?.status === 'REPLIED' && /Ancient Ring/.test(r.text) && /৳1,250/.test(r.text) && /৳80/.test(r.text) && /৳1,330/.test(r.text)
      && pendingRow?.kind === 'NEW_ORDER' && !!pendingRow?.presented_at && (await call('GET', `/rest/v1/orders?customer_phone=eq.01839382035&select=id`)).body?.length === 0, JSON.stringify({ text: r.text, pendingRow }))
    step('a message with only a name, number and address keeps the conversation in Banglish', /Order ta confirm korben/.test(r.text) && !/Shall I place/.test(r.text), r.text)

    const confirm = messenger(A, 'm.a5', { text: 'ji confirm' })
    r = await say(A, confirm)
    const made = (await call('GET', `/rest/v1/orders?customer_phone=eq.01839382035&select=id,order_number,web_number,status,total_amount,delivery_charge,confirmed_at,idempotency_key`)).body ?? []
    step('"ji confirm" → one order, its real number in the reply', made.length === 1 && r.text.includes(made[0].order_number) && Number(made[0].total_amount) === 1330 && made[0].confirmed_at === null
      && /^ai:/.test(made[0].idempotency_key ?? ''), JSON.stringify({ made, text: r.text }))
    const link = (await call('GET', `/rest/v1/inbox_conversations?id=eq.${conv}&select=linked_order_id`)).body?.[0]?.linked_order_id
    const attribution = (await call('GET', `/rest/v1/order_attributions?order_id=eq.${made[0]?.id}&select=channel,source`)).body?.[0]
    step('the order goes to Web Orders, linked to the chat, source Messenger', !!made[0]?.id && link === made[0].id && attribution?.channel === 'messaging', JSON.stringify({ link, attribution }))
    const reqView = await rpc('ai_conversation_view', { p_conversation: conv }, T)
    step('a confirmed order with every detail is one order request linked to the chat (AI Management → Order requests)',
      reqView.body?.queue === 'ORDER_REQUEST' && reqView.body?.order_request?.id === made[0]?.id && reqView.body?.intent === 'ORDER' && reqView.body?.order_request?.approved === false, JSON.stringify(reqView.body))

    const sentBefore = seen.sends.length
    const runsBefore = (await runsOf(conv)).length
    const again = await hook(confirm)
    await sleep(6000)
    step('Meta delivers the same "ji confirm" again: no second order, no second reply', again === 200 && (await call('GET', `/rest/v1/orders?customer_phone=eq.01839382035&select=id`)).body?.length === 1
      && seen.sends.length === sentBefore && (await runsOf(conv)).length === runsBefore, JSON.stringify({ again, sends: seen.sends.slice(sentBefore) }))
    r = await say(A, messenger(A, 'm.a6', { text: 'ji' }))
    step('a second "ji" in a new message: the summary is used up, still one order', (await call('GET', `/rest/v1/orders?customer_phone=eq.01839382035&select=id`)).body?.length === 1
      && r.run?.steps.some((s) => s.tool === 'place_order' && /no order summary/.test(s.result ?? '')), JSON.stringify(r.run))
    step('tool calls carry Gemini\'s thought signature back', seen.signatureEchoed)

    // =========================================================== Messenger: two look-alike necklaces
    const B = '9002'
    r = await say(B, messenger(B, 'm.b1', { text: 'eta ache?', attachments: [{ type: 'image', payload: { url: media('customer-clover') } }] }))
    const pics = r.out.filter((x) => x.image)
    step('a screenshot like two products: both photos sent, the customer asked which one', r.run?.status === 'REPLIED' && pics.length === 2 && /Clover Necklace Black/.test(r.text) && /Clover Necklace Onyx/.test(r.text) && /kon ta/i.test(r.text)
      && r.out.findIndex((x) => x.image) < r.out.findIndex((x) => /kon ta/i.test(x.text ?? '')), JSON.stringify(r.out))

    // =========================================================== WhatsApp: Bangla voice note → tracking; changes
    const C = '8801712345058'
    r = await say(C, whatsapp(C, 'Rahim Uddin', 'wamid.c1', { type: 'audio', audio: { id: '7000000001', mime_type: 'audio/ogg; codecs=opus', voice: true } }))
    const voiceMsg = (await call('GET', `/rest/v1/inbox_messages?conversation_id=eq.${r.conv}&direction=eq.IN&select=transcript&order=created_at`)).body?.[0]
    if (process.env.DEBUG) {
      console.log('DEBUG clean_phone', JSON.stringify((await rpc('clean_phone', { p_phone: C })).body), JSON.stringify((await rpc('normalize_phone', { p_phone: C, p_country_code: '880' })).body), JSON.stringify((await rpc('phone_country_code', {})).body))
      console.log('DEBUG conv', JSON.stringify((await call('GET', `/rest/v1/inbox_conversations?id=eq.${r.conv}&select=thread_key,customer_phone,channel_id`)).body))
      console.log('DEBUG orders', JSON.stringify((await call('GET', '/rest/v1/orders?select=order_number,customer_phone,merged_into')).body))
      console.log('DEBUG find', JSON.stringify((await rpc('ai_find_orders', { p_conversation: r.conv, p_order_number: null, p_phone: null })).body).slice(0, 800))
      console.log('DEBUG steps', JSON.stringify(r.run?.steps).slice(0, 1500))
    }
    step('a Bangla voice note is understood (kept as text for the team too)', /অর্ডারটা কোথায়/.test(voiceMsg?.transcript ?? ''), JSON.stringify(voiceMsg))
    step('WhatsApp: the sender\'s number proves the orders; several → asks which one', r.run?.status === 'REPLIED' && r.run.steps.some((s) => s.tool === 'find_orders') && [shipped, printed, open].every((o) => r.text.includes(o.order_number)),
      r.text)
    step('a Bangla voice note → reply in Bangla script', /আপনার \d+টা অর্ডার/.test(r.text), r.text)
    r = await say(C, whatsapp(C, 'Rahim Uddin', 'wamid.c2', { type: 'text', text: { body: `${shipped.order_number} er khobor ki?` } }))
    step('tracking: the saved tracking link and the latest status', r.run?.status === 'REPLIED' && /SF2688101/.test(r.text) && /steadfast/i.test(r.text), r.text)
    r = await say(C, whatsapp(C, 'Rahim Uddin', 'wamid.c3', { type: 'text', text: { body: `${printed.order_number} er address change korte chai: House 5, Road 8, Uttara Sector 4, Dhaka` } }))
    step('a printed order is locked, even though it still shows Pending', r.run?.status === 'REPLIED' && /print/i.test(r.text) && (await ord(printedId)).shipping_address === printed.shipping_address, r.text)
    r = await say(C, whatsapp(C, 'Rahim Uddin', 'wamid.c4', { type: 'text', text: { body: `${open.order_number} er address change korte chai: House 5, Road 8, Uttara Sector 4, Dhaka` } }))
    step('an unprinted Pending order: the revised summary first, nothing changed yet', r.run?.status === 'REPLIED' && /Uttara/.test(r.text) && (await ord(openId)).shipping_address === open.shipping_address, r.text)
    r = await say(C, whatsapp(C, 'Rahim Uddin', 'wamid.c5', { type: 'text', text: { body: 'ji thik ache' } }))
    const changed = await ord(openId)
    step('after the customer\'s yes the order changes (address)', /Uttara Sector 4/.test(changed?.shipping_address ?? '') && r.text.includes(open.order_number), JSON.stringify({ changed, text: r.text }))
    const history = (await call('GET', `/rest/v1/order_status_history?order_id=eq.${openId}&select=message&order=created_at.desc&limit=3`)).body
    step('the change is in the order\'s history with the reason', JSON.stringify(history ?? []).includes('AI assistant'), JSON.stringify(history))

    // =========================================================== Instagram: answered like Messenger, no approval to wait for
    r = await say('7001', instagram('7001', 'ig.1', 'price koto apu?'))
    const igPrompt = seen.gemini.filter((g) => g.body.systemInstruction).pop()?.body.systemInstruction.parts[0].text ?? ''
    step('Instagram: the assistant answers in the customer\'s Instagram chat; "price koto?" with no product → it asks which one',
      r.run?.status === 'REPLIED' && r.out.length === 1 && /kon product/i.test(r.text) && /"Price koto\?" or "dam koto\?" without saying which product/.test(igPrompt),
      JSON.stringify({ status: r.run?.status, text: r.text, sent: r.out.length }))

    // =========================================================== the team takes over, replies, hands back
    const take = await rpc('ai_take_over', { p_conversation: conv }, T)
    const humanSends = seen.sends.length
    r = await say(A, messenger(A, 'm.a7', { text: 'apu ekta kotha chilo' }), { wait: 8000 })
    step('taken over: the assistant stays quiet in that chat', take.body?.mode === 'HUMAN' && seen.sends.length === humanSends && !r.run, JSON.stringify({ take: take.body, run: r.run }))
    const back = await rpc('ai_hand_back', { p_conversation: conv }, T)
    const cron = await fetch(`${base}/functions/v1/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` }, body: JSON.stringify({ action: 'ai_cron' }) })
    await sleep(1500)
    const afterBack = (await runsOf(conv)).pop()
    step('handed back: the waiting message is answered by the scheduled run', back.body?.mode === 'AI' && cron.status === 200 && afterBack?.status === 'REPLIED' && seen.sends.length > humanSends, JSON.stringify({ back: back.body, cron: cron.status, afterBack }))
    const staffReply = await fn('inbox', { action: 'send', conversation_id: conv, text: 'Apu, ami Rakib. Apnar order ta ajkei pathiye dibo.' }, T)
    const paused = await rpc('ai_conversation_view', { p_conversation: conv }, T)
    step('a team member\'s reply pauses the assistant (1 hour)', staffReply.status === 200 && !!paused.body?.paused_until && paused.body?.paused_by_name === 'Rakib Khan', JSON.stringify({ staffReply, paused: paused.body }))

    const view = await rpc('ai_settings_view', {}, T)
    step('settings page figures: replies, orders and hand-overs in 7 days', view.body?.activity?.replies >= 8 && view.body?.activity?.orders === 1, JSON.stringify(view.body?.activity))
    const args = JSON.stringify(((await call('GET', '/rest/v1/ai_runs?select=steps')).body ?? []).map((x) => (x.steps ?? []).map((st) => st.args)))
    step('no phone number or address in the run log\'s tool arguments', !/01839382035|House 12/.test(args), args.slice(0, 600))

    // =========================================================== AI Management: the store's catalog, the three examples, an unanswered question
    const moderator = await mk('mitu@example.com', 'Mitu Akter', 'MODERATOR')
    const MT = moderator.session?.access_token
    // The connected Shopify store keeps the stock (Fullfilio does not send it): the assistant reads the store's own count and option names.
    const store = (await call('POST', '/rest/v1/sales_channels', { body: { platform: 'SHOPIFY', name: 'Sonar Jewellery', shop_domain: 'sonar-e2e.myshopify.com', status: 'CONNECTED',
      settings: { inventory_sync: false, location_id: 'loc-1', import_orders: true } }, prefer: 'return=representation' })).body?.[0]?.id
    for (const [sku, metal, size, qty] of [['ANR-S7', 'Silver', '7', 6], ['ANR-S8', 'Silver', '8', 4], ['ANR-G7', 'Gold', '7', 3], ['ANR-G8', 'Gold', '8', 0]]) {
      await call('POST', '/rest/v1/sales_channel_variants', { body: { channel_id: store, external_variant_id: `ev-${sku}`, external_product_id: 'ep-ring', inventory_item_id: `inv-${sku}`, variant_id: variants[sku], shopify_available: qty } })
      await call('POST', '/rest/v1/channel_catalog_items', { body: { channel_id: store, external_variant_id: `ev-${sku}`, external_product_id: 'ep-ring', inventory_item_id: `inv-${sku}`, sku,
        product_title: 'Ancient Ring', variant_title: `${metal} / ${size}`, options: { Metal: metal, Size: size }, tracked: true } })
    }
    const know = (await rpc('ai_settings_view', {}, T)).body?.knowledge
    step('Training: the assistant follows the connected Shopify store (its products, sizes and stock)', know?.store?.platform === 'SHOPIFY' && know?.store?.stock_from_store === true && know?.store?.linked_products === 1,
      JSON.stringify(know))

    // ---- 1. "Is this ring available in size 7?" stays in Active while the assistant checks the store
    const D = '9003'
    r = await say(D, messenger(D, 'm.d1', { text: 'Is this ring available in size 7?' }))
    const dConv = r.conv
    const dView = await rpc('ai_conversation_view', { p_conversation: dConv }, T)
    step('"Is this ring available in size 7?" — answered from the store, stays in Active as a product question', r.run?.status === 'REPLIED' && /available in size 7/.test(r.text) && /Silver ৳1,250/.test(r.text)
      && /Gold ৳1,450/.test(r.text) && dView.body?.queue === 'ACTIVE' && dView.body?.intent === 'PRODUCT' && !dView.body?.handoff_sent_at && r.out.length === 1, JSON.stringify({ text: r.text, view: dView.body }))
    const soldOut = await rpc('channel_inventory_seen', { p_channel_id: store, p_inventory_item_id: 'inv-ANR-G7', p_location_id: 'loc-1', p_available: 0 })
    r = await say(D, messenger(D, 'm.d2', { text: 'Is the gold one available in size 7?' }))
    const ownCount = (await call('GET', `/rest/v1/inventory?variant_id=eq.${variants['ANR-G7']}&select=available`)).body?.[0]?.available
    step('Shopify sells the last gold size 7: the next answer says so at once (Fullfilio still counts 3)', soldOut.body?.status === 'OK' && /out of stock in size 7/.test(r.text) && /Silver size 7 is available/.test(r.text)
      && Number(ownCount) === 3, JSON.stringify({ soldOut: soldOut.body, text: r.text, ownCount }))

    // ---- 2. "My ring arrived damaged" goes straight to Tickets
    const F = '9004'
    r = await say(F, messenger(F, 'm.f1', { text: 'My ring arrived damaged' }))
    const fConv = r.conv
    const fTicket = (await call('GET', `/rest/v1/inbox_tickets?conversation_id=eq.${fConv}&select=id,number,kind,status,source,summary`)).body?.[0]
    const fView = await rpc('ai_conversation_view', { p_conversation: fConv }, T)
    const fOut = (await call('GET', `/rest/v1/inbox_messages?conversation_id=eq.${fConv}&direction=eq.OUT&select=body,auto_kind,sender_name&order=created_at`)).body ?? []
    const fRow = (await call('GET', `/rest/v1/inbox_conversations?id=eq.${fConv}&select=awaiting_since,labels`)).body?.[0]
    step('"My ring arrived damaged" — straight to Tickets: one ticket linked to the chat, with no trained answer for it', fTicket?.number === 1001 && fTicket?.kind === 'DAMAGED' && fTicket?.status === 'OPEN'
      && fTicket?.source === 'AI' && fView.body?.queue === 'TICKET' && fView.body?.intent === 'PROBLEM' && fView.body?.ticket?.id === fTicket?.id && (fRow?.labels ?? []).includes('Ticket'), JSON.stringify({ fTicket, view: fView.body, fRow }))
    step('the customer gets an apology with the ticket number, then the handoff message; the chat still waits for a person', r.out.length === 2 && /ticket number is 1001/.test(r.out[0].text ?? '')
      && r.out[1].text === HANDOFF && fOut.length === 2 && fOut.every((m) => m.auto_kind === 'AI_HANDOFF' && m.sender_name === 'AI assistant') && !!fRow?.awaiting_since, JSON.stringify({ out: r.out, fOut, fRow }))
    const F2 = '9008'
    r = await say(F2, messenger(F2, 'm.f2', { text: 'apu ring ta venge geche' }))
    const f2Ticket = (await call('GET', `/rest/v1/inbox_tickets?conversation_id=eq.${r.conv}&select=number,kind`)).body?.[0]
    step('the model missed a Banglish damage report ("ring ta venge geche"): the problem check opens the ticket anyway', f2Ticket?.number === 1002 && f2Ticket?.kind === 'DAMAGED' && r.out.at(-1)?.text === HANDOFF
      && (r.run?.steps ?? []).some((x) => x.tool === 'report_problem' && /problem check/.test(JSON.stringify(x.args))), JSON.stringify({ f2Ticket, out: r.out, steps: r.run?.steps }))

    // ---- 3. An unanswered question: the handoff message once, Unreplied, not answered; a team member takes over in the same thread
    const G = '9005'
    r = await say(G, messenger(G, 'm.g1', { text: 'Do you ship to Japan?' }))
    const gConv = r.conv
    const gView = await rpc('ai_conversation_view', { p_conversation: gConv }, T)
    const gRow = async () => (await call('GET', `/rest/v1/inbox_conversations?id=eq.${gConv}&select=awaiting_since,labels,status`)).body?.[0]
    const g0 = await gRow()
    const gOut = (await call('GET', `/rest/v1/inbox_messages?conversation_id=eq.${gConv}&direction=eq.OUT&select=body,auto_kind,sender_name`)).body ?? []
    step('an unanswered question: only the store\'s handoff message goes, once, in the customer\'s thread', r.out.length === 1 && r.out[0].text === HANDOFF && r.out[0].to === G && r.out[0].account === PAGE
      && gOut.length === 1 && gOut[0].auto_kind === 'AI_HANDOFF' && gOut[0].sender_name === 'AI assistant', JSON.stringify({ out: r.out, gOut }))
    step('it shows in AI Management → Unreplied, the assistant paused in that chat', gView.body?.queue === 'UNREPLIED' && gView.body?.mode === 'HUMAN' && !!gView.body?.handoff_sent_at
      && ((await rpc('ai_inbox_list', { p: { queue: 'UNREPLIED' } }, T)).body?.items ?? []).some((x) => x.id === gConv), JSON.stringify(gView.body))
    const awaitingNow = (await rpc('inbox_list', { p: { awaiting: true } }, T)).body?.items ?? []
    step('the handoff message does not mark it as answered (still Awaiting in Messages, no reply counted)', !!g0?.awaiting_since && awaitingNow.some((x) => x.id === gConv) && gView.body?.replies === 0,
      JSON.stringify({ g0, replies: gView.body?.replies }))
    const gSends = seen.sends.length
    r = await say(G, messenger(G, 'm.g2', { text: 'hello?' }), { expectRun: false, wait: 6000 })
    step('the customer writes again: no second handoff message, still Unreplied', !r.run && seen.sends.length === gSends && (await rpc('ai_conversation_view', { p_conversation: gConv }, T)).body?.queue === 'UNREPLIED',
      JSON.stringify({ run: r.run, out: r.out }))
    const gTake = await rpc('ai_take_over', { p_conversation: gConv }, MT)
    const gReply = await fn('inbox', { action: 'send', conversation_id: gConv, text: 'Yes, we ship to Japan by DHL in 7 to 10 days. Shipping is ৳2,500.' }, MT)
    const g1 = await gRow()
    const gAfter = await rpc('ai_conversation_view', { p_conversation: gConv }, T)
    const toG = seen.sends.filter((x) => x.to === G)
    step('a team member takes over and replies in the same thread: it leaves Unreplied and the customer is answered', gTake.body?.mode === 'HUMAN' && gReply.status === 200
      && /DHL/.test(toG.at(-1)?.text ?? '') && toG.at(-1)?.account === PAGE && gAfter.body?.queue === 'RESOLVED' && gAfter.body?.resolved_by_name === 'Mitu Akter' && !g1?.awaiting_since
      && !(g1?.labels ?? []).includes('Needs a person') && (await call('GET', `/rest/v1/inbox_conversations?thread_key=eq.${G}&select=id`)).body?.length === 1,
      JSON.stringify({ gTake: gTake.body, gReply, g1, gAfter: gAfter.body }))

    // ---- teaching from that conversation: the next customer is answered from the approved answer
    const gU = ((await rpc('ai_unanswered_list', { p_days: 14 }, T)).body ?? []).find((x) => x.conversation_id === gConv)
    step('Training: the question and the team\'s reply are listed to teach from', gU?.question?.text === 'Do you ship to Japan?' && /DHL/.test(gU?.reply?.text ?? '') && gU?.taught === false, JSON.stringify(gU))
    const taught = await rpc('ai_example_save', { p: { source: 'CHAT', conversation_id: gConv, question_message_id: gU?.question?.id, answer_message_id: gU?.reply?.id,
      customer_text: 'Do you ship to Japan?', reply_text: 'Yes, we ship to Japan by DHL in 7 to 10 days. Shipping is ৳2,500.' } }, T)
    step('the owner saves the question and the reply as an approved answer', taught.body?.status === 'APPROVED' && taught.body?.enabled === true, JSON.stringify(taught.body))
    const H = '9006'
    r = await say(H, messenger(H, 'm.h1', { text: 'Japan e pathan?' }))
    const hView = await rpc('ai_conversation_view', { p_conversation: r.conv }, T)
    step('the next customer who asks about Japan is answered from the approved answer, no handoff', r.run?.status === 'REPLIED' && /DHL/.test(r.text) && !r.text.includes(HANDOFF) && hView.body?.queue === 'ACTIVE'
      && (r.run?.steps ?? []).some((x) => x.tool === 'approved_answers'), JSON.stringify({ text: r.text, view: hView.body, steps: r.run?.steps }))
    const K = '9007'
    r = await say(K, messenger(K, 'm.k1', { text: 'Can you engrave a name on the ring?' }))
    const kConv = r.conv
    step('another question outside the store\'s data waits in Unreplied', r.out.length === 1 && r.out[0].text === HANDOFF && (await rpc('ai_conversation_view', { p_conversation: kConv }, T)).body?.queue === 'UNREPLIED',
      JSON.stringify(r.out))
    const bConv = await conversationOf(B)
    const bQ = (await call('GET', `/rest/v1/inbox_messages?conversation_id=eq.${bConv}&direction=eq.IN&select=id&order=created_at&limit=1`)).body?.[0]?.id
    const suggested = await rpc('ai_example_save', { p: { source: 'CHAT', conversation_id: bConv, question_message_id: bQ, customer_text: 'eta ache?',
      reply_text: 'Ji apu, Black ta ৳549 ar Onyx ta ৳599. Duitai stock e ache.' } }, MT)
    step('a moderator\'s answer from a chat waits for a manager (Suggested), not used yet', suggested.body?.status === 'SUGGESTED' && suggested.body?.enabled === false, JSON.stringify(suggested.body))
    // ---- a pre-order: the Moon Pendant is sold out and open to pre-orders; the chat goes to Pre-orders, written down
    const P = '9009'
    r = await say(P, messenger(P, 'm.p1', { text: 'Moon Pendant pre-order korte chai. Shirin Akter, 01711000702, House 4, Road 2, Dhanmondi, Dhaka' }))
    const pConv = r.conv
    const pView = (await rpc('ai_conversation_view', { p_conversation: pConv }, T)).body
    const pRow = (await call('GET', `/rest/v1/inbox_conversations?id=eq.${pConv}&select=labels`)).body?.[0]
    // The run is recorded as handed over (the reason says Pre-order), like a ticket or an unanswered question: a person takes it from here.
    step('a pre-order for a sold-out product open to pre-orders: the assistant takes the details, tells the customer the team will confirm, and passes the chat on',
      r.run?.status === 'HANDED_OVER' && /Moon Pendant Gold × 1/.test(r.text) && /50% by bKash/.test(r.text) && /team/.test(r.text) && r.out.length === 1 && !r.out.some((x) => x.text === HANDOFF)
        && (r.run?.steps ?? []).some((x) => x.tool === 'request_preorder') && /^Pre-order: Moon Pendant Gold × 1/.test(pView?.handover_reason ?? ''),
      JSON.stringify({ status: r.run?.status, tools: (r.run?.steps ?? []).map((x) => x.tool), reason: pView?.handover_reason, text: r.text, sent: r.out.length }))
    step('it waits in AI Management → Pre-orders, written down for the team, the assistant paused there', pView?.queue === 'PREORDER' && pView?.mode === 'HUMAN'
      && /Moon Pendant Gold × 1\. Shirin Akter, 01711000702\. House 4, Road 2, Dhanmondi, Dhaka/.test(pView?.preorder_note ?? '') && (pRow?.labels ?? []).includes('Pre-order')
      && ((await rpc('ai_inbox_list', { p: { queue: 'PREORDER' } }, T)).body?.items ?? []).some((x) => x.id === pConv), JSON.stringify({ pView, pRow }))

    const aiCounts = (await rpc('ai_inbox_counts', {}, T)).body
    step('AI Management counts: Active, Order requests, Unreplied, Pre-orders, Tickets, Resolved', aiCounts?.enabled === true && aiCounts.ORDER_REQUEST === 1 && aiCounts.UNREPLIED === 1 && aiCounts.TICKET === 2
      && aiCounts.PREORDER === 1 && aiCounts.RESOLVED >= 1 && aiCounts.ACTIVE >= 2, JSON.stringify(aiCounts))

    // ---- Super Admin chooses OpenAI: its own key (checked first), the same engine through Chat Completions, then back
    const wrongAi = await fn('platform-admin', { action: 'ai_service_save', enabled: true, provider: 'OPENAI', model: 'gpt-4.1-mini', api_key: 'sk-proj-WrongKeyWrongKeyWrongKey00000000' }, platform.access_token)
    const geminiKeyAsOpenAi = await fn('platform-admin', { action: 'ai_service_save', enabled: true, provider: 'OPENAI', model: 'gpt-4.1-mini', api_key: GEMINI_KEY }, platform.access_token)
    const afterWrong = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('Super Admin: a key OpenAI refuses, or a Gemini key under OpenAI, is not saved; Gemini stays in use',
      wrongAi.status === 422 && /OpenAI did not accept the API key/.test(JSON.stringify(wrongAi.body)) && geminiKeyAsOpenAi.status === 422 && /starts with sk-/.test(JSON.stringify(geminiKeyAsOpenAi.body))
        && afterWrong.body?.provider === 'GEMINI' && afterWrong.body?.keys?.OPENAI?.has_key === false, JSON.stringify([wrongAi.body, geminiKeyAsOpenAi.body, afterWrong.body]))
    const toOpenAi = await fn('platform-admin', { action: 'ai_service_save', enabled: true, provider: 'OPENAI', model: 'gpt-4.1-mini', api_key: OPENAI_KEY }, platform.access_token)
    const onOpenAi = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('Super Admin: OpenAI chosen, its key checked with OpenAI and shown only as a hint; the Gemini key is kept',
      toOpenAi.status === 200 && toOpenAi.body?.tested === true && seen.openaiKeyChecks >= 1 && onOpenAi.body?.provider === 'OPENAI' && onOpenAi.body?.model === 'gpt-4.1-mini'
        && onOpenAi.body?.has_key === true && onOpenAi.body?.key_hint === 'sk-p…0000' && onOpenAi.body?.keys?.GEMINI?.has_key === true && !JSON.stringify(onOpenAi.body).includes(OPENAI_KEY),
      JSON.stringify([toOpenAi.body, onOpenAi.body]))
    const O = '9010'
    const openaiBefore = seen.openai.length
    const geminiBefore = seen.gemini.length
    r = await say(O, messenger(O, 'm.o1', { text: 'Is this ring available in size 7?' }))
    const chats = seen.openai.slice(openaiBefore)
    const byId = chats.some((c) => c.body.messages.some((m) => (m.tool_calls ?? []).length && m.tool_calls.every((t) => c.body.messages.some((x) => x.role === 'tool' && x.tool_call_id === t.id))))
    step('on OpenAI the same engine answers the customer: tools through Chat Completions, each tool call answered by its id, nothing sent to Gemini',
      r.run?.status === 'REPLIED' && /size 7/i.test(r.text) && chats.length >= 2 && byId && seen.gemini.length === geminiBefore && chats.every((c) => c.body.model === 'gpt-4.1-mini'),
      JSON.stringify({ text: r.text, status: r.run?.status, chats: chats.length, byId, gemini: seen.gemini.length - geminiBefore }))
    const backToGemini = await fn('platform-admin', { action: 'ai_service_save', enabled: true, provider: 'GEMINI', model: 'gemini-2.5-flash' }, platform.access_token)
    const onGemini = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('back to Gemini with its saved key, without pasting it again (the OpenAI key stays saved too)',
      backToGemini.status === 200 && onGemini.body?.provider === 'GEMINI' && onGemini.body?.has_key === true && onGemini.body?.keys?.OPENAI?.has_key === true, JSON.stringify(onGemini.body))

    // =========================================================== 7 Dec 2026: the ad a chat came from, coupons, knowledge files, website chat, automations, chat reports
    // ---- the store's Meta ads, as the Ads sync keeps them
    await call('POST', '/rest/v1/meta_campaigns', { body: { id: '120200000000001', name: 'Eid rings' } })
    await call('POST', '/rest/v1/meta_adsets', { body: { id: '120210000000001', campaign_id: '120200000000001', name: 'Dhaka women 20-35' } })
    await call('POST', '/rest/v1/meta_ads', { body: { id: '120220000000001', adset_id: '120210000000001', campaign_id: '120200000000001', name: 'Ancient Ring video', title: 'Ancient Ring', body: '925 silver, gold plated' } })
    await call('POST', '/rest/v1/coupons', { body: { code: 'EID10', description: 'Eid: ৳100 off', discount_type: 'FIXED', discount_value: 100, usage_limit: 50 } })
    // ---- opened from the ad: Meta's referral comes before the first message
    const AD = '9020'
    const adHook = await hook({ object: 'page', entry: [{ id: PAGE, time: Date.now(), messaging: [{ sender: { id: AD }, recipient: { id: PAGE }, timestamp: Date.now(),
      referral: { source: 'ADS', type: 'OPEN_THREAD', ad_id: '120220000000001', ads_context_data: { ad_title: 'Ancient Ring | 925 silver, gold plated', photo_url: media('ring-silver'), post_id: '1001_2002' } } }] }] })
    r = await say(AD, messenger(AD, 'm.ad1', { text: 'price koto?' }))
    const adConvId = r.conv
    const adRow = (await call('GET', `/rest/v1/inbox_conversations?id=eq.${adConvId}&select=ad_referral,ad_referral_at,labels`)).body?.[0]
    const adPrompt = seen.gemini.filter((g) => g.body.systemInstruction).pop()?.body.systemInstruction.parts[0].text ?? ''
    step('opened from an ad (the referral comes before the first message): the chat keeps the ad, labelled "From ad"', adHook === 200 && adRow?.ad_referral?.source === 'AD'
      && adRow?.ad_referral?.ad_id === '120220000000001' && /^Ancient Ring/.test(adRow?.ad_referral?.title ?? '') && (adRow?.labels ?? []).includes('From ad'), JSON.stringify(adRow))
    step('"price koto?" from the ad: the assistant knows the ad (its title and the ad\'s own words) and answers about its product',
      r.run?.status === 'REPLIED' && /WHERE THIS CHAT STARTED/.test(adPrompt) && /Title: "Ancient Ring/.test(adPrompt) && /925 silver, gold plated/.test(adPrompt)
        && (r.run?.steps ?? []).map((x) => x.tool).filter((x) => !['approved_answers', 'knowledge_files'].includes(x)).join(',') === 'search_products,get_product' && /Ancient Ring/.test(r.text) && /৳1,250/.test(r.text),
      JSON.stringify({ text: r.text, tools: (r.run?.steps ?? []).map((x) => x.tool) }))
    // ---- a coupon in the order
    r = await say(AD, messenger(AD, 'm.ad2', { text: 'silver ta nibo, size 8' }))
    r = await say(AD, messenger(AD, 'm.ad3', { text: 'Farzana Haque, 01911223344, House 7, Road 11, Banani, Dhaka, coupon EID10' }))
    step('a coupon in the chat: checked with the checkout\'s own rules, the summary shows it (৳1,250 + ৳80 − ৳100 = ৳1,230)', r.run?.status === 'REPLIED' && /Coupon EID10: −৳100/.test(r.text) && /৳1,230/.test(r.text)
      && (r.run?.steps ?? []).some((x) => x.tool === 'prepare_order' && /coupon EID10/.test(x.note ?? '')), JSON.stringify({ text: r.text, steps: (r.run?.steps ?? []).map((x) => [x.tool, x.note]) }))
    const badCoupon = await rpc('ai_quote', { p_items: [{ variant_id: variants['ANR-S8'], quantity: 1 }], p_district: 'Dhaka', p_coupon: 'EID99' }, T)
    step('a code that does not exist is refused with the checkout\'s reason', badCoupon.body?.coupon?.valid === false && badCoupon.body?.coupon?.reason === 'NOT_FOUND', JSON.stringify(badCoupon.body?.coupon))
    r = await say(AD, messenger(AD, 'm.ad4', { text: 'ji confirm' }))
    const adOrder = (await call('GET', `/rest/v1/orders?customer_phone=eq.01911223344&select=id,order_number,coupon_code,discount_total,total_amount`)).body?.[0]
    const adAttr = (await call('GET', `/rest/v1/order_attributions?order_id=eq.${adOrder?.id}&select=channel,source,campaign,adset,ad,ad_id,recorded_by`)).body?.[0]
    const couponNow = (await call('GET', '/rest/v1/coupons?code=eq.EID10&select=usage_count')).body?.[0]
    step('"ji confirm": the order carries the coupon (counted once) and its real number is in the reply', !!adOrder && adOrder.coupon_code === 'EID10' && Number(adOrder.discount_total) === 100
      && Number(adOrder.total_amount) === 1230 && r.text.includes(adOrder.order_number) && couponNow?.usage_count === 1, JSON.stringify({ adOrder, couponNow, text: r.text }))
    step('the order is credited to the ad: Messenger Ads, with the campaign, ad set and ad', adAttr?.channel === 'paid_social' && adAttr?.source === 'Messenger Ads' && adAttr?.campaign === 'Eid rings'
      && adAttr?.adset === 'Dhaka women 20-35' && adAttr?.ad === 'Ancient Ring video' && adAttr?.ad_id === '120220000000001' && adAttr?.recorded_by === 'SYSTEM', JSON.stringify(adAttr))

    // ---- knowledge files: the shop's own return policy
    const doc = await rpc('ai_knowledge_save', { p: { title: 'Return policy', file_name: 'return-policy.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      body: 'Returns\nYou can return an item within 3 days of delivery if it is unused and in its box. Send us an unboxing video for a damaged item.\n\nExchange\nOne free size exchange within 7 days of delivery.\n\nCare\nKeep silver away from perfume and water, and store it in the pouch.' } }, T)
    const KN = '9021'
    r = await say(KN, messenger(KN, 'm.kn1', { text: 'return kora jabe?' }))
    const knPrompt = seen.gemini.filter((g) => g.body.systemInstruction).pop()?.body.systemInstruction.parts[0].text ?? ''
    step('Knowledge files: "return kora jabe?" is answered from the shop\'s own return policy (its closest passage goes to the model)', doc.status === 200 && doc.body?.docs?.length === 1
      && r.run?.status === 'REPLIED' && /within 3 days of delivery/.test(r.text) && /FROM THE SHOP'S DOCUMENTS/.test(knPrompt) && /Passage 1 \(Return policy › Returns\)/.test(knPrompt)
      && (r.run?.steps ?? []).some((x) => x.tool === 'knowledge_files'), JSON.stringify({ text: r.text, steps: (r.run?.steps ?? []).map((x) => x.tool), docs: doc.body?.docs?.length }))

    // ---- the website chat bubble: a visitor writes, the assistant answers in the bubble, the team replies from Unified Inbox
    const webOn = await rpc('webchat_settings_save', { p: { enabled: true, title: 'Sonar Jewellery', greeting: 'Hi! Ask us about sizes, delivery or your order.' } }, T)
    const webChannel = webOn.body?.channel_id
    await rpc('ai_settings_save', { p: { channel_ids: [fb, ig, wa, webChannel] } }, T)
    const config = (await rpc('storefront_config', {})).body
    step('Website chat on: a Website channel, and the store\'s settings carry the bubble (and still name the store)', webOn.status === 200 && webOn.body?.enabled === true && !!webChannel
      && config?.webchat?.title === 'Sonar Jewellery' && config?.merchant_id === M1, JSON.stringify({ web: webOn.body, webchat: config?.webchat, merchant: config?.merchant_id }))
    const webSecret = randomBytes(32).toString('hex')
    const webThread = `w_${createHash('sha256').update(`fullfilio-webchat:${webSecret}`).digest('hex').slice(0, 40)}`
    const visitor = async (body) => {
      const res = await fetch(`${base}/functions/v1/inbox?webchat=1`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-merchant-id': M1 }, body: JSON.stringify({ secret: webSecret, ...body }) })
      return { status: res.status, body: await res.json().catch(() => null) }
    }
    const geminiBeforeWeb = seen.gemini.length
    const webSent = await visitor({ action: 'send', text: 'Is the ring available in size 7?', name: 'Tania Rahman', page: '/s/my-store/products/ancient-ring' })
    let webMsgs = webSent.body?.messages ?? []
    for (let i = 0; i < 60 && !webMsgs.some((m) => m.from === 'assistant'); i++) { await sleep(500); webMsgs = (await visitor({ action: 'poll' })).body?.messages ?? [] }
    const webConvId = await conversationOf(webThread)
    const webRow = (await call('GET', `/rest/v1/inbox_conversations?id=eq.${webConvId}&select=customer_name,channel_id`)).body?.[0]
    const webPrompt = seen.gemini.slice(geminiBeforeWeb).filter((g) => g.body.systemInstruction).pop()?.body.systemInstruction.parts[0].text ?? ''
    step('a website visitor\'s message reaches Unified Inbox (channel Website) and the assistant answers it in the bubble; nothing goes to Meta',
      webSent.status === 200 && webRow?.channel_id === webChannel && webRow?.customer_name === 'Tania Rahman' && /website chat/.test(webPrompt)
        && webMsgs.some((m) => m.from === 'visitor' && /size 7/.test(m.text ?? '')) && webMsgs.some((m) => m.from === 'assistant' && /Ancient Ring/.test(m.text ?? ''))
        && !seen.sends.some((x) => x.to === webThread), JSON.stringify({ status: webSent.status, webRow, msgs: webMsgs.map((m) => [m.from, m.text]) }))
    const webTeam = await fn('inbox', { action: 'send', conversation_id: webConvId, text: 'Hi Tania, this is Rakib. Size 7 in silver can go out today.' }, T)
    const lastWebAt = webMsgs.at(-1)?.at
    const webAfter = (await visitor({ action: 'poll', after: lastWebAt })).body?.messages ?? []
    step('the team replies from Unified Inbox: the visitor sees it in the bubble (a poll after the last message brings only the new ones)',
      webTeam.status === 200 && webAfter.some((m) => m.from === 'team' && /this is Rakib/.test(m.text ?? '')) && !webAfter.some((m) => m.from === 'visitor'),
      JSON.stringify({ team: webTeam.status, after: webAfter.map((m) => [m.from, m.text]) }))
    const otherVisitor = await fetch(`${base}/functions/v1/inbox?webchat=1`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-merchant-id': M1 }, body: JSON.stringify({ secret: randomBytes(32).toString('hex'), action: 'poll' }) }).then((x) => x.json())
    step('another browser (another secret) sees none of that chat', Array.isArray(otherVisitor?.messages) && otherVisitor.messages.length === 0, JSON.stringify(otherVisitor))

    // ---- an automation: the word "manager" hands the chat to the team, labels it and sends the store's message
    const flowSaved = await rpc('inbox_flow_save', { p: { name: 'Wants the manager', trigger: { type: 'KEYWORD', keywords: ['manager'] },
      steps: [{ type: 'HAND_OVER' }, { type: 'LABEL', label: 'Wants a person' }, { type: 'SEND', text: 'Our manager will call you within 15 minutes.' }] } }, T)
    const FL = '9022'
    r = await say(FL, messenger(FL, 'm.fl1', { text: 'manager er sathe kotha bolte chai' }), { expectRun: false, wait: 7000 })
    const flConvId = await conversationOf(FL)
    const flRow = (await call('GET', `/rest/v1/inbox_conversations?id=eq.${flConvId}&select=labels`)).body?.[0]
    const flAi = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${flConvId}&select=mode,handover_reason`)).body?.[0]
    const flRun = (await call('GET', `/rest/v1/inbox_flow_runs?conversation_id=eq.${flConvId}&select=status,log`)).body?.[0]
    const flOut = (await call('GET', `/rest/v1/inbox_messages?conversation_id=eq.${flConvId}&direction=eq.OUT&select=body,auto_kind`)).body ?? []
    step('Automations: "manager" → handed to the team, label "Wants a person", the store\'s message sent; the assistant stays out of that chat',
      flowSaved.status === 200 && r.out.length === 1 && r.out[0].text === 'Our manager will call you within 15 minutes.' && (flRow?.labels ?? []).includes('Wants a person')
        && flAi?.mode === 'HUMAN' && /Automation: Wants the manager/.test(flAi?.handover_reason ?? '') && flRun?.status === 'DONE' && !r.run && flOut.length === 1 && flOut[0].auto_kind === 'FLOW',
      JSON.stringify({ out: r.out, flRow, flAi, flRun, flOut }))

    // ---- chat reports for the last 7 days
    const rep = await rpc('inbox_report', { p_from: new Date(Date.now() - 7 * 86400000).toISOString(), p_to: new Date(Date.now() + 60000).toISOString() }, T)
    const tot = rep.body?.totals ?? {}
    const repAd = (rep.body?.ads ?? []).find((a) => a.ad_id === '120220000000001')
    step('Chat reports: chats, replies, the assistant\'s answers and orders, and the ad that brought a chat with its sale',
      rep.status === 200 && tot.chats >= 12 && tot.replied >= 10 && tot.ai_answered >= 10 && tot.ai_orders === 2 && Number(tot.ai_sales) === 1330 + 1230 && tot.from_ads === 1
        && tot.ad_orders === 1 && Number(tot.ad_sales) === 1230 && repAd?.chats === 1 && repAd?.orders === 1 && repAd?.title === 'Ancient Ring video'
        && (rep.body?.channels ?? []).some((c) => c.platform === 'WEB') && (rep.body?.team ?? []).some((x) => x.name === 'Rakib Khan'),
      JSON.stringify({ totals: tot, ads: rep.body?.ads, channels: (rep.body?.channels ?? []).map((c) => [c.platform, c.chats]), team: rep.body?.team }))
    const repMod = await rpc('inbox_report', { p_from: new Date(Date.now() - 7 * 86400000).toISOString(), p_to: new Date().toISOString() }, MT)
    step('a Moderator cannot open the chat reports (Owner and managers only)', repMod.status >= 400, JSON.stringify(repMod))

    // =========================================================== pictures
    browser = await chromium.launch()
    const key = `sb-${new URL(base).hostname.split('.')[0]}-auth-token`
    const shots = []
    const shoot = async (page, name, full = false) => {
      // The pointer goes to a corner first, so a hover left from the last click does not light up another row.
      if (full) { await page.mouse.move(0, 0).catch(() => {}); await page.evaluate(() => window.scrollTo(0, 0)) }
      await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full })
      shots.push(name)
    }
    const errors = []
    for (const [vw, vh, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
      const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: DSF, timezoneId: 'Asia/Dhaka', ...(tag === 'phone' ? { isMobile: true, hasTouch: true } : {}) })
      await ctx.addInitScript(() => { try { localStorage.setItem('admin-whats-new-seen', '9999-12-31'); localStorage.setItem('install-guide-seen', '1'); localStorage.setItem('admin-major-update-seen', '9999-12-31|x') } catch {} })
      const page = await ctx.newPage()
      page.on('pageerror', (e) => errors.push(`${tag} ${e.message.slice(0, 200)}`))
      await page.goto(`${base}/admin/login`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await page.evaluate(([k, s]) => localStorage.setItem(k, s), [key, JSON.stringify(owner.session)])
      const go = async (path, wait = 3500) => { await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForTimeout(wait) }
      await go('/admin/inbox/assistant?tab=settings')
      await shoot(page, `1-settings-${tag}`, tag === 'desk')
      const testChat = page.getByRole('region', { name: 'Test your assistant' })
      if (tag === 'desk') {
        step('Test your assistant: docked beside the settings on a computer (no Test tab), with questions a customer would start with',
          await testChat.isVisible() && (await page.getByRole('button', { name: 'Test', exact: true }).count()) === 0
            && await testChat.getByRole('button', { name: 'Delivery charge koto?' }).isVisible() && await page.getByText('What it may do').isVisible(),
          (await testChat.innerText().catch(() => '')).slice(0, 400))
      }
      // The setup: one question at a time, the step list on the left (a progress line and a step picker on a phone).
      await go('/admin/inbox/assistant?tab=setup', 3500)
      // On a phone the question sits below the page's header and figures: the pictures start at the step picker.
      const toQuestion = async () => {
        if (tag !== 'phone') return
        await page.getByRole('combobox', { name: 'Go to a step' }).evaluate((el) => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -84) })
        await page.waitForTimeout(400)
      }
      await toQuestion()
      await shoot(page, `0a-setup-store-${tag}`)
      const goStep = async (title) => {
        const name = new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        const list = page.getByRole('navigation', { name: 'Setup steps' })
        if (await list.isVisible().catch(() => false)) await list.getByRole('button', { name }).first().click()
        else { await page.getByRole('combobox', { name: 'Go to a step' }).click(); await page.getByRole('option', { name }).first().click() }
        await page.waitForTimeout(700)
      }
      for (const [name, title] of (tag === 'desk'
        ? [['0b-setup-delivery', 'Delivery charges'], ['0c-setup-payment', 'Payment'], ['0e-setup-returns', 'Returns and exchanges'], ['0f-setup-support', 'Human support'],
          ['0g-setup-common', 'Common questions'], ['0h-setup-parcel', 'Opening the parcel'], ['0k-setup-preorders', 'Pre-orders']]
        : [['0b-setup-delivery', 'Delivery charges'], ['0c-setup-payment', 'Payment'], ['0k-setup-preorders', 'Pre-orders']])) {
        await goStep(title)
        await toQuestion()
        await shoot(page, `${name}-${tag}`, tag === 'desk')
      }
      if (tag === 'desk') {
        // Saving from the screens: a new fee for the second area and a changed answer reach the store's settings.
        await goStep('Delivery charges')
        const second = await page.getByLabel('Area name').nth(1).inputValue()
        const fee = page.getByLabel('Fee (৳)').nth(1)
        await fee.fill('120')
        await page.getByRole('button', { name: 'Save and continue' }).click()
        await page.waitForTimeout(2500)
        await goStep('Opening the parcel')
        await page.getByRole('radio', { name: 'Yes, they can open and check it before paying' }).click()
        await page.getByRole('button', { name: 'Save and continue' }).click()
        await page.waitForTimeout(2500)
        const zonesAfter = (await call('GET', '/rest/v1/delivery_zones?select=name,charge&is_active=eq.true&order=sort_order')).body ?? []
        const after = (await rpc('ai_setup_view', {}, T)).body
        step('the setup screens save: the second area is now ৳120 in the store\'s delivery zones (New Order too), and customers may now open the parcel before paying',
          zonesAfter.some((z) => z.name === second && Number(z.charge) === 120) && after?.knowledge?.open_parcel === 'YES',
          JSON.stringify({ second, zonesAfter, open_parcel: after?.knowledge?.open_parcel }))
      }
      await go('/admin/inbox/assistant?tab=training', 3000)
      await shoot(page, `2-training-${tag}`, tag === 'desk')
      await go('/admin/inbox/assistant?tab=activity', 2500)
      await shoot(page, `4-activity-${tag}`)
      await go(`/admin/inbox?c=${conv}`, 4500)
      await page.evaluate(() => { const el = [...document.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 40 && /overflow-y-auto/.test(d.className) && d.querySelector('[class*="whitespace-pre-wrap"]')); if (el) el.scrollTop = el.scrollHeight })
      await page.waitForTimeout(600)
      await shoot(page, `5-inbox-chat-${tag}`)
      const waConv = await conversationOf(C)
      await go(`/admin/inbox?c=${waConv}`, 4500)
      await shoot(page, `6-inbox-whatsapp-${tag}`)
      // The start of the WhatsApp chat: the voice note (and what it said), the answer in Bangla, the tracking link.
      const voice = page.getByText('আমার অর্ডারটা কোথায়').first()
      if (await voice.count()) {
        await voice.evaluate((el) => el.scrollIntoView({ block: 'start' }))
        await page.evaluate(() => { const el = [...document.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 40 && getComputedStyle(d).overflowY !== 'visible' && d.textContent.includes('আমার অর্ডারটা কোথায়') && d.clientHeight < 1200); if (el) el.scrollTop = Math.max(0, el.scrollTop - 90) })
        await page.waitForTimeout(500)
        await shoot(page, `6b-inbox-voice-note-${tag}`)
      }
      // Unified Inbox → AI Management: each tab, with a conversation open on the computer.
      for (const [name, queue, id, chat] of [['8-ai-active', 'ACTIVE', dConv, false], ['9-ai-order-requests', 'ORDER_REQUEST', conv, false], ['10-ai-unreplied', 'UNREPLIED', kConv, true],
        ['10b-ai-preorders', 'PREORDER', pConv, true], ['11-ai-tickets', 'TICKET', fConv, true], ['12-ai-resolved', 'RESOLVED', gConv, true]]) {
        await go(`/admin/inbox?view=ai&queue=${queue}${tag === 'desk' ? `&c=${id}` : ''}`, 4000)
        await shoot(page, `${name}-${tag}`)
        if (tag === 'phone' && chat) {
          await go(`/admin/inbox?view=ai&queue=${queue}&c=${id}`, 4000)
          await shoot(page, `${name}-chat-${tag}`)
        }
      }
      await go('/admin/inbox', 3500)
      await shoot(page, `13-messages-${tag}`)
      // The menu: Unified Inbox → Messages and AI Management, one under the other (as LazyChat lists them).
      if (tag === 'phone') {
        await go('/admin/inbox?view=ai&queue=UNREPLIED', 3500)
        await page.getByRole('button', { name: 'Open navigation' }).click()
        await page.waitForTimeout(900)
        await shoot(page, '15-menu-phone')
        await page.keyboard.press('Escape')
      } else {
        const menuNow = async () => page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Admin"] a[aria-current="page"]')].map((a) => a.textContent.trim()))
        const onMessages = await menuNow()
        await go('/admin/inbox?view=ai&queue=TICKET', 3500)
        const onAi = await menuNow()
        const names = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Admin"] a')].map((a) => a.textContent.trim()))
        const at = (n) => names.findIndex((x) => x.startsWith(n))
        step('the menu lists Messages and AI Management under Unified Inbox, before Comments, and lights up the one open',
          at('Unified Inbox') >= 0 && at('Messages') === at('Unified Inbox') + 1 && at('AI Management') === at('Unified Inbox') + 2 && at('Comments') === at('Unified Inbox') + 3
            && onMessages.some((x) => x.startsWith('Messages')) && onAi.some((x) => x.startsWith('AI Management')) && !onAi.some((x) => x.startsWith('Messages')),
          JSON.stringify({ names: names.slice(0, 40), onMessages, onAi }))
        const tabs = await page.evaluate(() => [...document.querySelectorAll('[role="tablist"][aria-label="AI Management"] [role="tab"]')].map((t) => t.textContent.trim()))
        step('AI Management\'s six tabs sit in one row across the top: Active, Order requests, Unreplied, Pre-orders, Tickets, Resolved',
          tabs.length === 6 && /^Active/.test(tabs[0]) && /^Order requests/.test(tabs[1]) && /^Unreplied/.test(tabs[2]) && /^Pre-orders/.test(tabs[3]) && /^Tickets/.test(tabs[4])
            && /^Resolved/.test(tabs[5]), JSON.stringify(tabs))
      }
      if (tag === 'desk') {
        await go(`/admin/inbox?view=ai&queue=RESOLVED&c=${gConv}`, 4000)
        await page.getByText('Yes, we ship to Japan by DHL').first().hover()
        const teachBtn = page.getByRole('button', { name: 'Teach the assistant this reply' }).first()
        if (await teachBtn.count()) {
          await teachBtn.click()
          await page.waitForTimeout(1500)
          await shoot(page, '14-teach-dialog-desk')
          await page.keyboard.press('Escape')
        }
      }
      // 7 Dec 2026: chat reports, automations, the website chat, the ad a chat came from, knowledge files, the store's bubble.
      await go('/admin/inbox/reports', 4500)
      await shoot(page, `20-chat-reports-${tag}`, tag === 'desk')
      await go('/admin/inbox/automations', 3500)
      await shoot(page, `21-automations-${tag}`, tag === 'desk')
      if (tag === 'desk') {
        await page.locator('[data-testid="flow-row"]').filter({ hasText: 'Wants the manager' }).getByRole('button', { name: 'Edit' }).click()
        await page.waitForTimeout(900)
        await shoot(page, '21b-automation-editor-desk')
        await page.keyboard.press('Escape')
      }
      await go('/admin/inbox/channels', 3500)
      const webCard = page.getByTestId('webchat-card')
      if (await webCard.count()) { await webCard.evaluate((el) => el.scrollIntoView({ block: 'start' })); await page.evaluate(() => window.scrollBy(0, -80)); await page.waitForTimeout(400) }
      await shoot(page, `22-channels-webchat-${tag}`)
      await go(`/admin/inbox?c=${adConvId}`, 4500)
      if (tag === 'desk') {
        const card = page.getByTestId('ad-card')
        step('the chat from the ad shows the ad above the messages (its title and ad id)', await card.isVisible().catch(() => false) && /From an ad/.test(await card.innerText()) && /Ad 120220000000001/.test(await card.innerText()),
          await card.innerText().catch(() => 'no ad card'))
      }
      await shoot(page, `23-inbox-ad-card-${tag}`)
      await go(`/admin/inbox?c=${webConvId}`, 4500)
      await shoot(page, `24-inbox-website-chat-${tag}`)
      await go(`/admin/inbox?c=${flConvId}`, 4500)
      await shoot(page, `26-inbox-automation-${tag}`)
      await go('/admin/inbox/assistant?tab=training', 3000)
      const kf = page.getByText('Knowledge files', { exact: true }).first()
      if (await kf.count()) { await kf.evaluate((el) => el.scrollIntoView({ block: 'start' })); await page.evaluate(() => window.scrollBy(0, -90)); await page.waitForTimeout(400) }
      if (tag === 'desk') step('Training lists the knowledge file', (await page.getByTestId('knowledge-doc').count()) === 1 && /Return policy/.test(await page.getByTestId('knowledge-doc').first().innerText()), '')
      await shoot(page, `27-knowledge-files-${tag}`)
      {
        // The store's own website, as a visitor (not signed in): the bubble, a question, the assistant's answer.
        const sctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: DSF, timezoneId: 'Asia/Dhaka', ...(tag === 'phone' ? { isMobile: true, hasTouch: true } : {}) })
        const sp = await sctx.newPage()
        sp.on('pageerror', (e) => errors.push(`store ${tag} ${e.message.slice(0, 200)}`))
        await sp.goto(`${base}/s/my-store`, { waitUntil: 'domcontentloaded', timeout: 60000 })
        await sp.waitForTimeout(4500)
        const bubble = sp.getByTestId('webchat-bubble')
        const hasBubble = await bubble.isVisible().catch(() => false)
        if (hasBubble) {
          await bubble.click()
          await sp.waitForTimeout(700)
          await sp.getByLabel('Your message').fill(tag === 'desk' ? 'Is the ring available in size 8?' : 'Is the ring available in size 7?')
          await sp.getByRole('button', { name: 'Send' }).click()
          for (let i = 0; i < 40; i++) { await sp.waitForTimeout(750); if (/Ancient Ring/.test(await sp.getByTestId('webchat').innerText().catch(() => ''))) break }
        }
        const chatText = await sp.getByTestId('webchat').innerText().catch(() => '')
        step(`the store's website (${tag === 'desk' ? 'computer' : 'phone'}): the chat bubble opens with the greeting, a visitor asks and the assistant answers in it`,
          hasBubble && /Ask us about sizes/.test(chatText) && /available in size [78]\?/.test(chatText) && /Ancient Ring/.test(chatText), chatText.slice(0, 600))
        await shoot(sp, `25-store-chat-${tag}`)
        await sctx.close()
      }
      // Try it: the same engine, nothing sent, no order made.
      await go('/admin/inbox/assistant?tab=try', 2500)
      if (tag === 'phone') {
        // A question to start with is sent as the customer's message; New chat starts over.
        await testChat.getByRole('button', { name: 'Return kora jabe?' }).click()
        await page.waitForTimeout(4500)
        const asked = await testChat.innerText()
        await testChat.getByRole('button', { name: 'New chat' }).click()
        await page.waitForTimeout(400)
        const fresh = await testChat.innerText()
        step('Test your assistant (phone, the Test tab): a starter question goes as the customer\'s message and is answered (from the return policy file); New chat starts over',
          /Return kora jabe\?/.test(asked) && /within 3 days of delivery/.test(asked) && /Try it like a customer/.test(fresh) && !/within 3 days of delivery/.test(fresh),
          JSON.stringify({ asked: asked.slice(-300), fresh: fresh.slice(0, 200) }))
      }
      const box = testChat.getByPlaceholder('Message as the customer')
      await testChat.locator('input[type=file]').setInputFiles(join(S, 'dist/media/ai-e2e/customer-ring.png'))
      await box.fill('eta ache? dam koto')
      await box.press('Enter')
      await page.waitForTimeout(5000)
      await box.fill('silver ta nibo, size 7')
      await box.press('Enter')
      await page.waitForTimeout(5000)
      await box.fill('Nusrat Jahan, 01839382035, House 12, Road 5, Shewrapara, Mirpur, Dhaka')
      await box.press('Enter')
      await page.waitForTimeout(5000)
      await box.fill('ji confirm')
      await box.press('Enter')
      await page.waitForTimeout(5000)
      if (tag === 'desk') {
        const shown = await page.evaluate(() => document.body.innerText)
        step('Try it: the summary in Banglish, then a PREVIEW order after "ji confirm"', /৳1,330/.test(shown) && /PREVIEW/.test(shown) && /Order ta confirm korben/.test(shown), shown.slice(-1500))
      }
      if (tag === 'desk') {
        // The chat stays on this device: after a reload it is still there, with what the assistant did.
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.waitForTimeout(3000)
        const kept = await testChat.innerText()
        step('Test your assistant: the chat is still there after a reload (kept on this device for 7 days)', /PREVIEW/.test(kept) && /Order ta confirm korben/.test(kept) && /What it did/.test(kept), kept.slice(-500))
      }
      const what = testChat.getByRole('button', { name: /What it did/ }).last()
      if (await what.count()) await what.click()
      await page.waitForTimeout(500)
      await shoot(page, `3-try-it-${tag}`, tag === 'desk')
      await ctx.close()
    }
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DSF })
      const page = await ctx.newPage()
      page.on('pageerror', (e) => errors.push(`super ${e.message.slice(0, 200)}`))
      await page.goto(`${base}/super-admin/login`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await page.evaluate(([k, s]) => localStorage.setItem(k, s), [key, JSON.stringify(platform)])
      await page.goto(`${base}/super-admin/integrations`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await page.waitForTimeout(4500)
      const aiCard = page.locator('[data-slot="card"]').filter({ hasText: 'Gemini or OpenAI, with that' }).first()
      if (await aiCard.count()) await aiCard.scrollIntoViewIfNeeded()
      await shoot(page, '7-super-admin-gemini-desk')
      // Change: Gemini or OpenAI, each with its own key (OpenAI picked here, nothing saved).
      if (await aiCard.count()) {
        await aiCard.getByRole('button', { name: 'Change' }).click()
        await aiCard.getByRole('radio', { name: /OpenAI/ }).check()
        await page.waitForTimeout(400)
        const form = await aiCard.innerText()
        step('Super Admin: the AI model card offers Gemini or OpenAI, each with its own saved key', /Provider/.test(form) && /OpenAI API key/.test(form) && /key sk-p…0000/.test(form) && /key AIza…0000/.test(form)
          && await aiCard.getByLabel('Model').inputValue() === 'gpt-4.1-mini', form.slice(0, 600))
        await aiCard.scrollIntoViewIfNeeded()
        await shoot(page, '7b-super-admin-ai-model-form-desk')
      }
      await ctx.close()
    }
    step('screens open without errors', errors.length === 0, errors.join(' | '))
    const approved = await rpc('transition_order_status', { p_order_id: made[0]?.id, p_to: 'CONFIRMED' }, T)
    const aView = await rpc('ai_conversation_view', { p_conversation: conv }, T)
    step('the team approves the order request: the chat moves to Resolved, still linked to the order', approved.status === 200 && aView.body?.queue === 'RESOLVED' && aView.body?.order_request?.approved === true,
      JSON.stringify({ approved: approved.body, view: aView.body }))
    const previewOrders = (await call('GET', '/rest/v1/orders?select=id')).body?.length
    step('Try it made no order', previewOrders === 5, String(previewOrders))
    console.log(shots.join('\n'))
  } catch (e) {
    step('run', false, e.stack ?? String(e))
  } finally {
    await browser?.close().catch(() => {})
    try { writeFileSync(join(OUT, 'runs.json'), JSON.stringify((await call('GET', '/rest/v1/ai_runs?select=status,reply,error,steps,created_at&order=created_at')).body, null, 2)) } catch { /* not up */ }
    dev?.kill('SIGTERM')
    server.close()
    writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2))
    try { writeFileSync(join(OUT, 'runs.json'), JSON.stringify((await call('GET', '/rest/v1/ai_runs?select=status,reply,error,steps,created_at&order=created_at')).body, null, 2)) } catch { /* the Worker is gone */ }
    writeFileSync(join(OUT, 'worker.log'), devLog.slice(-200000))
    const failed = results.filter((x) => !x.ok).length
    console.log(`\n${results.length - failed}/${results.length} passed`)
    process.exit(failed ? 1 : 0)
  }
})()
