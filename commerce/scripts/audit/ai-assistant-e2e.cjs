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
const CLAUDE_KEY = 'sk-ant-LocalStandInKeyOnly00000000000000000000'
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
const bracelet = (charm, metal) => `<ellipse cx="60" cy="66" rx="34" ry="26" stroke="${metal}" stroke-width="2.2" stroke-dasharray="3 2" fill="none"/>${[[-26, -12], [0, -26], [26, -12], [-20, 16], [20, 16]].map(([x, y]) => `<g transform="translate(${60 + x} ${66 + y})" fill="${charm}" stroke="${metal}" stroke-width=".9"><circle cx="-2.6" cy="-2.6" r="2.6"/><circle cx="2.6" cy="-2.6" r="2.6"/><circle cx="-2.6" cy="2.6" r="2.6"/><circle cx="2.6" cy="2.6" r="2.6"/></g>`).join('')}`
const snake = (c) => `<ellipse cx="60" cy="66" rx="34" ry="26" stroke="${c}" stroke-width="5" fill="none"/><ellipse cx="60" cy="66" rx="34" ry="26" stroke="#fff4c8" stroke-width="1" fill="none" stroke-dasharray="2 3" opacity=".8"/>`
const earbuds = `<g fill="#fbfbfd" stroke="#a8a8ad" stroke-width="1.4"><circle cx="46" cy="40" r="7"/><rect x="43.5" y="44" width="5" height="17" rx="2.5"/><circle cx="74" cy="40" r="7"/><rect x="71.5" y="44" width="5" height="17" rx="2.5"/></g><rect x="38" y="68" width="44" height="30" rx="12" fill="#f5f5f7" stroke="#c7c7cc" stroke-width="1.4"/><path d="M38 80 h44" stroke="#c7c7cc" stroke-width="1"/>`
const studs = (c) => `<g fill="${c}"><path d="M40 50 q8 -18 16 0 q-8 18 -16 0Z"/><path d="M64 50 q8 -18 16 0 q-8 18 -16 0Z"/></g><g stroke="#8a6d2c" stroke-width="1"><path d="M48 40 v20"/><path d="M72 40 v20"/></g>`
const IMAGES = [
  ['ring-silver', svg('#ecedf0', ring('#b9bec7', '#ffffff'))],
  ['ring-gold', svg('#f4ecdc', ring('#c9a24a', '#f7e3a6'))],
  ['clover-black', svg('#efe6da', clover('#1d1d1f', '#c9a24a'))],
  ['clover-onyx', svg('#ebe5dc', clover('#2b2f36', '#c9a24a'))],
  ['cuff-silver', svg('#e6e8ec', cuff('#a7adb7'))],
  ['chain-silver', svg('#e3e4e4', chain('#8e9198'))],
  ['studs-gold', svg('#f3ead7', studs('#c9a24a'))],
  ['bracelet-white', svg('#f1ece4', bracelet('#fbfaf7', '#c9a24a'))],
  ['bracelet-black', svg('#ece6dc', bracelet('#1d1d1f', '#c9a24a'))],
  ['bracelet-snake', svg('#f4ecdc', snake('#c9a24a'))],
  // What customers send: a photo of the ring on a table, and a screenshot of the necklace from someone's post.
  ['customer-ring', svg('#8a7a68', `<rect x="0" y="80" width="120" height="40" fill="#6f604f"/>${ring('#c3c7cf', '#fff')}`), 'ring'],
  ['customer-clover', svg('#ffffff', `<rect width="120" height="14" fill="#1877f2"/><circle cx="8" cy="7" r="4" fill="#fff"/><rect x="16" y="5" width="34" height="4" rx="2" fill="#fff" opacity=".8"/><g transform="translate(0 8)">${clover('#202124', '#c9a24a')}</g><rect x="8" y="108" width="60" height="4" rx="2" fill="#ccd0d5"/>`), 'clover'],
  // A screenshot of another shop's post (wireless earbuds): nothing like it in this shop (the owner's live chat, 8 Dec 2026).
  ['customer-earphones', svg('#ffffff', `<rect width="120" height="14" fill="#1877f2"/><circle cx="8" cy="7" r="4" fill="#fff"/><rect x="16" y="5" width="40" height="4" rx="2" fill="#fff" opacity=".8"/>${earbuds}<rect x="8" y="104" width="54" height="4" rx="2" fill="#ccd0d5"/><rect x="8" y="111" width="28" height="4" rx="2" fill="#e4433b"/>`), 'earphones'],
]
const media = (name) => `${base}/media/ai-e2e/${name}.png`
/** Each drawn photo by the SHA-1 of its bytes: an upload to the stand-in Meta says which photo it carried. */
const PHOTO_BY_HASH = {}

async function drawPictures() {
  const dir = join(S, 'dist/media/ai-e2e')
  mkdirSync(dir, { recursive: true })
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 480, height: 480 } })
  for (const [name, markup, label] of IMAGES) {
    await page.setContent(`<html><body style="margin:0">${markup}</body></html>`)
    const png = await page.locator('svg').screenshot({ type: 'png' })
    // The stand-in model reads what a customer photo shows from a note after the picture's end (viewers ignore it).
    const bytes = label ? Buffer.concat([png, Buffer.from(`FAKE-LABEL:${label}`)]) : png
    writeFileSync(join(dir, `${name}.png`), bytes)
    PHOTO_BY_HASH[createHash('sha1').update(bytes).digest('hex')] ??= name
  }
  await browser.close()
}

// ------------------------------------------------------------------ the stand-in Gemini and Meta Graph API
const seen = { gemini: [], geminiModels: [], openai: [], claude: [], claudeKeyChecks: 0, sends: [], uploads: {}, signatureEchoed: false, keyChecks: 0, openaiKeyChecks: 0, deletes: [], hides: [], commentReplies: [],
  // Every AI model busy at once (Google's 503 "overloaded"; OpenAI's 503; Claude is always overloaded here): the owner's live
  // chat on 8 Dec 2026 got no answer while the model failed.
  modelsDown: false, downCalls: 0 }
// WhatsApp voice notes: what they "say" rides inside the bytes, read back by the stand-in transcription.
const VOICE = {
  7000000001: Buffer.concat([Buffer.from('OggS\u0000fake-opus\u0000'), Buffer.from('TRANSCRIPT:আমার অর্ডারটা কোথায় আছে? কবে পাবো?', 'utf8')]),
  7000000002: Buffer.concat([Buffer.from('OggS\u0000fake-opus\u0000'), Buffer.from('TRANSCRIPT:Apu amar order ta kobe pabo?', 'utf8')]),
}
const PROFILES = {
  9001: { first_name: 'Nusrat', last_name: 'Jahan' }, 9002: { first_name: 'Karim', last_name: 'Mia' }, 9003: { first_name: 'Farhana', last_name: 'Rahman' },
  9004: { first_name: 'Tania', last_name: 'Akter' }, 9005: { first_name: 'Sadia', last_name: 'Islam' }, 9006: { first_name: 'Mehedi', last_name: 'Hasan' },
  9007: { first_name: 'Rumana', last_name: 'Chowdhury' }, 9008: { first_name: 'Nabila', last_name: 'Haque' }, 9009: { first_name: 'Shirin', last_name: 'Akter' },
  9400: { first_name: 'Mitu', last_name: 'Akter' }, 9600: { first_name: 'Sharmin', last_name: 'Sultana' }, 9610: { first_name: 'Rubel', last_name: 'Hossain' },
  9620: { first_name: 'Lamia', last_name: 'Akter' }, 9630: { first_name: 'Rima', last_name: 'Sultana' }, 9700: { first_name: 'Sumaiya', last_name: 'Rahman' },
}
const HANDOFF = 'Someone from our team will get back to you as soon as possible.'
let counter = 0
// The Page's posts (Comment replies): a photo post, one with replies turned off, a live video.
const POST1 = `${PAGE}_7001`
const POST2 = `${PAGE}_7002`
const POST3 = `${PAGE}_7003`
const POSTS = {
  [POST1]: { id: POST1, message: 'Ancient Ring: silver with a small red stone. Comment "price" and we will send the details.', full_picture: `${base}/media/ai-e2e/ring-silver.png`,
    permalink_url: `https://www.facebook.com/${POST1}`, created_time: '2026-12-05T10:00:00+0000', status_type: 'added_photos' },
  [POST2]: { id: POST2, message: 'Clover necklace, back in stock', full_picture: `${base}/media/ai-e2e/clover-black.png`, permalink_url: `https://www.facebook.com/${POST2}`,
    created_time: '2026-12-06T10:00:00+0000', status_type: 'added_photos' },
  [POST3]: { id: POST3, message: 'LIVE: new silver collection tonight', full_picture: `${base}/media/ai-e2e/chain-silver.png`, permalink_url: `https://www.facebook.com/${POST3}`,
    created_time: '2026-12-07T10:00:00+0000', status_type: 'added_video' },
}

// The stand-in model for comments (one JSON answer), the trainer's proposals and the Full check's grades.
function fakeComment(sys, user) {
  const comment = /THE COMMENT, by [^:]*: ([\s\S]*)$/.exec(user)?.[1] ?? ''
  const name = /THE COMMENT, by ([^:]*):/.exec(user)?.[1]?.split(' ')[0] ?? ''
  const lang = /Write every reply in (Bangla in Bangla script|English|Banglish)/.exec(sys)?.[1] ?? 'Banglish'
  const product = /PRODUCTS[^:]*:\n- ([^:]+): (৳[0-9,]+)/.exec(user)
  const abusive = /"abusive"/.test(sys) && /\bchor\b/i.test(comment)
  // A private message goes as well (the instructions say so): the reply under the comment points to the inbox.
  const sendsDm = /tell them to check their inbox|the details are in their inbox/.test(sys)
  // "pp": a model that does a poor job. Its private message leaves the price out and its public reply has one, whatever
  // the shop chose; the engine must put both right.
  const lazy = /^pp\b/i.test(comment.trim())
  const pub = lazy ? 'Dam 1250 taka apu'
    : lang.startsWith('Bangla in') ? (sendsDm ? 'ধন্যবাদ! আপনার ইনবক্সে বিস্তারিত পাঠিয়েছি।' : 'ধন্যবাদ আপু!')
    : lang === 'English' ? (sendsDm ? 'Thank you! We sent the details to your inbox.' : 'Thank you!')
    : sendsDm ? 'Thank you apu! Inbox e details pathiyechi.' : 'Thank you apu!'
  const priv = lazy ? `Hi ${name}! Thanks for your interest.`
    : product
    ? (lang.startsWith('Bangla in') ? `${name ? `${name}, ` : ''}${product[1]} এর দাম ${product[2]}। অর্ডার করতে নাম, মোবাইল নম্বর আর ঠিকানা পাঠান।`
      : `Hi ${name}! ${product[1]} er dam ${product[2]}. Order korte apnar naam, mobile number ar address pathan.`)
    : `Hi ${name}! Details ekhane: amader team ekhoni janabe.`
  // What the comment asks, in any words: the price, or to be messaged with it ("inbox", "DM me", "pp").
  return { abusive, abuse_reason: abusive ? 'calls the seller a thief' : null, intent: /price|dam|koto|দাম|inbox|\bdm\b|\bpp\b/i.test(comment) ? 'PRICE' : 'OTHER',
    public_reply: /"public_reply": the reply/.test(sys) ? pub : null, private_reply: /"private_reply": a private message/.test(sys) ? priv : null }
}
function fakeProposal(user) {
  const t = user.replace(/^The owner says: /, '')
  if (/banglish/i.test(t)) return { kind: 'SETTING', key: 'reply_language', value: 'BANGLISH', title: 'Reply in Banglish', reply: 'Okay: I will reply in Banglish.' }
  if (/gift wrap/i.test(t)) return { kind: 'ANSWER', question: 'Gift wrap korben?', answer: 'Ji apu, gift wrap free!', title: 'Gift wrap is free', reply: 'Got it: when they ask about gift wrap, I will say it is free.' }
  if (/wholesale|hand it to the team/i.test(t)) return { kind: 'RULE', text: 'Hand wholesale questions to the team.', target: 'handover_notes', title: 'Wholesale goes to the team', reply: 'Okay: wholesale questions go to your team.' }
  return { kind: 'RULE', text: t, target: 'shop_notes', title: t.slice(0, 60), reply: `Okay: ${t}` }
}
function fakeGrades(user) {
  const items = [...user.matchAll(/(\d+)\. Customer: [^\n]*\n {3}Assistant: ([^\n]*)/g)]
  return { results: items.map((m) => ({ i: Number(m[1]), score: m[2] === '(no reply)' ? 20 : /Ji\.$/.test(m[2]) ? 55 : 85,
    verdict: m[2] === '(no reply)' ? 'No reply' : /Ji\.$/.test(m[2]) ? 'Too short' : 'Good, from the shop\'s facts',
    teach: /Ji\.$/.test(m[2]) ? 'Answer the question itself, then offer to help with an order' : null })) }
}

function labelOf(b64) {
  const s = Buffer.from(b64, 'base64').toString('latin1')
  return /FAKE-LABEL:([a-z]+)/.exec(s)?.[1] ?? null
}
const json = (v) => [{ text: JSON.stringify(v) }]
const textOf = (c) => (c?.parts ?? []).filter((p) => typeof p.text === 'string').map((p) => p.text).join(' ')

function fakeGemini(body) {
  const first = body.contents?.[0]
  const sys = body.systemInstruction?.parts?.[0]?.text ?? ''
  if (/^You answer comments on/.test(sys)) return json(fakeComment(sys, textOf(first)))
  if (/train its AI sales assistant/.test(sys)) return json(fakeProposal(textOf(first)))
  if (/^You check the replies of/.test(sys)) return json(fakeGrades(textOf(first)))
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
    // The owner's live chat: another shop's earphones got "Leaf Open Ring Gold ache". A guess this weak is no match.
    if (label === 'earphones') {
      const p = find(/Ancient Ring/)
      return json({ description: 'White wireless earbuds in a charging case, a screenshot of another shop\'s post', matches: p ? [{ product: p.n, confidence: 0.31, why: 'round shape' }] : [] })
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
  // An order placed in this chat, and "2 ta nibo" after it: its quantity changes.
  const lastOrder = /Last order placed in this chat: (\S+?)\./.exec(system)?.[1]
  const qty = /^(\d) ta (nibo|lagbe|den)\b/i.exec(customerWords)?.[1]
  const number = /\b(\d{4})\b/.exec(latest)?.[1]
  const phone = /\b(01[3-9]\d{8})\b/.exec(latest)?.[1]

  // What a model reads in the customer's words (the engine reads none of them itself): the kind of product they want to
  // see, in English, whatever the language or the spelling.
  const KINDS = [['earring', /(earrings?|kaner dul|কানের দুল)/i], ['bracelet', /(bracelets?|ব্রেসলেট)/i], ['necklace', /(necklaces?|lockets?|লকেট|নেকলেস)/i], ['ring', /(\brings?\b|rinh|rimg|angti|আংটি)/i]]
  const kindIn = (text) => KINDS.find(([, re]) => re.test(text))?.[0] ?? null
  const SEE = /(ache|\base\b|আছে|dekha|দেখান|দেখাও|\bchai\b|চাই|lagbe|\bshow\b|\bpics?\b|photo|chobi|ছবি|\bnibo\b|\bnebo\b|do you have)/i

  if (!last) {
    // The shop's greeting goes first (the instructions say so): a customer who only said hello gets nothing more, and
    // the model says that with the word it was given. (What a real model reads; the engine keeps no list of hellos.)
    if (/reply with the single word NONE/.test(system) && /^(hi+|hello+|hey+|hlw|salam|assalamu ?alaikum|হাই|হ্যালো|সালাম)[.!? ]*$/i.test(customerWords)) return say('NONE')
    // "Etar pic dao" with nothing in the chat it could mean (a new session after 12 hours away): it asks which product.
    if (/\b(etar|eitar|oitar)\b.*\b(pic|photo|chobi)\b/i.test(customerWords) && !focus && !kindIn(allUser)) {
      return say(t('কোন প্রোডাক্টের ছবি চান? নামটা বলবেন?', 'Kon product er pic chan apu? Naam ta bolben?', 'Which product would you like a picture of?'))
    }
    // Photos of the last answer were still on their way when the customer wrote (the instructions say so). An "ok" asks
    // for nothing else, so the model sends the ones that did not go; a product chosen is answered as usual, below.
    if (/were still on their way when the customer wrote/.test(system) && /^(ok|okay|hmm|wow|nice|thik ache)[.! ]*$/i.test(customerWords)) {
      return call('send_product_photos', { more: true })
    }
    // The owner's video (8 Dec 2026): "Give all rpdot pic and price" (every product), "SHOW ME RINH" (rings), typos and
    // all: the model asks for every product of what it understood.
    if (/\b(rpdot|prodcut|all product|sob product|ki ki product)\b/i.test(latest)) return call('send_product_photos', { all: true })
    if (/show me (all )?(rinh|rimg|ribg)/i.test(latest)) return call('send_product_photos', { query: 'ring' })
    // "1007 order, 0171…": the order number with the mobile number on it.
    if (phone && number && /(order|অর্ডার)/.test(low)) return call('find_orders', { order_number: number, phone })
    // A mobile number alone, after an order was asked about: the model looks that order up with the number they gave.
    if (phone && /^[+\d\s-]{11,16}$/.test(customerWords)) {
      const asked = /\b(\d{4})\s*order/i.exec(allUser)?.[1]
      return call('find_orders', { ...(asked ? { order_number: asked } : {}), phone })
    }
    // "7777 order ?" alone: the mobile number on the order is asked for (as the live assistant did).
    if (number && /(order|অর্ডার)/.test(low) && !phone && latest.replace(/\[m\d+\]\s*/g, '').trim().split(/\s+/).length <= 3) {
      return say(t('অর্ডারের মোবাইল নম্বরটা দিন।', 'Order er mobile number ta din please.', 'Please send the mobile number on the order.'))
    }
    // A payment screenshot with the transaction ID: passed to the team.
    const trx = /trx ?id[:\s]*([a-z0-9]{6,20})/i.exec(latest)?.[1]
    if (trx) return call('submit_payment_proof', { method: 'bKash', transaction_id: trx.toUpperCase(), amount: Number(/(\d{2,5}) ?(taka|tk)/i.exec(latest)?.[1] ?? 0) || undefined })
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
    // Showing products is the model's decision: "ring ache?", "Bracelet dekhao", "akta bracelet chai", "কানের দুল আছে?" →
    // every product of that kind, with the budget they gave; "Pic" or "aro dekhan" after products were shown → those
    // again, or the next ones. A product named in full ("Ancient Ring silver size 7 nibo") is a choice, not a question.
    const shownBefore = /Products you last showed: ([^,(]+?)(?: \(up to ৳(\d+)\))?, \d+ of them(?:; (\d+) more)?/.exec(system)
    const namedProduct = /\b[A-Z][a-z]+ (?:Ring|Necklace|Pendant|Earrings|Bracelet)\b/.test(customerWords)
    const budget = /(\d{3,5})\s*(?:tk|taka)?\s*er moddhe/i.exec(customerWords)?.[1]
    if (shownBefore && /^(aro|more|baki)\b/i.test(customerWords)) return call('send_product_photos', { more: true })
    if (shownBefore && /^pics?( of all)?[.!?]*$/i.test(customerWords)) {
      return call('send_product_photos', /shop's products/.test(shownBefore[1]) ? { all: true }
        : { query: shownBefore[1].trim().toLowerCase(), ...(shownBefore[2] ? { max_price: Number(shownBefore[2]) } : {}) })
    }
    const kind = kindIn(customerWords)
    if (kind && SEE.test(customerWords) && !namedProduct && !(focus && /\b(ta|ti)\b/.test(low))) {
      return call('send_product_photos', { query: kind, ...(budget ? { max_price: Number(budget) } : {}) })
    }
    // "Cancel koren": their order (or the summary still waiting) is cancelled; the engine tells the customer.
    if (/\b(cancel|batil)\b|বাতিল/i.test(customerWords)) return call('cancel_order', { ...(number ? { order_number: number } : {}), words: customerWords })
    // "2 ta nibo" after an order was placed in this chat: the quantity of that order changes (a summary first).
    if (lastOrder && qty && focus && !pendingNew && !pendingChange) return call('get_product', { product_id: focus[2] })
    if (pendingNew && yes) return call('place_order', { confirmation: customerWords })
    if (pendingChange && yes) return call('apply_order_change', { confirmation: customerWords })
    if (/(change|bodlate|bodle|poriborton)/.test(low)) {
      const address = latest.split(':').slice(1).join(':').trim()
      return call('prepare_order_change', { ...(number ? { order_number: number } : {}), ...(address ? { address } : {}) })
    }
    // "Ata" sent as a reply to the shop's photo of a product: that product is chosen.
    if (focus && /replying to your message: the photo of/.test(latest)) return call('get_product', { product_id: focus[2] })
    if ((/(order|অর্ডার)/.test(low) || number) && /(kothay|koi|kobe|status|staus|track|khobor|কোথায়|কবে)/.test(low)) {
      return call('find_orders', { ...(number ? { order_number: number } : {}), ...(phone ? { phone } : {}) })
    }
    // "kobe pabo?" alone: their order (found from the chat itself).
    if (/^(kobe pabo|kobe asbe|কবে পাবো)/i.test(customerWords)) return call('find_orders', {})
    // A chat from an ad: "price koto?" means the ad's product (found by the ad's words).
    const adTitle = /WHERE THIS CHAT STARTED[\s\S]*?\nTitle: "([^"]+)"/.exec(system)?.[1]
    if (adTitle && !focus && /(price|dam) koto/.test(low)) return call('search_products', { query: adTitle.split(/\s+/).slice(0, 2).join(' ') })
    // The shop's documents: the answer from the passage it was given.
    const passage = /FROM THE SHOP'S DOCUMENTS[^\n]*\nPassage 1 \(([^)]*)\):\n([^\n]+)/.exec(system)
    if (passage && /(return|ferot)/.test(low)) return say(t(`জি: ${passage[2]}`, `Ji apu: ${passage[2]}`, passage[2]))
    if (focus && (/(price|dam|koto|nibo|nebo)/.test(low) || phone)) return call('get_product', { product_id: focus[2] })
    // "Ancient Ring silver size 7 nibo" after the cards: the product by its name.
    const named = /\b([A-Z][a-z]+ (?:Ring|Necklace|Pendant|Earrings))\b/.exec(customerWords)?.[1]
    if (named && /(nibo|nebo)/.test(low)) return call('search_products', { query: named })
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
      if (/More than one/.test(r.advice)) {
        const names = r.matches.map((m) => m.name)
        // Its question goes along (message): after the photos nothing more is asked of the model.
        return call('send_product_photos', { product_ids: r.matches.map((m) => m.product_id),
          message: t(`দুটো ডিজাইন প্রায় একই রকম: ${names.join(' আর ')}। আপনি কোনটা চাইছেন?`, `Duita design pray eki rokom: ${names.join(' ar ')}. Apni kon ta chacchen?`, `Two designs look alike: ${names.join(' and ')}. Which one do you mean?`) })
      }
      return call('get_product', { product_id: r.matches[0].product_id })
    }
    case 'send_product_photos':
      // Asked to read the chat again before the whole shop goes: the kind they named, or every product when their own
      // words ask for it.
      if (r.check) {
        const named = (r.kinds ?? []).map((k) => kindIn(k)).filter(Boolean)
        return /\b(rpdot|prodcut|all product|sob product|ki ki product)\b/i.test(latest) || !named.length ? call('send_product_photos', { all: true, sure: true })
          : call('send_product_photos', { query: named[named.length - 1] })
      }
      // Reached only when nothing could be shown (none of the kind, none fits, all of them seen already).
      return say(r.say ?? t('দুঃখিত, এটা এখন নেই।', 'Dukkhito apu, eta ekhon nei.', 'Sorry, we do not have that right now.'))
    case 'get_product': {
      const p = r
      if (lastOrder && qty && !pendingNew && !pendingChange) {
        const v = (p.variants ?? []).find((x) => x.in_stock) ?? p.variants?.[0]
        if (v) return call('prepare_order_change', { order_number: lastOrder, items: [{ variant_id: v.variant_id, quantity: Number(qty) }] })
      }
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
        // "01743644301, College road, …": no name given (the chat's own name is used).
        return call('prepare_order', { items: [{ variant_id: pick.variant_id, quantity: 1 }], ...(/\d{6,}/.test(name) ? {} : { customer_name: name.trim() }), phone,
          address: address.replace(/,?\s*coupon\s+\S+/i, ''), ...(coupon ? { coupon_code: coupon } : {}) })
      }
      // The product is chosen: prepare_order with it right away (the prompt's rule); the shop's own question for the
      // details goes to the customer.
      if ((/(nibo|nebo)/.test(low) || /replying to your message: the photo of/.test(latest)) && pick) return call('prepare_order', { items: [{ variant_id: pick.variant_id, quantity: 1 }] })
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
      // As the live model did on 8 Dec 2026: told there is no order on the number given, it wrote about the chat's other
      // order anyway ("Order 1003: cancel hoyeche."); the engine must say there is none.
      if (r.say) return say('Order 1003: cancel hoyeche.')
      if (!r.found) return say(t('অর্ডার নম্বর আর অর্ডারের মোবাইল নম্বরটা দিন।', 'Order number ar order er mobile number ta din please.', 'Please send the order number and the mobile number used on it.'))
      if (r.found > 1 && !number) return say(t(`আপনার ${r.found}টা অর্ডার পাচ্ছি: ${r.orders.map((o) => o.order_number).join(', ')}। কোনটার কথা জানতে চান?`, `Apnar ${r.found} ta order pacchi: ${r.orders.map((o) => o.order_number).join(', ')}. Kon ta jante chan?`, `I found ${r.found} orders: ${r.orders.map((o) => o.order_number).join(', ')}. Which one?`))
      const o = r.orders[0]
      return say(`${o.status_line}${o.tracking_link && !o.status_line.includes(o.tracking_link) ? ` ${o.tracking_link}` : ''}`)
    }
    case 'cancel_order':
      return say(r.reason ?? '')
    case 'prepare_order_change':
      if (r.can_change === false) return say(`${r.reason} ${t('চাইলে আমি টিমকে জানিয়ে দিতে পারি।', 'Chaile ami team ke janiye dite pari.', 'I can pass your request to the team if you like.')}`)
      if (r.summary) return say(t('এই পরিবর্তনটা কনফার্ম করবেন?', 'Ei change ta confirm korben?', 'Shall I make this change?'))
      if (r.needs?.length) return say(t('অর্ডার নম্বর আর অর্ডারে দেওয়া মোবাইল নম্বরটা দিন, চেক করে দেখছি।', 'Order number ar order e deya mobile number ta din please, check kore dekhchi.', 'Please send the order number and the mobile number used on the order, and I will check.'))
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
    case 'submit_payment_proof':
      return r.submitted ? say(t('ধন্যবাদ, পেয়েছি।', 'Dhonnobad apu, peyechi.', 'Thank you, got it.')) : say(t('পেমেন্টের স্ক্রিনশটটা দিন।', 'Payment er screenshot ta din please.', 'Please send the payment screenshot.'))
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
  const buf = Buffer.concat(chunks)
  const raw = buf.toString('utf8')
  const url = new URL(req.url, fake)
  const reply = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type })
    res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body))
  }
  try {
    if (url.pathname.startsWith('/v1beta/models/')) {
      if (req.headers['x-goog-api-key'] !== GEMINI_KEY) return reply(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } })
      const model = decodeURIComponent(url.pathname.slice('/v1beta/models/'.length).split(':')[0])
      seen.geminiModels.push(model)
      if (req.method === 'GET') { seen.keyChecks++; return reply(200, { name: `models/${model}`, displayName: model }) }
      // As Google answers a new key since 2026: gemini-2.5-flash is closed to it, and Google names the replacement.
      if (model === 'gemini-2.5-flash') {
        return reply(404, { error: { code: 404, status: 'NOT_FOUND', message: 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements.' } })
      }
      const body = JSON.parse(raw)
      // Super Admin's Check & save: one tiny request.
      if (textOf(body.contents?.[0]) === 'Reply with the word OK.') { seen.keyChecks++; return reply(200, { candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] }) }
      if (seen.modelsDown) { seen.downCalls++; return reply(503, { error: { code: 503, message: 'The model is overloaded. Please try again later.', status: 'UNAVAILABLE' } }) }
      const parts = fakeGemini(body)
      seen.gemini.push({ body, parts })
      return reply(200, { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: Math.round(raw.length / 4), candidatesTokenCount: 40 } })
    }
    // Claude: its key check (the model looked up) and, for the fallback test, an API that is overloaded right now.
    if (url.pathname.startsWith('/anthropic/v1/')) {
      const key = req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '')
      if (key !== CLAUDE_KEY) return reply(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })
      const path = url.pathname.slice('/anthropic/v1/'.length)
      if (req.method === 'GET' && path.startsWith('models/')) {
        seen.claudeKeyChecks++
        return reply(200, { type: 'model', id: decodeURIComponent(path.slice('models/'.length)), display_name: 'Claude Haiku 5.5', created_at: '2026-01-01T00:00:00Z' })
      }
      if (req.method === 'POST' && path === 'messages') {
        seen.claude.push(JSON.parse(raw))
        return reply(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })
      }
      return reply(404, { type: 'error', error: { type: 'not_found_error', message: 'not here' } })
    }
    if (url.pathname.startsWith('/openai/v1/')) {
      if (req.headers.authorization !== `Bearer ${OPENAI_KEY}`) return reply(401, { error: { message: 'Incorrect API key provided: sk-proj-****. You can find your API key at https://platform.openai.com/account/api-keys.', type: 'invalid_request_error', code: 'invalid_api_key' } })
      const path = url.pathname.slice('/openai/v1/'.length)
      if (req.method === 'GET' && path.startsWith('models/')) { seen.openaiKeyChecks++; return reply(200, { id: decodeURIComponent(path.slice('models/'.length)), object: 'model', owned_by: 'openai' }) }
      if (req.method === 'POST' && seen.modelsDown) { seen.downCalls++; return reply(503, { error: { message: 'The engine is currently overloaded, please try again later', type: 'server_error' } }) }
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
      // A product photo uploaded as a file first (Messenger and Instagram: message_attachments; WhatsApp: media), then
      // sent by its id.
      if (req.method === 'POST' && (path.endsWith('/message_attachments') || path.endsWith('/media'))) {
        const form = await new Response(buf, { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData()
        const file = form.get('filedata') ?? form.get('file')
        const bytes = Buffer.from(await file.arrayBuffer())
        const id = `upload_${++counter}`
        seen.uploads[id] = { account: path.split('/')[0], photo: PHOTO_BY_HASH[createHash('sha1').update(bytes).digest('hex')] ?? null, size: bytes.length, mime: file.type, platform: form.get('platform'),
          data: bytes.toString('base64') }
        return reply(200, path.endsWith('/media') ? { id } : { attachment_id: id })
      }
      if (req.method === 'POST' && path.endsWith('/messages')) {
        const b = JSON.parse(raw)
        // Slowed down for the chats where the customer writes while photos are still arriving (real ones take seconds).
        if (seen.slowSends) await sleep(seen.slowSends)
        const n = ++counter
        // A private reply to a comment goes by the comment's id; Meta answers with the person's id.
        const to = b.recipient?.id ?? (b.recipient?.comment_id ? `comment:${b.recipient.comment_id}` : b.to)
        // A customer who cannot be reached any more (they blocked the Page): Meta refuses every message to them.
        if (seen.refuseTo && to === seen.refuseTo) {
          seen.refused = (seen.refused ?? 0) + 1
          return reply(400, { error: { message: "(#551) This person isn't available right now.", type: 'OAuthException', code: 551 } })
        }
        // Meta has put the Page on hold (the owner's live chat, 9 Dec 2026): every send is refused, from the team too.
        if (seen.restricted) {
          seen.restrictedSends = (seen.restrictedSends ?? 0) + 1
          return reply(400, { error: { message: '(#10) Messaging is restricted', type: 'OAuthException', code: 10, error_subcode: 2018300, fbtrace_id: 'E2ETrace77',
            error_user_msg: 'You are temporarily restricted from sending messages. Learn more about when and why we restrict messaging.' } })
        }
        const uploadId = b.message?.attachment?.payload?.attachment_id ?? b.image?.id
        const upload = seen.uploads[uploadId]
        seen.sends.push({ id: `m_out_${n}`, account: path.split('/')[0], to, text: b.message?.text ?? b.text?.body ?? b.image?.caption ?? null,
          // A photo by its upload: the drawn photo it carried (ring-silver …).
          image: upload ? `upload:${upload.photo}` : b.message?.attachment?.payload?.url ?? b.image?.link ?? null, photo: upload?.photo ?? null, upload_id: upload ? uploadId : null,
          // Products as cards (Messenger and Instagram's generic template).
          cards: b.message?.attachment?.type === 'template' ? b.message.attachment.payload.elements : null, at: Date.now() })
        return reply(200, { recipient_id: b.recipient?.comment_id ? `psid-${b.recipient.comment_id}` : b.recipient?.id ?? b.to, message_id: `m_out_${n}`,
          messaging_product: 'whatsapp', messages: [{ id: `wamid.out.${n}` }] })
      }
      // Comments: a public reply under one, hiding one, deleting one.
      if (req.method === 'POST' && path.endsWith('/comments')) {
        seen.commentReplies.push({ to: path.split('/')[0], text: JSON.parse(raw).message, at: Date.now() })
        return reply(200, { id: `reply_${++counter}` })
      }
      if (req.method === 'DELETE') { seen.deletes.push(path); return reply(200, { success: true }) }
      if (req.method === 'POST' && !path.includes('/')) {
        const b = JSON.parse(raw || '{}')
        if (b.is_hidden === true || url.searchParams.get('hide') === 'true') seen.hides.push(path)
        return reply(200, { success: true })
      }
      // The Page's posts, a post, and the live video's video.
      if (req.method === 'GET' && path === `${PAGE}/posts`) return reply(200, { data: Object.values(POSTS).map((x) => ({ ...x, is_published: true })) })
      if (req.method === 'GET' && POSTS[path]) {
        if ((url.searchParams.get('fields') ?? '').startsWith('attachments')) return reply(200, path === POST3 ? { attachments: { data: [{ type: 'video_inline', target: { id: '9707' } }] } } : { attachments: { data: [] } })
        return reply(200, POSTS[path])
      }
      if (req.method === 'GET' && path === '9707') return reply(200, { id: '9707', live_status: 'LIVE' })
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
const rpc = async (fn, args, token) => {
  // The server's own lookups read the published training: publish what waits first, as before a customer's message.
  if (!token && /^ai_(product_search|product_recommend|catalog_brief)/.test(fn)) await publishTraining()
  return call('POST', `/rest/v1/rpc/${fn}`, { body: args, ...(token ? { token, key: ANON } : {}) })
}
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
// Training is a draft until it is published (SQL 12). The scenarios below teach the assistant and then expect customers to get
// it, as an owner who pressed Publish would: before each webhook, what waits in the draft is published. `holdPublish` keeps a
// draft unpublished for the check that a draft changes nothing for customers.
let publishToken = null
let holdPublish = false
async function publishTraining() {
  if (!publishToken || holdPublish) return
  const view = await rpc('ai_training_view', {}, publishToken)
  if (view.status !== 200 || !view.body) return
  if (!view.body.published || (view.body.unpublished?.total ?? 0) > 0) await rpc('ai_training_publish', {}, publishToken)
}
async function hook(payload) {
  await publishTraining()
  const raw = JSON.stringify(payload)
  const res = await fetch(`${base}/functions/v1/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', META.app_secret).update(raw).digest('hex')}` }, body: raw })
  return res.status
}
const messenger = (psid, mid, message) => ({ object: 'page', entry: [{ id: PAGE, time: Date.now(), messaging: [{ sender: { id: psid }, recipient: { id: PAGE }, timestamp: Date.now(), message: { mid, ...message } }] }] })
const instagram = (igsid, mid, text) => ({ object: 'instagram', entry: [{ id: IG, time: Date.now(), messaging: [{ sender: { id: igsid }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, text } }] }] })
const whatsapp = (from, name, id, msg) => ({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value: {
  messaging_product: 'whatsapp', metadata: { display_phone_number: '8801300000000', phone_number_id: WA_PHONE }, contacts: [{ profile: { name }, wa_id: from }],
  messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] } }] }] })

/**
 * The products sent one by one: each photo (an uploaded file, a link, or a card's picture) with the words sent with it
 * (WhatsApp's caption) or right after it (Messenger and Instagram send them as a second message).
 */
const productsIn = (out) => {
  const list = []
  for (let i = 0; i < out.length; i++) {
    const x = out[i]
    if (x.cards) { for (const c of x.cards) list.push({ photo: c.image_url ?? null, title: c.title, subtitle: c.subtitle, url: c.buttons?.[0]?.url ?? null }); continue }
    if (!x.image) continue
    const next = out[i + 1]
    const words = x.text ?? (next && !next.image && !next.cards ? next.text : null) ?? ''
    if (!x.text && words) i++
    // Name, price (one line, or each colour on its own line: "• Silver: ৳1,250"), the main feature when the product's
    // description gives one, its link.
    const lines = words.split('\n')
    const url = lines.find((l) => /^https?:\/\//.test(l)) ?? null
    const rest = lines.filter((l) => l !== url)
    let at = 1
    const price = []
    if (rest[1]?.startsWith('• ')) { while (rest[at]?.startsWith('• ')) price.push(rest[at++]) } else if (rest[1] !== undefined) { price.push(rest[1]); at = 2 }
    list.push({ photo: x.photo ?? x.image, title: rest[0], subtitle: price.join('\n'), feature: rest[at] ?? null, url, id: x.id })
  }
  return list
}
/**
 * The customer's side of a Messenger chat, drawn from what the stand-in Meta received: the shop's texts and the photo
 * bytes it uploaded (left), the customer's own messages (right, blue).
 */
const messengerPage = (shop, items) => {
  const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const rows = items.map((x) => (x.photo
    ? `<div class="row${x.me ? ' me' : ''}"><img class="ph" src="data:${x.mime};base64,${x.photo}" alt=""></div>`
    : `<div class="row${x.me ? ' me' : ''}"><div>${x.reply ? `<div class="q">Replying to ${esc(x.reply)}</div>` : ''}<div class="b">${esc(x.text)}</div></div></div>`)).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;font:15px/1.38 -apple-system,'Segoe UI',Roboto,'Noto Sans','Noto Sans Bengali',sans-serif;background:#fff;color:#050505}
    header{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid #e4e6eb;background:#fff}
    .av{width:36px;height:36px;border-radius:50%;background:#e4e6eb;display:grid;place-items:center;font-weight:600}
    .name{font-weight:600}.sub{font-size:12px;color:#65676b}
    main{padding:12px 12px 24px;display:flex;flex-direction:column;gap:6px}
    .row{display:flex}.row.me{justify-content:flex-end}
    .b{max-width:78%;padding:8px 12px;border-radius:18px;white-space:pre-wrap;overflow-wrap:anywhere;background:#f0f0f0}
    .me .b{background:#0084ff;color:#fff}
    .row>div{display:flex;flex-direction:column;align-items:flex-start;max-width:78%}.me>div{align-items:flex-end}.row>div>.b{max-width:100%}
    .q{font-size:12px;color:#65676b;margin:0 12px 2px;padding-left:8px;border-left:2px solid #ccd0d5}
    .ph{width:62%;border-radius:18px;border:1px solid #e4e6eb}
  </style></head><body><header><div class="av">${esc(shop.slice(0, 1))}</div><div><div class="name">${esc(shop)}</div>
  <div class="sub">Messenger · what the customer received (stand-in Meta)</div></div></header><main>${rows}</main></body></html>`
}
const conversationOf = async (thread) => (await call('GET', `/rest/v1/inbox_conversations?thread_key=eq.${thread}&select=id`)).body?.[0]?.id
// Each run ends with a "trace" step (which messages it answered, which model, what was delivered): kept apart from
// the steps the model took, so the checks on what it looked up read as before.
const runsOf = async (conv) => ((await call('GET', `/rest/v1/ai_runs?conversation_id=eq.${conv}&select=id,status,reply,error,steps,order_id&order=created_at`)).body ?? [])
  .map((run) => ({ ...run, trace: (run.steps ?? []).find((x) => x.tool === 'trace') ?? null, steps: (run.steps ?? []).filter((x) => x.tool !== 'trace') }))
/**
 * Waits until every product of an answer has gone. Products left after a server call wait in the database, which
 * calls the server back for them (ai_kick, pg_net). The local database cannot call anyone, so when products wait and
 * nothing is being sent, that call is made here, as the database would make it.
 */
async function restSent(conv, limit = 40000) {
  let quiet = 0
  for (let waited = 0; waited < limit; waited += 500) {
    const n = seen.sends.length
    const left = conv ? (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${conv}&select=unsent`)).body?.[0]?.unsent : null
    await sleep(500)
    quiet = seen.sends.length === n ? quiet + 1 : 0
    if (!left && quiet) return true
    if (left && quiet >= 2) {
      quiet = 0
      await fetch(`${base}/functions/v1/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` },
        body: JSON.stringify({ action: 'ai_continue', conversation_id: conv, merchant_id: M1 }) }).catch(() => null)
    }
  }
  return false
}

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
  if (expectRun) {
    await sleep(600)
    // Products that did not fit in one server call go in the next ones: wait until nothing is left and nothing more comes.
    await restSent(conv)
  }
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
        '--var', `PLATFORM_URL:${base}`, '--var', `FUNCTIONS_URL:${base}/functions/v1`, '--var', `GEMINI_API_URL:${fake}/v1beta`, '--var', `OPENAI_API_URL:${fake}/openai/v1`, '--var', `ANTHROPIC_API_URL:${fake}/anthropic`, '--var', `META_GRAPH_URL:${fake}`],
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
    publishToken = T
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
    // gemini-2.5-flash, closed to new keys: refused at once, naming the model to type (nothing saved).
    const closed = await fn('platform-admin', { action: 'ai_service_save', enabled: true, model: 'gemini-2.5-flash', instagram_approved: false, api_key: GEMINI_KEY }, platform.access_token)
    const statusClosed = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('Super Admin: a model the key may not use (gemini-2.5-flash, closed to new keys) is refused at Check & save, naming gemini-3.5-flash-lite',
      closed.status === 422 && /Type gemini-3\.5-flash-lite as the model/.test(JSON.stringify(closed.body)) && statusClosed.body?.has_key === false, JSON.stringify([closed, statusClosed.body]))
    const good = await fn('platform-admin', { action: 'ai_service_save', enabled: true, model: 'gemini-3.5-flash-lite', instagram_approved: false, api_key: GEMINI_KEY }, platform.access_token)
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
      style_example: 'Ji apu, ei ring ta available. Size bolle ami check kore dicchi.',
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
    step('"silver ta nibo, size 7": the shop\'s own question for the details, the name first (the Messenger name is never used as the order\'s name)', r.run?.status === 'REPLIED'
      && r.text.endsWith('Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)') && (r.run?.steps ?? []).some((x) => x.tool === 'prepare_order'), r.text)

    r = await say(A, messenger(A, 'm.a4', { text: 'Nusrat Jahan, 01839382035, House 12, Road 5, Shewrapara, Mirpur, Dhaka' }))
    const conv = r.conv
    const pendingRow = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${conv}&select=pending`)).body?.[0]?.pending
    step('details → an itemized summary with the delivery charge and total in taka (sent before any order)', r.run?.status === 'REPLIED' && /Ancient Ring/.test(r.text) && /৳1,250/.test(r.text) && /৳80/.test(r.text) && /৳1,330/.test(r.text)
      && pendingRow?.kind === 'NEW_ORDER' && !!pendingRow?.presented_at && (await call('GET', `/rest/v1/orders?customer_phone=eq.01839382035&select=id`)).body?.length === 0, JSON.stringify({ text: r.text, pendingRow }))
    step('the summary goes exactly as made, in Banglish: each product, the products\' price, the delivery charge, the total; it asks for the yes itself',
      /• Ancient Ring \(Silver \/ 7\) × 1: ৳1,250\nProduct er dam: ৳1,250\nDelivery charge[^:]*: ৳80\nTotal: ৳1,330 \(cash on delivery\)/.test(r.text) && /Order confirm korte "ji" ba "yes" likhun/.test(r.text) && !/Shall I place/.test(r.text), r.text)

    const confirm = messenger(A, 'm.a5', { text: 'ji confirm' })
    r = await say(A, confirm)
    const made = (await call('GET', `/rest/v1/orders?customer_phone=eq.01839382035&select=id,order_number,web_number,status,total_amount,delivery_charge,confirmed_at,idempotency_key`)).body ?? []
    step('"ji confirm" → one order, its real number in the reply', made.length === 1 && r.text.includes(made[0].order_number) && Number(made[0].total_amount) === 1330 && made[0].confirmed_at === null
      && /^ai:/.test(made[0].idempotency_key ?? ''), JSON.stringify({ made, text: r.text }))
    const link = (await call('GET', `/rest/v1/inbox_conversations?id=eq.${conv}&select=linked_order_id`)).body?.[0]?.linked_order_id
    const attribution = (await call('GET', `/rest/v1/order_attributions?order_id=eq.${made[0]?.id}&select=channel,source`)).body?.[0]
    step('the order goes to Web Orders, linked to the chat, source Messenger', !!made[0]?.id && link === made[0].id && attribution?.channel === 'messaging', JSON.stringify({ link, attribution }))
    const reqView = await rpc('ai_conversation_view', { p_conversation: conv }, T)
    step('a confirmed order with every detail is one order request linked to the chat (Unified Inbox → Order requests)',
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
    // Each product on its own: its photo uploaded as a file, then its name and price; then the question.
    const pics = productsIn(r.out)
    const picNames = pics.map((x) => `${x.title} ${x.subtitle}`).join(' | ')
    step('a screenshot like two products: both photos sent, each with its price, the customer asked which one', r.run?.status === 'REPLIED' && pics.length === 2
      && pics.map((x) => x.photo).join() === 'clover-black,clover-onyx' && /Clover Necklace Black Dam ৳549/.test(picNames) && /Clover Necklace Onyx Dam ৳599/.test(picNames) && /kon ta/i.test(r.text)
      && r.out.findIndex((x) => x.image || x.cards) < r.out.findIndex((x) => /kon ta/i.test(x.text ?? '')), JSON.stringify(r.out))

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

    // =========================================================== "ring ache?": yes, with each product's name and price
    // The AI model decides (one round: it asks for every ring); the engine reads none of the customer's words itself.
    const geminiBeforeRing = seen.gemini.length
    r = await say('7002', instagram('7002', 'ig.r1', 'ring ache?'))
    const igRing = productsIn(r.out)
    step('"ring ache?" (the owner\'s video): the AI asks for every ring in one round, and each goes as its photo with its name, each colour with its price and its feature, then which one; no list before; the stud earrings left out',
      r.run?.status === 'REPLIED' && seen.gemini.length === geminiBeforeRing + 1 && r.out.length === 3 && igRing.length === 1 && igRing[0].photo === 'ring-silver'
        && igRing[0].title === 'Ancient Ring' && igRing[0].subtitle === '• Silver: ৳1,250\n• Gold: ৳1,450' && r.out[2].text === 'Eta order korte chan?' && !/Earrings/.test(r.text)
        && (r.run?.steps ?? []).some((x) => x.tool === 'send_product_photos' && x.args?.query === 'ring')
        && Object.values(seen.uploads).some((u) => u.platform === 'instagram' && u.photo === 'ring-silver'), JSON.stringify({ status: r.run?.status, gemini: seen.gemini.length - geminiBeforeRing, out: r.out, steps: (r.run?.steps ?? []).map((x) => [x.tool, x.args]) }))
    r = await say('7003', instagram('7003', 'ig.d1', 'কানের দুল আছে?'))
    const dul = productsIn(r.out)
    step('"কানের দুল আছে?": the earrings as their photo with the price in Bangla digits, then whether to order them', r.run?.status === 'REPLIED' && r.out[0]?.image
      && dul[0]?.photo === 'studs-gold' && dul[0]?.title === 'Leaf Stud Earrings Gold' && dul[0]?.subtitle === 'দাম ৳২৯৯' && r.out.at(-1)?.text === 'এটা অর্ডার করতে চান?',
      JSON.stringify({ status: r.run?.status, out: r.out }))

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
    step('it shows in Unified Inbox → Unreplied, the assistant paused in that chat', gView.body?.queue === 'UNREPLIED' && gView.body?.mode === 'HUMAN' && !!gView.body?.handoff_sent_at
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
    step('it waits in Unified Inbox → Pre-orders, written down for the team, the assistant paused there', pView?.queue === 'PREORDER' && pView?.mode === 'HUMAN'
      && /Moon Pendant Gold × 1\. Shirin Akter, 01711000702\. House 4, Road 2, Dhanmondi, Dhaka/.test(pView?.preorder_note ?? '') && (pRow?.labels ?? []).includes('Pre-order')
      && ((await rpc('ai_inbox_list', { p: { queue: 'PREORDER' } }, T)).body?.items ?? []).some((x) => x.id === pConv), JSON.stringify({ pView, pRow }))

    const aiCounts = (await rpc('ai_inbox_counts', {}, T)).body
    step('Unified Inbox counts: Active, Order requests, Unreplied, Pre-orders, Tickets, Resolved', aiCounts?.enabled === true && aiCounts.ORDER_REQUEST === 1 && aiCounts.UNREPLIED === 1 && aiCounts.TICKET === 2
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
    const backToGemini = await fn('platform-admin', { action: 'ai_service_save', enabled: true, provider: 'GEMINI', model: 'gemini-3.5-flash-lite' }, platform.access_token)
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
    step('a coupon in the chat: checked with the checkout\'s own rules, the summary shows it (৳1,250 + ৳80 − ৳100 = ৳1,230)', r.run?.status === 'REPLIED' && /Coupon EID10: ৳100 chhar/.test(r.text) && /৳1,230/.test(r.text)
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

    // =========================================================== Comment replies, AI Product Map, AI Trainer (SQL 7)
    const feed = (commentId, postId, from, message, verb = 'add') => ({ object: 'page', entry: [{ id: PAGE, time: Date.now(), changes: [{ field: 'feed', value: {
      item: 'comment', verb, comment_id: commentId, post_id: postId, from, message, created_time: Math.floor(Date.now() / 1000),
      post: { id: postId, status_type: POSTS[postId]?.status_type ?? 'added_photos', is_published: true, promotion_status: 'inactive' } } }] }] })
    const waitFor = async (check, ms = 15000) => { for (let w = 0; w < ms; w += 300) { const r = await check(); if (r) return r; await sleep(300) } return null }
    const commentRow = async (id) => (await call('GET', `/rest/v1/inbox_messages?external_id=eq.${id}&select=id,removed_at,hidden,filtered`)).body?.[0]
    const cs = await rpc('inbox_comment_settings_save', { p: { public: { on: true, mode: 'AI' }, private: { on: true, mode: 'AI' },
      removal: { on: true, bad_words: 'DELETE', links: 'HIDE', phones: 'OFF', ai_check: true } } }, T)
    step('Comment replies: the defaults saved (the AI replies in public and privately, bad words deleted, links hidden)',
      cs.status === 200 && cs.body?.settings?.public?.on === true && cs.body?.settings?.removal?.bad_words === 'DELETE' && cs.body?.settings?.removal?.links === 'HIDE', JSON.stringify(cs.body?.settings ?? cs))

    // A bad word in Banglish: deleted on Facebook at once, marked Deleted with its reason, no reply.
    const r0 = seen.commentReplies.length
    await hook(feed(`${POST1}_c1`, POST1, { id: '8101', name: 'Bad Guy' }, 'khankir pola fake page'))
    const del1 = await waitFor(() => seen.deletes.includes(`${POST1}_c1`))
    const c1 = await waitFor(async () => { const x = await commentRow(`${POST1}_c1`); return x?.removed_at ? x : null })
    step('a comment with a bad word is deleted on Facebook by itself, shows under Deleted with its reason, and gets no reply',
      !!del1 && /^Bad word: /.test(c1?.filtered ?? '') && seen.commentReplies.length === r0, JSON.stringify({ deletes: seen.deletes, c1 }))

    // A question: the AI's public reply and one private message; the chat that message starts knows the post.
    await hook(feed(`${POST1}_c2`, POST1, { id: '8102', name: 'Nusrat Jahan' }, 'Price koto?'))
    const pub2 = await waitFor(() => seen.commentReplies.find((x) => x.to === `${POST1}_c2`))
    const priv2 = await waitFor(() => seen.sends.find((x) => x.to === `comment:${POST1}_c2`))
    const logs2 = await waitFor(async () => { const l = (await call('GET', `/rest/v1/inbox_automation_log?kind=eq.COMMENT_REPLY&status=eq.SENT&select=action,detail`)).body ?? []; return l.length >= 2 ? l : null })
    step('a question gets a public reply and a private message written by the AI (the post\'s product and price, in Banglish)',
      /Inbox e details/i.test(pub2?.text ?? '') && /Ancient Ring er dam ৳1,250/.test(priv2?.text ?? '') && /^Hi Nusrat/.test(priv2?.text ?? '')
        && (logs2 ?? []).map((l) => l.action).sort().join() === 'PRIVATE,PUBLIC', JSON.stringify({ pub2, priv2, logs2 }))
    const ref2 = await waitFor(async () => (await call('GET', `/rest/v1/inbox_referral_pending?thread_key=eq.psid-${POST1}_c2&select=referral`)).body?.[0])
    step('the chat the private message starts knows the post it came from (for the assistant)', ref2?.referral?.post_id === POST1, JSON.stringify(ref2))

    // An insult with no listed word: the AI says abusive; deleted the way bad words are.
    await hook(feed(`${POST1}_c3`, POST1, { id: '8103', name: 'Angry Man' }, 'tui ekta chor, lojja nai?'))
    const del3 = await waitFor(() => seen.deletes.includes(`${POST1}_c3`))
    const c3 = await waitFor(async () => { const x = await commentRow(`${POST1}_c3`); return x?.removed_at ? x : null })
    step('an insult the word list misses: the AI says abusive and it is deleted', !!del3 && /Abusive \(AI\)/.test(c3?.filtered ?? ''), JSON.stringify(c3))

    // A link: hidden (as chosen), not deleted.
    await hook(feed(`${POST1}_c4`, POST1, { id: '8104', name: 'Spam Page' }, 'Cheaper here: bit.ly/xyz'))
    const hid4 = await waitFor(() => seen.hides.includes(`${POST1}_c4`))
    const c4 = await waitFor(async () => { const x = await commentRow(`${POST1}_c4`); return x?.hidden ? x : null })
    step('a comment with a link is hidden, not deleted', !!hid4 && !seen.deletes.includes(`${POST1}_c4`) && c4?.filtered === 'Link' && !c4?.removed_at, JSON.stringify(c4))

    // A comment changed to a bad word afterwards: checked again and deleted.
    await hook(feed(`${POST1}_c2`, POST1, { id: '8102', name: 'Nusrat Jahan' }, 'f*ck this page', 'edited'))
    const del5 = await waitFor(() => seen.deletes.includes(`${POST1}_c2`))
    step('a comment edited to a bad word is checked again and deleted', !!del5, JSON.stringify(seen.deletes))

    // The Page's posts loaded; one turned off; the live video waits for "Live videos".
    const loaded = await fn('inbox', { action: 'comment_posts_load', channel_id: fb }, T)
    const lv = (await call('GET', `/rest/v1/inbox_posts?external_id=eq.${POST3}&select=is_live`)).body?.[0]
    step('Load latest posts: the Page\'s posts come in, the live video marked live', loaded.status === 200 && loaded.body?.loaded === 3 && lv?.is_live === true, JSON.stringify({ loaded: loaded.body, lv }))
    const off = await rpc('inbox_post_settings_save', { p: { channel_id: fb, post_external_id: POST2, mode: 'OFF' } }, T)
    const r6 = seen.commentReplies.length
    const s6 = seen.sends.length
    await hook(feed(`${POST2}_c1`, POST2, { id: '8106', name: 'Mim Chowdhury' }, 'Price koto?'))
    await hook(feed(`${POST3}_c1`, POST3, { id: '8107', name: 'Rafi Hasan' }, 'dam koto?'))
    await waitFor(async () => (await commentRow(`${POST3}_c1`)) && (await commentRow(`${POST2}_c1`)))
    await sleep(2500)
    step('a post with replies turned off, and a live video while live replies are off: stored, nothing sent',
      off.status === 200 && seen.commentReplies.length === r6 && seen.sends.length === s6, JSON.stringify({ off: off.body, replies: seen.commentReplies.slice(r6) }))

    // Test a comment and the practice check (nothing posted).
    const tryBn = await fn('inbox', { action: 'comment_preview', channel_id: fb, post_id: POST1, text: 'দাম কত?', name: 'Sadia Akter' }, T)
    const tryBad = await fn('inbox', { action: 'comment_preview', channel_id: fb, post_id: POST1, text: 'f u c k this page' }, T)
    step('Test a comment: a Bangla question gets Bangla replies; a spaced-out bad word would be deleted; nothing is posted',
      tryBn.status === 200 && /ধন্যবাদ/.test(tryBn.body?.public?.text ?? '') && /দাম ৳1,250/.test(tryBn.body?.private?.text ?? '') && tryBad.body?.removal?.action === 'DELETE'
        && seen.commentReplies.length === r6, JSON.stringify({ tryBn: tryBn.body, tryBad: tryBad.body }))
    // The live site's case: gemini-2.5-flash saved before Google closed it to new keys. The AI still answers, with the
    // model Google names in its refusal.
    const aiRow = (await call('GET', '/rest/v1/platform_settings?key=eq.ai_assistant&select=value', { merchant: null })).body?.[0]?.value ?? {}
    // Saved in Super Admin's list (the older one-provider setting, read as a list of one, takes the same path).
    const closedValue = Array.isArray(aiRow.providers)
      ? { ...aiRow, providers: aiRow.providers.map((p) => (p.id === 'GEMINI' ? { ...p, model: 'gemini-2.5-flash' } : p)) }
      : { ...aiRow, model: 'gemini-2.5-flash' }
    await call('PATCH', '/rest/v1/platform_settings?key=eq.ai_assistant', { merchant: null, body: { value: closedValue } })
    const m0 = seen.geminiModels.length
    const healed = await fn('inbox', { action: 'comment_preview', channel_id: fb, post_id: POST1, text: 'Price koto?', name: 'Rafi Hasan' }, T)
    const asked = seen.geminiModels.slice(m0)
    step('a saved model closed to the key (gemini-2.5-flash): the AI still answers, with the model Google names (gemini-3.5-flash-lite)',
      healed.status === 200 && !!healed.body?.public?.text && asked[0] === 'gemini-2.5-flash' && asked.includes('gemini-3.5-flash-lite'), JSON.stringify({ asked, body: healed.body }))
    await call('PATCH', '/rest/v1/platform_settings?key=eq.ai_assistant', { merchant: null, body: { value: aiRow } })
    const chk = await fn('inbox', { action: 'comment_check', channel_id: fb, post_id: POST1 }, T)
    const removedN = (chk.body?.results ?? []).filter((x) => x.result.removal).length
    step('Check with practice comments: each sample and the Page\'s real comments tried; the bad ones removed, the rest answered',
      chk.status === 200 && (chk.body?.results?.length ?? 0) >= 12 && removedN >= 4 && (chk.body?.results ?? []).some((x) => x.real),
      JSON.stringify((chk.body?.results ?? []).map((x) => [x.about, x.result.removal?.reason ?? (x.result.public ? 'reply' : x.result.notes?.join(';'))])))
    const modChk = await fn('inbox', { action: 'comment_check', channel_id: fb, post_id: POST1 }, MT)
    step('a Moderator cannot run the practice check or change the defaults (managers only)',
      modChk.status === 403 && (await rpc('inbox_comment_settings_save', { p: { live_videos: true } }, MT)).status >= 400, JSON.stringify(modChk))
    const cview = await rpc('inbox_comment_settings', {}, T)
    step('Comment replies counts the last 7 days: deleted, hidden, public replies, private messages',
      cview.body?.stats?.deleted === 3 && cview.body?.stats?.hidden === 1 && cview.body?.stats?.public === 1 && cview.body?.stats?.private === 1, JSON.stringify(cview.body?.stats))

    // ---- where the price goes (the owner, 8 Dec 2026): in their inbox with "check your inbox" under the comment, under
    // the comment, or both. The post's caption names its product ("Ancient Ring: silver…"), so its price is the post's.
    const priceRe = /৳\s?[0-9]|[0-9]\s?(?:tk|taka)/i
    const tryPrice = async (text) => (await fn('inbox', { action: 'comment_preview', channel_id: fb, post_id: POST1, text, name: 'Rafi Hasan' }, T)).body ?? {}
    // In their inbox (public and private replies on, no price in public: the defaults saved above).
    const wayInbox = await tryPrice('pp')
    step('"pp" with the price going to the inbox: the private message carries the product and its price (the AI had left it out), and the reply under the comment says to check the inbox, without the price the AI wrote there',
      wayInbox.ai?.intent === 'PRICE' && /^Hi Rafi! Thanks for your interest\.\n\nAncient Ring: ৳1,250 theke ৳1,450$/.test(wayInbox.private?.text ?? '')
        && wayInbox.public?.text === 'Apnar inbox e details pathiyechi, ektu check korun.' && !priceRe.test(wayInbox.public?.text ?? ''), JSON.stringify(wayInbox))
    const wayInbox2 = await tryPrice('Inbox price plz')
    step('"Inbox price plz": the private message with the price, and "Inbox e details pathiyechi" under the comment',
      /Ancient Ring er dam ৳1,250/.test(wayInbox2.private?.text ?? '') && /Inbox e details pathiyechi/.test(wayInbox2.public?.text ?? '') && !priceRe.test(wayInbox2.public?.text ?? ''), JSON.stringify(wayInbox2))
    // Under the comment: the price in the public reply, no private message.
    const setComment = await rpc('inbox_comment_settings_save', { p: { public: { on: true, mode: 'AI', say_price: true }, private: { on: false, mode: 'AI' } } }, T)
    const wayComment = await tryPrice('DM e dam ta bolun')
    step('the price under the comment: the public reply carries it (added when the AI left it out), and no private message goes',
      setComment.status === 200 && wayComment.public?.text === 'Thank you apu! Dam ৳1,250 theke ৳1,450.' && !wayComment.private, JSON.stringify(wayComment))
    // Both: the price under the comment, and the details in their inbox.
    const setBoth = await rpc('inbox_comment_settings_save', { p: { public: { on: true, mode: 'AI', say_price: true }, private: { on: true, mode: 'AI' } } }, T)
    const wayBoth = await tryPrice('inbox pls')
    step('both: the price under the comment and in the private message',
      setBoth.status === 200 && /^Thank you apu! Inbox e details pathiyechi\. Dam ৳1,250 theke ৳1,450\.$/.test(wayBoth.public?.text ?? '') && /Ancient Ring er dam ৳1,250/.test(wayBoth.private?.text ?? ''), JSON.stringify(wayBoth))
    // A real comment while Meta refuses the private message (the person does not take messages): the reply under the
    // comment must not send them to an empty inbox.
    seen.refused = 0
    seen.refuseTo = `comment:${POST1}_c9`
    await hook(feed(`${POST1}_c9`, POST1, { id: '8109', name: 'Tania Akter' }, 'inbox pls'))
    const pub9 = await waitFor(() => seen.commentReplies.find((x) => x.to === `${POST1}_c9`))
    seen.refuseTo = null
    step('Meta refuses the private message: the reply under the comment gives the price and asks them to message the page (no "check your inbox")',
      seen.refused >= 1 && pub9?.text === 'Dam ৳1,250 theke ৳1,450. Details er jonno amader page e inbox korun.' && !seen.sends.some((x) => x.to === `comment:${POST1}_c9`), JSON.stringify({ refused: seen.refused, pub9 }))
    // Back to the price in the inbox for the screens below.
    await rpc('inbox_comment_settings_save', { p: { public: { on: true, mode: 'AI', say_price: false }, private: { on: true, mode: 'AI' } } }, T)

    // AI Product Map: groups with the words customers use; the assistant's search finds by them.
    const pm = await rpc('ai_product_map_save', { p_groups: [
      { name: 'Ring', words: ['angti', 'আংটি'], product_ids: [products['Ancient Ring']] },
      { name: 'Necklace', words: ['mala', 'locket', 'মালা'], product_ids: [products['Four Leaf Clover Necklace Black'], products['Four Leaf Clover Necklace Onyx'], products['Moon Pendant Gold']] },
      { name: 'Earring', words: ['dul', 'কানের দুল'], product_ids: [products['Leaf Stud Earrings Gold']] },
    ], p_summary: 'Made 3 groups' }, T)
    const recAngti = await rpc('ai_product_recommend', { p_query: 'ekta angti dekhan' }, T)
    const recDul = await rpc('ai_product_recommend', { p_query: 'কানের দুল আছে?' }, T)
    const sysSearch = await rpc('ai_product_search', { p_query: 'locket', p_limit: 8 })
    step('AI Product Map: "angti" finds the rings, "কানের দুল" the earrings, "locket" the necklaces in stock first (the assistant\'s own search)',
      pm.status === 200 && recAngti.body?.groups?.[0]?.name === 'Ring' && recAngti.body?.products?.[0]?.name === 'Ancient Ring'
        && recDul.body?.products?.[0]?.name === 'Leaf Stud Earrings Gold' && (sysSearch.body ?? []).map((x) => x.name).at(-1) === 'Moon Pendant Gold',
      JSON.stringify({ angti: recAngti.body, dul: recDul.body?.products?.map((x) => x.name), locket: (sysSearch.body ?? []).map((x) => [x.name, x.in_stock]) }))

    // AI Trainer: teach by chatting, the Full check with the changes, Go live, Undo.
    const tp1 = await fn('inbox', { action: 'trainer_propose', instruction: 'Reply in Banglish' }, T)
    const tp2 = await fn('inbox', { action: 'trainer_propose', instruction: 'Gift wrap is free: say so when asked' }, T)
    const tp3 = await fn('inbox', { action: 'trainer_propose', instruction: 'When someone asks the delivery charge, also tell the charge outside Dhaka' }, T)
    step('Teach by chatting: each instruction becomes one change waiting for Go live (a setting, an answer, a rule)',
      tp1.body?.change?.kind === 'SETTING' && tp2.body?.change?.kind === 'ANSWER' && tp3.body?.change?.kind === 'RULE' && tp1.body?.change?.status === 'PENDING'
        && /Banglish/.test(tp1.body?.reply ?? ''), JSON.stringify([tp1.body, tp2.body, tp3.body]))
    const lang0 = (await rpc('ai_settings_view', {}, T)).body?.settings?.reply_language
    const fc = await fn('inbox', { action: 'trainer_check', with_changes: true }, T)
    step('Full check with the changes: practice chats answered by the assistant (nothing sent) and graded, saved with a score',
      fc.status === 200 && (fc.body?.results?.length ?? 0) >= 10 && typeof fc.body?.score === 'number' && fc.body?.results?.every((x) => typeof x.score === 'number'),
      JSON.stringify(fc.body).slice(0, 900))
    const gl = await rpc('ai_trainer_go_live', {}, T)
    const s1 = (await rpc('ai_settings_view', {}, T)).body?.settings
    const giftEx = (await call('GET', `/rest/v1/ai_examples?source=eq.TRAINER&select=customer_text,status`)).body ?? []
    step('Go live: the setting changes, the rule joins the assistant\'s notes, the answer is approved',
      gl.body === 3 && s1?.reply_language === 'BANGLISH' && /outside Dhaka/.test(s1?.shop_notes ?? '') && giftEx.some((e) => /gift wrap/i.test(e.customer_text) && e.status === 'APPROVED'),
      JSON.stringify({ gl: gl.body, s1, giftEx }))
    const und = await rpc('ai_trainer_undo', { p_id: tp1.body?.change?.id }, T)
    const s2 = (await rpc('ai_settings_view', {}, T)).body?.settings
    step('Undo takes a change back', und.status === 200 && s2?.reply_language === lang0, JSON.stringify({ und: und.body?.status, lang0, now: s2?.reply_language }))

    // =========================================================== the shop flow: greeting → cards → order with delivery → yes; payment proof; spam; providers in order
    // ---- Super Admin lists Claude too (its key checked with Anthropic), after Gemini
    const claudeSaved = await fn('platform-admin', { action: 'ai_provider_save', provider: 'ANTHROPIC', api_key: CLAUDE_KEY, model: 'claude-haiku-5-5' }, platform.access_token)
    const rowOf = (st, id) => (st.body?.providers ?? []).find((x) => x.id === id)
    // The stand-in Claude is overloaded (for the fallback test below), so it cannot answer the practice chat: it is
    // saved but not switched on, the models answering stay as they are, and Use switches it on as the owner's choice.
    const claudeHeld = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('Super Admin: a model that cannot answer the practice chat is saved but not switched on; the others keep answering',
      claudeSaved.status === 200 && /practice chat/.test(claudeSaved.body?.held ?? '') && rowOf(claudeHeld, 'ANTHROPIC')?.on === false && rowOf(claudeHeld, 'ANTHROPIC')?.has_key === true
        && rowOf(claudeHeld, 'GEMINI')?.on === true && rowOf(claudeHeld, 'GEMINI')?.position === 1, JSON.stringify([claudeSaved.body, claudeHeld.body?.providers]))
    const claudeUsed = await fn('platform-admin', { action: 'ai_provider_save', provider: 'ANTHROPIC', on: true }, platform.access_token)
    const withClaude = await fn('platform-admin', { action: 'ai_service_status' }, platform.access_token)
    step('Super Admin: Use switches it on anyway (no second check)', claudeUsed.status === 200 && !claudeUsed.body?.held && rowOf(withClaude, 'ANTHROPIC')?.on === true && seen.claudeKeyChecks === 1,
      JSON.stringify([claudeUsed.body, rowOf(withClaude, 'ANTHROPIC'), seen.claudeKeyChecks]))
    step('Super Admin: Claude added with its own key (checked with Anthropic, shown only as a hint), steps in after Gemini',
      claudeSaved.status === 200 && claudeSaved.body?.tested === true && seen.claudeKeyChecks === 1 && rowOf(withClaude, 'GEMINI')?.position === 1 && rowOf(withClaude, 'ANTHROPIC')?.position >= 2
        && rowOf(withClaude, 'ANTHROPIC')?.key_hint === 'sk-a…0000' && !JSON.stringify(withClaude.body).includes(CLAUDE_KEY), JSON.stringify([claudeSaved.body, withClaude.body?.providers]))
    const wrongClaude = await fn('platform-admin', { action: 'ai_provider_save', provider: 'ANTHROPIC', api_key: 'AIzaNotAClaudeKey000000000000' }, platform.access_token)
    step('Super Admin: a key of another kind is refused before Anthropic is asked', wrongClaude.status === 422 && /starts with sk-ant-/.test(JSON.stringify(wrongClaude.body)), JSON.stringify(wrongClaude.body))
    const badUrl = await fn('platform-admin', { action: 'ai_provider_save', provider: 'CUSTOM', api_key: 'router-key-0000', model: 'qwen', base_url: 'http://10.0.0.5/v1' }, platform.access_token)
    step('Super Admin: a custom address must be https on a public host', badUrl.status === 422 && /https/.test(JSON.stringify(badUrl.body)), JSON.stringify(badUrl.body))
    // ---- Claude first, overloaded right now: Gemini answers instead, the customer still gets the reply
    const order0 = (withClaude.body?.providers ?? []).map((x) => ({ id: x.id, on: x.on }))
    const claudeFirst = [order0.find((x) => x.id === 'ANTHROPIC'), ...order0.filter((x) => x.id !== 'ANTHROPIC')]
    await fn('platform-admin', { action: 'ai_service_save', enabled: true, providers: claudeFirst }, platform.access_token)
    const claudeBefore = seen.claude.length
    const geminiBeforeFb = seen.gemini.length
    r = await say('9100', messenger('9100', 'm.c1', { text: 'Delivery charge koto?' }))
    step('Claude first but overloaded: Gemini answers instead (the next in Super Admin\'s list), and the reply reaches the customer',
      r.run?.status === 'REPLIED' && r.out.length >= 1 && seen.claude.length > claudeBefore && seen.gemini.length > geminiBeforeFb && /AI provider ANTHROPIC failed, GEMINI answers instead/.test(devLog),
      JSON.stringify({ status: r.run?.status, text: r.text, claude: seen.claude.length - claudeBefore, gemini: seen.gemini.length - geminiBeforeFb }))
    await fn('platform-admin', { action: 'ai_service_save', enabled: true, providers: order0 }, platform.access_token)

    // ---- the store's own greeting and its own website's product pages
    const greetingText = 'Assalamu alaikum! Sonar e shagotom. Kivabe help korte pari?'
    const gSaved = await rpc('ai_greeting_save', { p_text: greetingText }, T)
    await call('POST', '/rest/v1/store_domains', { body: { merchant_id: M1, domain: 'sonar-e2e-shop.com', status: 'ACTIVE', is_primary: true } })
    step('the store\'s greeting is saved in AI assistant → Settings', gSaved.status === 200 && gSaved.body?.settings?.greeting === greetingText, JSON.stringify(gSaved.body?.settings))
    const FB = '9200'
    const geminiBeforeHi = seen.gemini.length
    r = await say(FB, messenger(FB, 'm.b1', { text: 'Assalamu alaikum' }))
    step('a new customer only says hello: the AI reads it and has nothing to add, so the store\'s greeting is the whole answer (no list of greeting words decides it)',
      r.out.length === 1 && r.out[0].text === greetingText && seen.gemini.length === geminiBeforeHi + 1 && r.run?.status === 'REPLIED',
      JSON.stringify({ out: r.out, gemini: seen.gemini.length - geminiBeforeHi, status: r.run?.status }))
    r = await say(FB, messenger(FB, 'm.b2', { text: 'ring ache 1300 er moddhe?' }))
    const card = productsIn(r.out)[0]
    const ringSlug = (await call('GET', '/rest/v1/products?name=eq.Ancient%20Ring&select=slug')).body?.[0]?.slug
    const ringPrices = ((await call('GET', `/rest/v1/product_variants?product_id=eq.${(await call('GET', '/rest/v1/products?name=eq.Ancient%20Ring&select=id')).body?.[0]?.id}&select=price,is_active`)).body ?? []).filter((v) => v.is_active !== false).map((v) => Number(v.price))
    step('"ring ache 1300 er moddhe?": the ring\'s photo first, with each colour\'s selling price and its page on the store\'s own website, then whether to order it',
      r.out[0]?.image && card?.photo === 'ring-silver' && card?.title === 'Ancient Ring'
        // (The gold sizes were sold on Shopify earlier in this run: marked so.)
        && new RegExp(`^• Silver: ৳${Math.min(...ringPrices).toLocaleString('en-IN')}\n• Gold: ৳${Math.max(...ringPrices).toLocaleString('en-IN')}( \\(ekhon stock e nei\\))?$`).test(card?.subtitle ?? '')
        && card?.url === `https://sonar-e2e-shop.com/product/${ringSlug}` && r.out.at(-1)?.text === 'Eta order korte chan?',
      JSON.stringify({ out: r.out, ringPrices, ringSlug }))
    // "Pic of all" after the list (the owner's live chat on 8 Dec 2026 got "pic pathiye dilam" and no photos).
    r = await say(FB, messenger(FB, 'm.b2p', { text: 'Pic of all' }))
    step('"Pic of all": the photo of the same ring again, with its selling price, then whether to order it (not the model\'s "sent" with nothing sent)',
      r.out.length === 3 && r.out[0].image && productsIn(r.out)[0]?.photo === 'ring-silver' && productsIn(r.out)[0]?.title === 'Ancient Ring' && r.out[2].text === 'Eta order korte chan?', JSON.stringify(r.out))
    r = await say(FB, messenger(FB, 'm.b3', { text: 'Ancient Ring silver size 7 nibo' }))
    step('"Ancient Ring silver size 7 nibo": the shop\'s own question for the details; this chat has no real name, so the name too',
      r.text.endsWith('Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)'), r.text)
    r = await say(FB, messenger(FB, 'm.b4', { text: 'Farhana Akter, 01812345670, House 7, Road 3, Dhanmondi, Dhaka' }))
    const sum = /Product er dam: ৳([\d,]+)\nDelivery charge[^:]*: ৳([\d,]+)\nTotal: ৳([\d,]+)/.exec(r.text)
    const [subShown, delShown, totShown] = (sum ?? []).slice(1).map((x) => Number(String(x).replace(/,/g, '')))
    step('the order summary: the products\' price, the delivery charge for Dhanmondi, Dhaka, and the total, before any order',
      !!sum && subShown === 1250 && delShown > 0 && totShown === subShown + delShown && (await call('GET', '/rest/v1/orders?customer_phone=eq.01812345670&select=id')).body?.length === 0, r.text)
    r = await say(FB, messenger(FB, 'm.b5', { text: 'ji' }))
    const flowOrder = (await call('GET', '/rest/v1/orders?customer_phone=eq.01812345670&select=id,order_number,total_amount,subtotal,delivery_charge,customer_note')).body?.[0]
    const flowLines = flowOrder ? (await call('GET', `/rest/v1/order_items?order_id=eq.${flowOrder.id}&select=unit_price,quantity`)).body ?? [] : []
    const flowNotes = flowOrder ? (await call('GET', `/rest/v1/order_notes?order_id=eq.${flowOrder.id}&select=body,visibility,created_by_name`)).body ?? [] : []
    step('"ji": one order saved for exactly the total in the chat, delivery included; the price per item is the selling price quoted',
      !!flowOrder && Number(flowOrder.total_amount) === totShown && Number(flowOrder.delivery_charge) === delShown && Number(flowOrder.subtotal) === subShown
        && flowLines.length === 1 && Number(flowLines[0].unit_price) === 1250 && r.text.includes(flowOrder.order_number), JSON.stringify({ flowOrder, flowLines, text: r.text }))
    step('the order carries a note for the team: placed by the Fullfilio AI assistant, review and reconfirm before processing (internal, never on a label)',
      flowNotes.length === 1 && flowNotes[0].body.startsWith('This order was placed by the Fullfilio AI assistant in the Messenger chat. Please review and reconfirm the order details before processing.')
        && flowNotes[0].visibility === 'INTERNAL' && flowNotes[0].created_by_name === 'AI assistant', JSON.stringify(flowNotes))

    // ---- the owner's own chat (8 Dec 2026): "Yes akta bracelet chai ami" → the bracelet with its price, then its photo
    // with the price, then which one; "eta nibo" → the shop's question for the details, the name first (asked since the
    // owner's word on 8 Dec 2026); the name, mobile number and address → the summary with the delivery charge; "ji confirm"
    // → the confirmation in the owner's words.
    const OW = '9400'
    // What the customer saw, in order, for the picture of their Messenger.
    const owChat = []
    const owSay = async (id, text) => {
      owChat.push({ me: true, text })
      const res = await say(OW, messenger(OW, id, { text }))
      for (const x of res.out) {
        const up = x.upload_id ? seen.uploads[x.upload_id] : null
        owChat.push(up ? { photo: up.data, mime: up.mime } : { text: x.text })
      }
      return res
    }
    r = await owSay('m.o1', 'Yes akta bracelet chai ami')
    const cuff = productsIn(r.out)
    // A new chat: the store's greeting first, then the answer.
    step('"Yes akta bracelet chai ami": the greeting, then the bracelet\'s photo (uploaded as a file) with its name and price, then "Eta order korte chan?"',
      r.out.length === 4 && r.out[0].text === greetingText && r.out[1].image && cuff.length === 1 && cuff[0].photo === 'cuff-silver'
        && cuff[0].title === 'Irregular C Cuff Bracelet Silver' && cuff[0].subtitle === 'Dam ৳799' && r.out[3].text === 'Eta order korte chan?', JSON.stringify(r.out))
    r = await owSay('m.o2', 'eta nibo')
    step('"eta nibo" (the one bracelet shown): the shop\'s own question for the details, numbered, the name first',
      r.text.endsWith('Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)'), r.text)
    r = await owSay('m.o3', 'Mitu Akter, 01743644301, College road, Sadar, Mymensingh')
    step('the name, mobile number and address: the summary with the bracelet, the delivery charge outside Dhaka and the total, before any order',
      /Irregular C Cuff Bracelet Silver/.test(r.text) && /Delivery charge[^:\n]*: ৳130/.test(r.text) && /Total: ৳929/.test(r.text)
        && (await call('GET', '/rest/v1/orders?customer_phone=eq.01743644301&select=id')).body?.length === 0, r.text)
    r = await owSay('m.o4', 'ji confirm')
    const owOrder = (await call('GET', '/rest/v1/orders?customer_phone=eq.01743644301&select=order_number,total_amount,customer_name')).body?.[0]
    step('"ji confirm": the order is placed for the name the customer wrote, and the confirmation goes in the owner\'s words (number, item and price, delivery charge, total, phone, address, when, thanks)',
      !!owOrder && Number(owOrder.total_amount) === 929 && owOrder.customer_name === 'Mitu Akter' && r.out.length === 1 && r.text === [
        'Apnar order successfully place hoyeche ✅', `Order number: ${owOrder.order_number}`, '', 'Irregular C Cuff Bracelet Silver x 1', '799 taka', '',
        'Delivery charge 130 taka', 'Total: 929 taka', '', 'Delivery details', 'Phone number: 01743644301', 'Address: College road, Sadar, Mymensingh', '',
        'Asha kori 3 theke 5 working day er moddhe order ta peye jaben.', 'Order korar jonno dhonnobad'].join('\n'), JSON.stringify({ owOrder, text: r.text }))

    // =========================================================== the owner's live chat on 10 Dec 2026: a quantity change, then a cancel
    // Live, the change was applied and the customer heard nothing; "Cancel koren" got no answer. Now both are said at once,
    // in the engine's own words, in one round of the model.
    const beforeChange = seen.gemini.length
    r = await owSay('m.o5', '2 ta nibo')
    step('"2 ta nibo" after the order: the revised summary for 2, nothing changed yet', /× 2/.test(r.text) && /Total: ৳1,728/.test(r.text) && r.text.includes(owOrder?.order_number ?? '?')
      && Number((await call('GET', '/rest/v1/orders?customer_phone=eq.01743644301&select=total_amount')).body?.[0]?.total_amount) === 929, r.text)
    const beforeYes = seen.gemini.length
    r = await owSay('m.o6', 'Hae')
    const owChanged = (await call('GET', '/rest/v1/orders?customer_phone=eq.01743644301&select=order_number,total_amount,status')).body?.[0]
    step('"Hae": the quantity changes and the customer is told at once: the item and "from 1 to 2", the products and the new total (one round of the model)',
      Number(owChanged?.total_amount) === 1728 && r.out.length === 1 && r.text === [`Ji, order ${owOrder?.order_number} update hoye geche ✅`, 'Irregular C Cuff Bracelet Silver er quantity 1 ta theke 2 ta kora hoyeche.',
        'Irregular C Cuff Bracelet Silver × 2: ৳1,598'.replace(/^/, '• '),
        'Product er dam: ৳1,598', r.text.split('\n')[4], 'Total: ৳1,728 (cash on delivery)'].join('\n') && /^Delivery charge[^:]*: ৳130$/.test(r.text.split('\n')[4] ?? '')
        && seen.gemini.length === beforeYes + 1, JSON.stringify({ owChanged, text: r.text, rounds: seen.gemini.length - beforeYes, before: beforeYes - beforeChange }))
    const beforeCancel = seen.gemini.length
    r = await owSay('m.o7', 'Cancel koren')
    const owCancelled = (await call('GET', '/rest/v1/orders?customer_phone=eq.01743644301&select=id,order_number,status')).body?.[0]
    const owHistory = (await call('GET', `/rest/v1/order_status_history?order_id=eq.${owCancelled?.id}&select=message&order=created_at.desc&limit=3`)).body
    step('"Cancel koren": the order (still pending, never printed) is cancelled, the customer is told, and no person is needed',
      owCancelled?.status === 'CANCELLED' && r.run?.status === 'REPLIED' && r.out.length === 1
        && r.text === `Order ${owOrder?.order_number} cancel kore deya hoyeche ✅ Kichu pathano hobe na, kono taka o lagbe na. Abar order korte chaile janaben.`
        && seen.gemini.length === beforeCancel + 1 && JSON.stringify(owHistory ?? []).includes('Cancelled by the AI assistant at the customer'),
      JSON.stringify({ owCancelled, status: r.run?.status, text: r.text, history: owHistory }))

    // =========================================================== the owner's live chats (8 Dec 2026), for every store
    // What each customer saw, in order, for the pictures of their Messenger.
    const talk = async (thread, list, id, message, shown) => {
      list.push({ me: true, ...shown })
      const res = await say(thread, messenger(thread, id, message))
      for (const x of res.out) {
        const up = x.upload_id ? seen.uploads[x.upload_id] : null
        list.push(up ? { photo: up.data, mime: up.mime } : { text: x.text })
      }
      return res
    }
    const viewOf = async (c) => (await rpc('ai_conversation_view', { p_conversation: c }, T)).body ?? {}

    // ---- every bracelet the shop sells: "bracelet nibo" shows them all (not two), each photo with its name, price and
    // main feature (from the product's own description); "Ata" sent as a reply to one bracelet's photo means that bracelet
    const MORE_BRACELETS = [
      ['Four Leaf Clover Bracelet White', 'bracelet-white', 409, 'BLC-WHT', 'Gold plated stainless steel. Tarnish free, water resistant. Adjustable chain.'],
      ['Four Leaf Clover Bracelet Black', 'bracelet-black', 409, 'BLC-BLK', 'Gold plated stainless steel, tarnish free.'],
      ['Snake Chain Bracelet Gold', 'bracelet-snake', 690, 'SNB-GLD', '18K gold plated stainless steel. Hypoallergenic.'],
    ]
    for (const [name, img, price, sku, description] of MORE_BRACELETS) {
      const p = await rpc('admin_save_product', { p_payload: { name, slug: name.toLowerCase().replace(/\s+/g, '-'), status: 'ACTIVE', price, cost_price: Math.round(price * 0.4), track_inventory: true, requires_production: false,
        variants: [{ sku, title: 'Default', color: null, size: null, price, initial_stock: 12 }] } }, T)
      products[name] = p.body?.id
      await call('PATCH', `/rest/v1/products?id=eq.${p.body?.id}`, { body: { description } })
      await call('POST', '/rest/v1/product_images', { body: { product_id: p.body?.id, url: media(img), position: 0, is_primary: true } })
    }
    const BR = '9700'
    const brChat = []
    r = await talk(BR, brChat, 'm.br1', { text: 'bracelet nibo' }, { text: 'bracelet nibo' })
    const bl = productsIn(r.out)
    const blBy = Object.fromEntries(bl.map((x) => [x.title, x]))
    step('"bracelet nibo": all four bracelets, each as its photo (uploaded as a file) with its name and price, then which bracelet; no list before',
      bl.length === 4 && ['Irregular C Cuff Bracelet Silver', 'Four Leaf Clover Bracelet White', 'Four Leaf Clover Bracelet Black', 'Snake Chain Bracelet Gold'].every((n) => blBy[n])
        && r.out[0]?.text === greetingText && r.out[1]?.image
        && blBy['Four Leaf Clover Bracelet White']?.photo === 'bracelet-white' && blBy['Snake Chain Bracelet Gold']?.subtitle === 'Dam ৳690' && blBy['Irregular C Cuff Bracelet Silver']?.subtitle === 'Dam ৳799'
        && r.out.at(-1)?.text === 'Kon bracelet ta order korte chan?', JSON.stringify(r.out))
    step('each bracelet\'s photo comes with its main feature, read from the product\'s own description (none when it has none)',
      blBy['Four Leaf Clover Bracelet White']?.feature === 'Gold plated stainless steel · Tarnish free · Waterproof' && blBy['Four Leaf Clover Bracelet Black']?.feature === 'Gold plated stainless steel · Tarnish free'
        && blBy['Snake Chain Bracelet Gold']?.feature === '18K gold plated stainless steel · Skin friendly' && blBy['Irregular C Cuff Bracelet Silver']?.feature === null,
      JSON.stringify(bl.map((x) => [x.title, x.feature])))
    const blackPhoto = r.out.find((x) => x.photo === 'bracelet-black')
    brChat.push({ me: true, text: 'Ata', reply: 'a photo: Four Leaf Clover Bracelet Black' })
    r = await say(BR, messenger(BR, 'm.br2', { text: 'Ata', reply_to: { mid: blackPhoto?.id } }))
    for (const x of r.out) brChat.push({ text: x.text })
    const brState = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=memory`)).body?.[0]
    const brPrompt = seen.gemini.filter((g) => g.body.systemInstruction).pop()?.body.systemInstruction.parts[0].text ?? ''
    step('"Ata" sent as a reply to the black bracelet\'s photo: that bracelet is the chat\'s product, and the shop asks for the order\'s details, the name first',
      !!blackPhoto && (r.run?.steps ?? []).some((x) => x.tool === 'reply_to' && /Four Leaf Clover Bracelet Black/.test(x.note ?? '')) && brState?.memory?.focus?.name === 'Four Leaf Clover Bracelet Black'
        && /Product the conversation is about: Four Leaf Clover Bracelet Black/.test(brPrompt) && r.text.endsWith('Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)'),
      JSON.stringify({ text: r.text, steps: (r.run?.steps ?? []).map((x) => [x.tool, x.note]), focus: brState?.memory?.focus }))

    // ---- a voice note, then the mobile number, then "order staus ki atat", while every AI model is down (as it came live:
    // the chat got nothing and sat in Resolved): the order on that number is looked up first and its status still goes
    const ST = '9600'
    const STATUS_PHONE = '01711000799'
    const stMade = await rpc('admin_create_order', { p_payload: { customer: { full_name: 'Sharmin Sultana', phone: STATUS_PHONE }, shipping: { address: 'House 21, Road 4, Mirpur 2, Dhaka', district: 'Dhaka' },
      items: [{ variant_id: variants['FLC-BLK'], quantity: 1 }], delivery_method: 'standard', payment_method: 'COD' }, p_confirm: true }, T)
    const stId = typeof stMade.body === 'string' ? stMade.body : stMade.body?.id ?? stMade.body?.order_id
    for (const to of ['PROCESSING', 'READY_TO_SHIP']) await rpc('transition_order_status', { p_order_id: stId, p_to: to }, T)
    const stShip = await rpc('assign_courier', { p_order_id: stId, p_courier_id: courier, p_tracking_number: 'SF2688777', p_shipping_cost: 70 }, T)
    await rpc('apply_shipment_status', { p_shipment_id: stShip.body?.id, p_status: 'PICKED_UP', p_description: 'Picked up from the shop', p_location: 'Mirpur hub', p_occurred_at: null, p_source: 'WEBHOOK', p_raw: null, p_event_key: `PU-${stShip.body?.id}` })
    const stNumber = (await ord(stId))?.order_number
    const stChat = [{ me: true, text: '🎤 Voice message' }, { me: true, text: STATUS_PHONE }]
    seen.modelsDown = true
    const down0 = seen.downCalls
    await hook(messenger(ST, 'm.st1', { attachments: [{ type: 'audio', payload: { url: `${fake}/wa-media/7000000002` } }] }))
    await hook(messenger(ST, 'm.st2', { text: STATUS_PHONE }))
    r = await talk(ST, stChat, 'm.st3', { text: 'order staus ki atat' }, { text: 'order staus ki atat' })
    seen.modelsDown = false
    const stConv = r.conv
    const stTools = (r.run?.steps ?? []).map((x) => x.tool)
    step('every AI model down, a voice note, the number and "order staus ki atat": the greeting, then the order\'s status with its tracking (made from the store\'s own data)',
      r.run?.status === 'REPLIED' && seen.downCalls > down0 && r.out.length === 2 && r.out[0].text === greetingText && r.out[1].text.startsWith(`Order ${stNumber}: `)
        && /Steadfast/.test(r.out[1].text) && /SF2688777/.test(r.out[1].text), JSON.stringify({ status: r.run?.status, out: r.out, error: r.run?.error }))
    step('found by the mobile number alone: the status only (no name or address in the reply); the voice note is noted as not written down; the chat is not left unanswered',
      !/Sharmin|Mirpur 2|House 21/.test(r.text) && stTools.includes('voice_note') && (r.run?.steps ?? []).some((x) => x.tool === 'find_orders' && x.args?.by === 'the order status check')
        && (r.run?.steps ?? []).some((x) => x.tool === 'model' && /could not answer/.test(x.note ?? '')) && (await viewOf(stConv)).queue === 'ACTIVE',
      JSON.stringify({ steps: (r.run?.steps ?? []).map((x) => [x.tool, x.note, x.error]), queue: (await viewOf(stConv)).queue }))
    r = await talk(ST, stChat, 'm.st4', { text: 'kobe pabo?' }, { text: 'kobe pabo?' })
    const stPrompt = seen.gemini.filter((g) => g.body.systemInstruction).pop()?.body.systemInstruction.parts[0].text ?? ''
    step('the model back, "kobe pabo?": the model looks their order up at once, the number saved on the chat finds it, and its status goes',
      r.run?.status === 'REPLIED' && r.out.length === 1 && r.text.startsWith(`Order ${stNumber}: `) && /call find_orders at once/.test(stPrompt)
        && (r.run?.steps ?? []).some((x) => x.tool === 'find_orders' && !x.args?.by), JSON.stringify({ text: r.text, steps: (r.run?.steps ?? []).map((x) => [x.tool, x.args]) }))

    // ---- someone who is not proven the owner asks to change an order: an order found by a mobile number alone is not
    // changed; printed → not possible; with the order number and the mobile number on it, the change summary
    const SX = '9610'
    const sxChat = [{ me: true, text: '01712345058' }]
    await hook(messenger(SX, 'm.sx1', { text: '01712345058' }))
    r = await talk(SX, sxChat, 'm.sx2', { text: 'eta amar order, address change kore den: House 3, Road 1, Banani, Dhaka' }, { text: 'eta amar order, address change kore den: House 3, Road 1, Banani, Dhaka' })
    const sxConv = r.conv
    step('"this is my order, change the address" with only a mobile number typed: no change summary, the order number and the mobile number on it are asked (nothing about the order told)',
      r.run?.status === 'REPLIED' && r.out.at(-1)?.text === 'Order number ar order e deya mobile number ta din please, check kore dekhchi.' && !/Rahim|Uttara|Mirpur 10/.test(r.text)
        && !(await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${sxConv}&select=pending`)).body?.[0]?.pending && (await ord(openId)).shipping_address === changed?.shipping_address,
      JSON.stringify({ text: r.text, steps: (r.run?.steps ?? []).map((x) => [x.tool, x.note]) }))
    r = await talk(SX, sxChat, 'm.sx3', { text: `${printed.order_number} er address change kore den: House 3, Road 1, Banani, Dhaka` }, { text: `${printed.order_number} er address change kore den: House 3, Road 1, Banani, Dhaka` })
    step('the printed order\'s number with that mobile: not possible, the label is printed (nothing changed)', /print hoye geche/.test(r.text) && (await ord(printedId)).shipping_address === printed.shipping_address, r.text)
    r = await talk(SX, sxChat, 'm.sx4', { text: `${open.order_number} er address change kore den: House 3, Road 1, Banani, Dhaka` }, { text: `${open.order_number} er address change kore den: House 3, Road 1, Banani, Dhaka` })
    const sxPending = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${sxConv}&select=pending`)).body?.[0]?.pending
    step('an unprinted order\'s number with that mobile: the revised summary first, for a yes; nothing changed yet', sxPending?.kind === 'CHANGE_ORDER' && sxPending?.order_number === open.order_number
      && /Banani/.test(r.text) && (await ord(openId)).shipping_address === changed?.shipping_address, JSON.stringify({ text: r.text, pending: sxPending }))

    // ---- a try that fails (every AI model down, nothing in the store's own data answers it): the chat moves to
    // AI Management → Unreplied at once, with the reason; the assistant keeps trying
    const FT = '9620'
    const unreplied0 = (await rpc('ai_inbox_counts', {}, T)).body?.UNREPLIED ?? 0
    seen.modelsDown = true
    r = await say(FT, messenger(FT, 'm.ft1', { text: 'Delivery charge koto apu?' }))
    seen.modelsDown = false
    const failConv = r.conv
    const ftView = await viewOf(failConv)
    step('a failed try: the chat moves to Unreplied at once (counted), with the reason; nothing is sent; the assistant keeps trying',
      r.run?.status === 'FAILED' && r.out.length === 0 && ftView.queue === 'UNREPLIED' && /^AI generation failed: /.test(ftView.unreplied_reason ?? '') && ftView.mode === 'AI'
        && ((await rpc('ai_inbox_counts', {}, T)).body?.UNREPLIED ?? 0) === unreplied0 + 1, JSON.stringify({ status: r.run?.status, error: r.run?.error, view: { queue: ftView.queue, reason: ftView.unreplied_reason, mode: ftView.mode } }))

    // ---- a screenshot of another shop's earphones: not identified, so no "we have it", no other product's photo or
    // price; only the store's handoff message, and the chat waits in Unreplied
    const UP = '9630'
    const upChat = [{ me: true, photo: readFileSync(join(S, 'dist/media/ai-e2e/customer-earphones.png')).toString('base64'), mime: 'image/png' }]
    r = await say(UP, messenger(UP, 'm.up1', { attachments: [{ type: 'image', payload: { url: media('customer-earphones') } }] }))
    for (const x of r.out) upChat.push({ text: x.text })
    // The first photo it cannot place (the owner's list, 11 Dec 2026): one focused question, no person yet.
    const PHOTO_ASK = 'Chobi ta dekhe thik bujhte parchi na kon product ta. Product er nam ta, ba amader kon post e dekhechen, ektu bolben?'
    const askView = await viewOf(r.conv)
    step('another shop\'s earphones, the first time: one question which product it is; no product, photo or price, and no hand-over yet',
      r.run?.status === 'REPLIED' && r.out.length === 2 && r.out[0].text === greetingText && r.out[1].text === PHOTO_ASK && !r.out.some((x) => x.image || x.cards) && !/Ring|৳/.test(r.text)
        && askView.queue !== 'UNREPLIED' && (r.run?.steps ?? []).some((x) => x.tool === 'match_photo'),
      JSON.stringify({ status: r.run?.status, out: r.out, queue: askView.queue }))
    // The customer sends the photo again: still not identified, so now the team takes it.
    upChat.push({ me: true, photo: upChat[0].photo, mime: 'image/png' })
    r = await say(UP, messenger(UP, 'm.up2', { attachments: [{ type: 'image', payload: { url: media('customer-earphones') } }] }))
    for (const x of r.out) upChat.push({ text: x.text })
    const upConv = r.conv
    const upView = await viewOf(upConv)
    step('the same photo again: still not identified, so only the store\'s handoff message goes (no product, photo or price) and the chat waits in Unreplied',
      r.run?.status === 'HANDED_OVER' && r.out.length === 1 && r.out[0].text === HANDOFF && !r.out.some((x) => x.image || x.cards) && !/Ring|৳/.test(r.text)
        && upView.queue === 'UNREPLIED' && /could not match to a product/.test(upView.unreplied_reason ?? '') && (r.run?.steps ?? []).some((x) => x.tool === 'match_photo'),
      JSON.stringify({ status: r.run?.status, out: r.out, view: { queue: upView.queue, reason: upView.unreplied_reason } }))

    // ---- the owner's live chat (8 Dec 2026): "7777?", "7777 order ?", the mobile number asked, a wrong number typed. The
    // chat has its own order (on another number); live, the reply was that order's status ("Order 1003: cancel hoyeche.")
    const WN = '9640'
    const WRONG_PHONE = '01770493943'
    const wnChat = [{ me: true, text: 'hi' }]
    r = await say(WN, messenger(WN, 'm.wn0', { text: 'hi' }))
    for (const x of r.out) wnChat.push({ text: x.text })
    const wnConv = r.conv
    await call('PATCH', `/rest/v1/inbox_conversations?id=eq.${wnConv}`, { body: { linked_order_id: stId } })
    r = await talk(WN, wnChat, 'm.wn1', { text: '7777?' }, { text: '7777?' })
    r = await talk(WN, wnChat, 'm.wn2', { text: '7777 order ?' }, { text: '7777 order ?' })
    const wnAsked = r.text
    r = await talk(WN, wnChat, 'm.wn3', { text: WRONG_PHONE }, { text: WRONG_PHONE })
    const wnSteps = (r.run?.steps ?? []).map((x) => [x.tool, x.note])
    step('a wrong mobile number for "7777 order ?": the shop says there is no order 7777 on that number and asks them to check it (Banglish, as the chat), never the status of the chat\'s own order',
      wnAsked === 'Order er mobile number ta din please.' && r.run?.status === 'REPLIED' && r.out.length === 1
        && r.text === `${WRONG_PHONE} number e order 7777 pacchi na. Order korar somoy je mobile number diyechilen, seta ekbar check kore janaben?`
        && !r.text.includes(String(stNumber)) && !/cancel/.test(r.text) && (await viewOf(wnConv)).queue !== 'UNREPLIED'
        && wnSteps.some(([tool, note]) => tool === 'find_orders' && /No order 7777 on the mobile number they gave/.test(note ?? ''))
        && wnSteps.some(([tool, note]) => tool === 'find_orders' && /Said there is no order on the mobile number they gave/.test(note ?? '')),
      JSON.stringify({ asked: wnAsked, status: r.run?.status, text: r.text, steps: wnSteps }))
    r = await talk(WN, wnChat, 'm.wn4', { text: `${stNumber} order, ${STATUS_PHONE}` }, { text: `${stNumber} order, ${STATUS_PHONE}` })
    step('the right order number with the mobile number on it: its status', r.run?.status === 'REPLIED' && r.text.startsWith(`Order ${stNumber}: `) && /SF2688777/.test(r.text), JSON.stringify({ text: r.text }))

    // ---- the owner's live chat (8 Dec 2026): "Bracelet dekhao" got "Ji, ache." and 11 bracelets as text, no photo; then
    // "Pic" got one long text with links. Now the AI model asks for every bracelet (one round each time), and each goes
    // as its photo with its name and price, three in the first server call and the rest in the next; "Pic": the same.
    const BD = '9650'
    const bdChat = []
    const geminiBeforeBd = seen.gemini.length
    r = await talk(BD, bdChat, 'm.bd1', { text: 'Bracelet dekhao' }, { text: 'Bracelet dekhao' })
    const bdCards = productsIn(r.out)
    const bdNames = ['Irregular C Cuff Bracelet Silver', 'Four Leaf Clover Bracelet White', 'Four Leaf Clover Bracelet Black', 'Snake Chain Bracelet Gold']
    step('"Bracelet dekhao" (the owner\'s video): the greeting, then all four bracelets, each as its photo (uploaded as a file) with its name, price, feature and link, then which bracelet; no list; one round of the AI model',
      r.run?.status === 'REPLIED' && seen.gemini.length === geminiBeforeBd + 1 && r.out[0]?.text === greetingText && r.out[1]?.image
        && (r.run?.steps ?? []).some((x) => x.tool === 'send_product_photos' && x.args?.query === 'bracelet')
        && bdCards.length === 4 && bdCards.every((c) => c.photo && /^Dam ৳/.test(c.subtitle ?? '') && bdNames.includes(c.title) && /^https:\/\/sonar-e2e-shop\.com\/product\//.test(c.url ?? ''))
        && r.out.at(-1)?.text === 'Kon bracelet ta order korte chan?' && !r.out.some((x) => /^• /m.test(x.text ?? '') && !x.image && /: ৳/.test(x.text ?? '') && (x.text ?? '').split('\n').length > 4)
        && !r.out.some((x) => /https?:\/\//.test(x.text ?? '') && (x.text ?? '').split('\n\n').length > 1),
      JSON.stringify({ status: r.run?.status, gemini: seen.gemini.length - geminiBeforeBd, out: r.out.map((x) => x.photo ? `[photo ${x.photo}]` : x.text) }))
    r = await talk(BD, bdChat, 'm.bd2', { text: 'Pic' }, { text: 'Pic' })
    const picCards = productsIn(r.out)
    step('"Pic": the AI, which has the chat, asks for the bracelets again; each photo with its name and price, then which bracelet (not one long text with links)',
      r.run?.status === 'REPLIED' && seen.gemini.length === geminiBeforeBd + 2 && r.out[0]?.image && picCards.length === 4 && picCards.every((c) => c.photo)
        && r.out.at(-1)?.text === 'Kon bracelet ta order korte chan?', JSON.stringify({ out: r.out.map((x) => x.photo ? `[photo ${x.photo}]` : x.text) }))

    // ---- the owner's video (8 Dec 2026): "Give all rpdot pic and price" and "SHOW ME RINH", typos the AI reads: every
    // product of the shop (in stock first, those out of stock marked), then every ring, each as its photo with its name,
    // price, feature and link, then which one to order
    const AP = '9660'
    const apChat = []
    const geminiBeforeAp = seen.gemini.length
    r = await talk(AP, apChat, 'm.ap1', { text: 'Give all rpdot pic and price' }, { text: 'Give all rpdot pic and price' })
    const apCards = productsIn(r.out)
    const active = ((await call('GET', '/rest/v1/products?status=eq.ACTIVE&select=id,name')).body ?? [])
    const pendant = apCards.find((c) => c.title === 'Moon Pendant Gold')
    step('"Give all rpdot pic and price" (a typo the AI reads): the greeting, then every product of the shop as its photo with its name, price and link, those out of stock last and marked, then which product',
      r.run?.status === 'REPLIED' && seen.gemini.length > geminiBeforeAp && (r.run?.steps ?? []).some((x) => x.tool === 'send_product_photos' && x.args?.all === true)
        && r.out[0]?.text === greetingText && apCards.length === Math.min(active.length, 20) && apCards.every((c) => c.title && c.subtitle)
        && /^(Ekhon stock e nei|Currently out of stock)/.test(pendant?.subtitle ?? '')
        // Those out of stock come after every product in stock (a colour marked out of stock is not the product).
        && (() => { const out = apCards.map((c, i) => (/^(Ekhon stock e nei|Currently out of stock)/.test(c.subtitle) ? i : -1)).filter((i) => i >= 0); return out.length > 0 && Math.min(...out) === apCards.length - out.length })()
        // Too many for one server call: three went in the first, the rest in the calls after it, every one with its photo.
        && apCards.every((c) => c.photo) && apCards.length > 3 && (r.run?.steps ?? []).some((x) => x.tool === 'availability' && new RegExp(`^Sent ${apCards.length} products`).test(x.note ?? ''))
        && ((await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=unsent`)).body?.[0]?.unsent ?? null) === null
        && /^(Kon product ta order korte chan\?|Which product would you like to order\?)$/.test(r.out.at(-1)?.text ?? ''),
      JSON.stringify({ status: r.run?.status, active: active.length, cards: apCards.map((c) => [c.title, c.subtitle]), last: r.out.at(-1)?.text, steps: (r.run?.steps ?? []).map((x) => [x.tool, x.args]) }))
    r = await talk(AP, apChat, 'm.ap2', { text: 'SHOW ME RINH' }, { text: 'SHOW ME RINH' })
    const rinh = productsIn(r.out)
    step('"SHOW ME RINH": the AI reads "ring", and every ring goes, each colour with its price', r.run?.status === 'REPLIED' && rinh.length === 1 && rinh[0].title === 'Ancient Ring'
      && /^• Silver: ৳1,250\n• Gold: ৳1,450/.test(rinh[0].subtitle ?? '') && (r.run?.steps ?? []).some((x) => x.tool === 'send_product_photos' && x.args?.query === 'ring')
      && /^(Eta order korte chan\?|Would you like to order this one\?)$/.test(r.out.at(-1)?.text ?? ''), JSON.stringify({ out: r.out.map((x) => x.photo ? `[photo ${x.photo}]` : x.text) }))

    // ---- each shop's own way of showing products (AI assistant → Settings → Showing products): three at a time, no
    // link, no feature; "aro dekhan" gives the next ones; then the default again (all, with feature and link)
    const shopWay = await rpc('ai_products_save', { p: { show: 3, link: false, feature: false, out_of_stock: false } }, T)
    const SW = '9670'
    const spChat = []
    r = await talk(SW, spChat, 'm.sp1', { text: 'Bracelet dekhao' }, { text: 'Bracelet dekhao' })
    const spFirst = productsIn(r.out)
    step('the shop shows 3 at a time, without the link or the feature: the first three bracelets (photo, name, price), how many are left, then which bracelet',
      shopWay.status === 200 && shopWay.body?.settings?.products?.show === 3 && r.run?.status === 'REPLIED' && spFirst.length === 3
        && spFirst.every((c) => c.photo && /^Dam ৳/.test(c.subtitle ?? '') && !c.url && !c.feature)
        && r.out.at(-1)?.text === 'Aro 1 ta ache. Dekhte chaile bolun.\n\nKon bracelet ta order korte chan?',
      JSON.stringify({ saved: shopWay.body?.settings?.products, cards: spFirst, last: r.out.at(-1)?.text }))
    r = await talk(SW, spChat, 'm.sp2', { text: 'aro dekhan' }, { text: 'aro dekhan' })
    const spNext = productsIn(r.out)
    step('"aro dekhan": the AI asks for the next ones, and the bracelet not shown yet goes, then which bracelet',
      r.run?.status === 'REPLIED' && spNext.length === 1 && !spFirst.some((c) => c.title === spNext[0].title) && !spNext[0].url && !spNext[0].feature
        && (r.run?.steps ?? []).some((x) => x.tool === 'send_product_photos' && x.args?.more === true) && r.out.at(-1)?.text === 'Kon bracelet ta order korte chan?',
      JSON.stringify({ cards: spNext, last: r.out.at(-1)?.text, steps: (r.run?.steps ?? []).map((x) => [x.tool, x.args, x.note]) }))
    await rpc('ai_products_save', { p: { show: 0, link: true, feature: true, out_of_stock: true } }, T)

    // ---- the server call the database asks for when products are left (ai_kick → action "ai_continue"; the local
    // database cannot call back, so here it is made by hand): they go from a call of their own, once, then the words
    // after them
    const swConv = r.conv
    const leftCards = [['Four Leaf Clover Bracelet White', 'bracelet-white'], ['Snake Chain Bracelet Gold', 'bracelet-snake']]
      .map(([title, img]) => ({ product_id: null, title, subtitle: 'Dam ৳409', feature: null, image_url: media(img), url: null }))
    const keptRest = await rpc('ai_unsent_save', { p_conversation: swConv, p_unsent: { cards: leftCards, after: ['Kon bracelet ta order korte chan?'], lang: 'BANGLISH', at: new Date().toISOString() } })
    const askForRest = (headers = { Authorization: `Bearer ${SERVICE}` }) => fetch(`${base}/functions/v1/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ action: 'ai_continue', conversation_id: swConv, merchant_id: M1 }) })
    const restFrom = seen.sends.length
    const contRes = await askForRest()
    const contBody = await contRes.json().catch(() => null)
    const contOut = seen.sends.slice(restFrom).filter((x) => x.to === SW)
    const contAgain = await (await askForRest()).json().catch(() => null)
    step('the call the database asks for when products are left (ai_continue): they go once, each as its photo with its words, then the question; a second call sends nothing',
      keptRest.status === 200 && contRes.status === 200 && contBody?.ok === true && contBody?.left === 0 && productsIn(contOut).length === 2 && productsIn(contOut).every((c) => c.photo)
        && contOut.at(-1)?.text === 'Kon bracelet ta order korte chan?' && contAgain?.sent === 0 && seen.sends.length === restFrom + contOut.length,
      JSON.stringify({ kept: keptRest.status, keptBody: keptRest.body, contBody, contAgain, out: contOut.map((x) => (x.photo ? `[photo ${x.photo}]` : x.text)) }))
    const contNoKey = await askForRest({})
    step('only the scheduler may ask for it', contNoKey.status === 401, String(contNoKey.status))

    // ---- the customer writes while the products are still arriving (the stand-in Meta is slowed down: real photos
    // take seconds, and many products go over several server calls). Nothing more of that answer goes, the new answer
    // is told which products were not sent, and its words are the last thing in the chat.
    const ALL_Q = 'Give all product pic and price'
    const midway = async (thread, ids, second) => {
      seen.slowSends = 300
      try {
        const from = seen.sends.length
        const mine = () => seen.sends.slice(from).filter((x) => x.to === thread)
        await hook(messenger(thread, ids[0], { text: ALL_Q }))
        // Five products have arrived (three from the first server call, two from the next): the customer writes now.
        for (let waited = 0; waited < 40000 && productsIn(mine()).length < 5; waited += 100) await sleep(100)
        const conv = await conversationOf(thread)
        const runsBefore = (await runsOf(conv)).length
        const sentAt = Date.now()
        await hook(messenger(thread, ids[1], { text: second }))
        const wroteAt = Date.now()
        let runs = []
        for (let waited = 0; waited < 40000; waited += 500) {
          await sleep(500)
          runs = await runsOf(conv)
          if (runs.length > runsBefore) break
        }
        // Then everything the new answer sends (its own products go over several calls too).
        await sleep(600)
        await restSent(conv)
        const out = mine()
        // The chat as the customer saw it, their second message where they sent it.
        const chat = [{ me: true, text: ALL_Q }]
        let placed = false
        for (const x of out) {
          if (!placed && x.at > sentAt) { chat.push({ me: true, text: second }); placed = true }
          const up = x.upload_id ? seen.uploads[x.upload_id] : null
          chat.push(up ? { photo: up.data, mime: up.mime } : { text: x.text })
        }
        if (!placed) chat.push({ me: true, text: second })
        const state = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${conv}&select=unsent,memory`)).body?.[0]
        return { conv, out, chat, wroteAt, runs, run: runs.length > runsBefore ? runs.at(-1) : null, state,
          // Product photos that still went after the customer's message had arrived.
          after: out.filter((x) => x.image && x.at > wroteAt) }
      } finally {
        seen.slowSends = 0
      }
    }
    const CLOSING_ALL = /^(Kon product ta order korte chan\?|Which product would you like to order\?)$/
    const DETAILS = 'Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)'
    // They choose one while the others are still coming.
    const chose = await midway('9680', ['m.mw1', 'm.mw2'], 'Ancient Ring silver size 7 nibo')
    const choseCards = productsIn(chose.out)
    const choseBrowse = chose.state?.memory?.browse ?? {}
    step('the customer chooses a product while the others are still arriving: the photos stop (one more at most), the order question comes and is the last message; the question "which product?" is not asked',
      chose.run?.status === 'REPLIED' && (chose.run?.steps ?? []).some((x) => x.tool === 'prepare_order') && (chose.out.at(-1)?.text ?? '').endsWith(DETAILS)
        && choseCards.length >= 5 && choseCards.length < active.length && chose.after.length <= 1 && !chose.out.some((x) => CLOSING_ALL.test(x.text ?? ''))
        && new Set(choseCards.map((c) => c.title)).size === choseCards.length && (chose.state?.unsent ?? null) === null,
      JSON.stringify({ status: chose.run?.status, cards: choseCards.map((c) => c.title), after: chose.after.length, last: chose.out.at(-1)?.text, unsent: chose.state?.unsent ?? null,
        steps: (chose.run?.steps ?? []).map((x) => [x.tool, x.note]) }))
    step('the assistant remembers which products went and how many did not (they come when the customer asks for more)',
      (choseBrowse.shown ?? []).length === choseCards.length && choseBrowse.left === active.length - choseCards.length && choseBrowse.cut === undefined,
      JSON.stringify({ shown: (choseBrowse.shown ?? []).length, left: choseBrowse.left, cut: choseBrowse.cut, delivered: choseCards.length, active: active.length }))
    // They only say "ok": the AI is told some were not sent, and sends exactly those.
    const okay = await midway('9690', ['m.mw3', 'm.mw4'], 'ok')
    const okCards = productsIn(okay.out)
    const okSystem = seen.gemini.filter((g) => g.body.systemInstruction).pop()?.body.systemInstruction.parts[0].text ?? ''
    step('the customer says "ok" while the products are still arriving: the AI is told which were not sent and sends them; every product arrives once, then the question which one',
      okay.run?.status === 'REPLIED' && (okay.run?.steps ?? []).some((x) => x.tool === 'send_product_photos' && x.args?.more === true)
        && /were still on their way when the customer wrote, and were not sent/.test(okSystem)
        && okCards.length === Math.min(active.length, 20) && new Set(okCards.map((c) => c.title)).size === okCards.length && okCards.every((c) => c.photo)
        && okay.out.filter((x) => CLOSING_ALL.test(x.text ?? '')).length === 1 && CLOSING_ALL.test(okay.out.at(-1)?.text ?? '') && (okay.state?.unsent ?? null) === null,
      JSON.stringify({ status: okay.run?.status, cards: okCards.map((c) => c.title), active: active.length, last: okay.out.at(-1)?.text, after: okay.after.length,
        told: /were still on their way/.test(okSystem), steps: (okay.run?.steps ?? []).map((x) => [x.tool, x.args, x.note]) }))

    // ---- a customer who cannot be reached any more while products were still to come (they blocked the Page after
    // the fourth photo): the server call that fails loses nothing and is not repeated for ever. The next calls try
    // the product again (once without its photo), leave it out, and after four calls in a row that sent nothing the
    // rest is dropped.
    const GONE = '9695'
    seen.slowSends = 250
    const goneFrom = seen.sends.length
    const goneSends = () => seen.sends.slice(goneFrom).filter((x) => x.to === GONE)
    await hook(messenger(GONE, 'm.gone1', { text: ALL_Q }))
    for (let waited = 0; waited < 40000 && productsIn(goneSends()).length < 4; waited += 50) await sleep(50)
    seen.refused = 0
    seen.refuseTo = GONE
    seen.slowSends = 0
    const goneConv = await conversationOf(GONE)
    const goneDone = await restSent(goneConv, 40000)
    const goneRefused = seen.refused
    seen.refuseTo = null
    // Nothing more is tried once it is dropped.
    await sleep(1500)
    const goneState = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${goneConv}&select=unsent,queue,mode`)).body?.[0]
    const goneCards = productsIn(goneSends())
    step('a customer who cannot be reached any more while products were still to come: a few tries (the product without its photo, then left out), then the rest is dropped; nothing is tried for ever',
      goneDone && (goneState?.unsent ?? null) === null && goneCards.length >= 3 && goneCards.length < active.length && goneRefused >= 3 && goneRefused <= 24 && seen.refused === goneRefused,
      JSON.stringify({ done: goneDone, unsent: goneState?.unsent ?? null, delivered: goneCards.map((c) => c.title), refused: goneRefused, after: seen.refused }))

    // =========================================================== the owner's list of 9 Dec 2026 (the AI inbox)
    // ---- customer A asks for bracelets; customer B only says "hey"
    const CA = '9801'
    const CB = '9802'
    const abFrom = seen.sends.length
    r = await say(CA, messenger(CA, 'm.ab1', { text: 'Bracelet dekhao' }))
    const aCards = productsIn(r.out)
    const rb = await say(CB, messenger(CB, 'm.ab2', { text: 'hey' }))
    const toB = seen.sends.slice(abFrom).filter((x) => x.to === CB)
    step('customer A asks for bracelets and customer B says "hey": A gets each bracelet once, B gets only the greeting, no photo',
      aCards.length >= 1 && new Set(aCards.map((c) => c.title)).size === aCards.length && toB.length === 1 && toB[0].text === greetingText && !toB.some((x) => x.image || x.cards) && rb.run?.status === 'REPLIED',
      JSON.stringify({ a: aCards.map((c) => c.title), b: toB.map((x) => x.text ?? x.image) }))

    // ---- "hey" again in the same chat: no second greeting, no photo
    const heyAgain = await say(CB, messenger(CB, 'm.ab3', { text: 'hello' }))
    step('"hello" again in the same session: no second greeting and no photo',
      !heyAgain.out.some((x) => x.text === greetingText) && !heyAgain.out.some((x) => x.image || x.cards), JSON.stringify(heyAgain.out.map((x) => x.text ?? x.image)))

    // ---- 12 hours without a message from the customer: a new session (the greeting once more, nothing remembered)
    const C12 = '9803'
    const old12 = await call('POST', '/rest/v1/rpc/inbox_ingest', { body: { p: { channel_id: fb, kind: 'MESSAGE', thread_key: C12, customer: { external_id: C12, name: 'Rima Akter' },
      message: { external_id: 'm.old12', body: 'Bracelet ache?', created_at: new Date(Date.now() - 13 * 3600_000).toISOString() } } } })
    await call('POST', '/rest/v1/rpc/inbox_record_outgoing', { body: { p: { conversation_id: old12.body?.conversation_id, body: 'Ji apu, ache.', auto_kind: 'AI', external_id: 'm.old12.out' }, p_actor: null } })
    await call('PATCH', `/rest/v1/inbox_messages?external_id=eq.m.old12.out`, { body: { created_at: new Date(Date.now() - 13 * 3600_000 + 60_000).toISOString() } })
    r = await say(C12, messenger(C12, 'm.new12', { text: 'etar pic dao' }))
    const mem12 = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=memory`)).body?.[0]?.memory ?? {}
    const steps12 = r.run?.steps ?? []
    step('the customer comes back after 13 hours and says "etar pic dao": a new session, so the greeting once more, then the AI asks which product (the old chat is not used); no photo',
      r.run?.status === 'REPLIED' && r.out.length === 2 && r.out[0].text === greetingText && /Kon product er pic chan/.test(r.out[1].text ?? '') && !r.out.some((x) => x.image || x.cards)
        && !!mem12.session && !mem12.focus && steps12.some((x) => x.tool === 'session'),
      JSON.stringify({ out: r.out.map((x) => x.text ?? x.image), session: mem12.session, steps: steps12.map((x) => x.tool) }))

    // ---- Meta puts the Page on hold: the reply fails once, the chat waits in Unreplied with Meta's reason, the channel says what to do
    const CR = '9804'
    seen.restricted = true
    seen.restrictedSends = 0
    r = await say(CR, messenger(CR, 'm.rst1', { text: 'Delivery charge koto?' }), { expectRun: true, wait: 30000 })
    await sleep(2500)
    const rstRuns = await runsOf(r.conv)
    const rstState = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=queue,mode,unreplied_reason,due_at,attempts`)).body?.[0]
    const rstFailed = (await call('GET', `/rest/v1/inbox_messages?conversation_id=eq.${r.conv}&direction=eq.OUT&select=status,error,auto_kind`)).body ?? []
    const rstChannel = (await call('GET', `/rest/v1/inbox_channels?id=eq.${fb}&select=status,status_error`)).body?.[0]
    const metaFacts = '[HTTP 400, code 10, subcode 2018300, trace E2ETrace77]'
    step('Meta refuses the reply ("You are temporarily restricted from sending messages"): one try only, the chat waits in Unreplied as "Meta send failed" with Meta\'s code, subcode and trace id, and the channel says what the owner does',
      rstRuns.length === 1 && rstRuns[0].status === 'FAILED' && rstState?.queue === 'UNREPLIED' && rstState?.mode === 'HUMAN' && rstState?.due_at === null
        && /^Meta send failed: Meta has temporarily stopped this Page from sending messages/.test(rstState?.unreplied_reason ?? '')
        && rstFailed.length >= 1 && rstFailed.every((x) => x.status === 'FAILED') && rstFailed.some((x) => (x.error ?? '').includes(metaFacts))
        && rstChannel?.status === 'FAILED' && /Page Quality/.test(rstChannel?.status_error ?? '') && (rstChannel?.status_error ?? '').includes(metaFacts) && seen.restrictedSends >= 1,
      JSON.stringify({ runs: rstRuns.map((x) => x.status), state: rstState, failed: rstFailed, channel: rstChannel, tries: seen.restrictedSends }))
    // The team's own reply is refused the same way, with the same reason, and clears nothing.
    const teamRefused = await fn('inbox', { action: 'send', conversation_id: r.conv, text: 'jeu' }, T)
    const stillWaiting = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=queue`)).body?.[0]
    step('a team member\'s reply while the Page is on hold: refused with the same reason and numbers, and the chat stays in Unreplied',
      teamRefused.status === 422 && JSON.stringify(teamRefused.body).includes('Meta has temporarily stopped this Page from sending messages') && JSON.stringify(teamRefused.body).includes('trace E2ETrace77') && stillWaiting?.queue === 'UNREPLIED',
      JSON.stringify({ status: teamRefused.status, body: teamRefused.body, queue: stillWaiting?.queue }))
    seen.restricted = false
    // Meta lifts it. "Let me check" (a holding reply) goes, clears the note beside the channel, and leaves the question in Unreplied.
    const holding = await fn('inbox', { action: 'send', conversation_id: r.conv, text: 'Ektu dekhe janacchi apu', holding: true }, T)
    const afterHolding = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=queue`)).body?.[0]
    const channelAgain = (await call('GET', `/rest/v1/inbox_channels?id=eq.${fb}&select=status,status_error`)).body?.[0]
    step('Meta lifts the hold; "let me check" sent as still checking: it reaches the customer, the channel is Connected again, and the question stays in Unreplied',
      holding.status === 200 && afterHolding?.queue === 'UNREPLIED' && channelAgain?.status === 'OK' && !channelAgain?.status_error && seen.sends.some((x) => x.to === CR && x.text === 'Ektu dekhe janacchi apu'),
      JSON.stringify({ holding: holding.body, queue: afterHolding?.queue, channel: channelAgain }))
    const answered = await fn('inbox', { action: 'send', conversation_id: r.conv, text: 'Dhakar vitore ৳60, baire ৳130.' }, T)
    const afterAnswer = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=queue`)).body?.[0]
    step('the answer itself clears it from Unreplied', answered.status === 200 && afterAnswer?.queue === 'RESOLVED', JSON.stringify({ queue: afterAnswer?.queue }))

    // ---- a Page removed and connected again: the assistant's settings save, AI replies are on again, a customer is answered once
    const second = await call('POST', '/rest/v1/rpc/inbox_channel_save', { body: { p: { platform: 'FACEBOOK', external_id: '2222222222', name: 'Sonar Outlet' }, p_actor: null } })
    const secondId = second.body?.id
    const onBefore = (await rpc('ai_settings_view', {}, T)).body?.settings?.channel_ids ?? [fb, ig]
    const withSecond = await rpc('ai_settings_save', { p: { channel_ids: [...onBefore, secondId] } }, T)
    const removedSecond = await fn('inbox', { action: 'remove', id: secondId }, T)
    const afterRemove = await rpc('ai_settings_view', {}, T)
    const reconnected = await call('POST', '/rest/v1/rpc/inbox_channel_save', { body: { p: { platform: 'FACEBOOK', external_id: '2222222222', name: 'Sonar Outlet' }, p_actor: null } })
    const newId = reconnected.body?.id
    // The screen still holds the removed connection beside the new one (the owner's toast: "a chosen channel is not connected to this store").
    const savedAgain = await rpc('ai_settings_save', { p: { channel_ids: [...onBefore, secondId, newId] } }, T)
    const reread = await rpc('ai_settings_view', {}, T)
    step('a Page removed and connected again: the settings save with the old connection left out, AI replies are on for the new one, and it is still on after reading the settings again',
      withSecond.status === 200 && removedSecond.status === 200 && !(afterRemove.body?.settings?.channel_ids ?? []).includes(secondId) && !!newId && newId !== secondId
        && savedAgain.status === 200 && (reread.body?.settings?.channel_ids ?? []).includes(newId) && !(reread.body?.settings?.channel_ids ?? []).includes(secondId)
        && reread.body?.channels?.find((c) => c.id === newId)?.on === true,
      JSON.stringify({ saved: savedAgain.status, body: savedAgain.status === 200 ? null : savedAgain.body, channels: reread.body?.settings?.channel_ids, secondId, newId }))
    await call('POST', '/rest/v1/rpc/inbox_channel_remove', { body: { p_id: newId, p_actor: null } })
    await rpc('ai_settings_save', { p: { channel_ids: onBefore } }, T)

    // ---- an advance paid by bKash: the screenshot and the TrxID go to Advance payment
    const PAYER = '8801755000123'

    r = await say(PAYER, whatsapp(PAYER, 'Rumana', 'wamid.p1', { type: 'image', image: { id: '9988776655', mime_type: 'image/jpeg', caption: 'bkash e 200 taka advance dilam, TrxID 9A7B6C5D4E' } }))
    const payState = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=queue,payment_note,mode`)).body?.[0]
    step('a bKash screenshot with the TrxID: passed to the team (Unified Inbox → Advance payment), the customer told the team will check it',
      // The run counts as a hand-over (the chat waits for the team), like a pre-order.
      r.run?.status === 'HANDED_OVER' && payState?.queue === 'PAYMENT' && payState?.mode === 'HUMAN' && /TrxID 9A7B6C5D4E/.test(payState?.payment_note ?? '')
        && /(Amader team payment ta check kore apnake janabe|Our team will check the payment|পেমেন্টটি যাচাই করে)/.test(r.text) && (r.text.match(/Dhonnobad/g) ?? []).length <= 1,
      JSON.stringify({ payState, text: r.text, status: r.run?.status }))

    // ---- abuse goes to Spam, unanswered; the team can take a chat out of Spam
    const SP = '9300'
    const sendsBeforeSpam = seen.sends.length
    r = await say(SP, messenger(SP, 'm.s1', { text: 'khankir pola' }))
    const spamState = (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${r.conv}&select=queue,spam_reason,mode`)).body?.[0]
    step('abuse: nothing sent, the chat goes to Spam and the assistant stops there', spamState?.queue === 'SPAM' && spamState?.mode === 'HUMAN' && seen.sends.length === sendsBeforeSpam,
      JSON.stringify({ spamState, sent: seen.sends.length - sendsBeforeSpam }))
    const counts8 = (await rpc('ai_inbox_counts', {}, T)).body
    step('Unified Inbox counts Advance payment and Spam', counts8?.PAYMENT === 1 && counts8?.SPAM === 1, JSON.stringify(counts8))
    const SP2 = '9301'
    r = await say(SP2, messenger(SP2, 'm.s2', { text: 'Boost your page 10k followers only 500tk' }))
    const marked = await rpc('ai_mark_spam', { p_conversation: r.conv, p_spam: true }, T)
    const unmarked = await rpc('ai_mark_spam', { p_conversation: r.conv, p_spam: false }, T)
    step('the team marks a chat as spam, and takes it back out (the assistant answers it again)', marked.body?.queue === 'SPAM' && unmarked.body?.queue === 'ACTIVE' && unmarked.body?.mode === 'AI',
      JSON.stringify({ marked: marked.body?.queue, unmarked: [unmarked.body?.queue, unmarked.body?.mode] }))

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
      // Showing products: the shop's own switches, with what the customer gets beside them.
      const showCard = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Showing products' }) }).first()
      await showCard.scrollIntoViewIfNeeded().catch(() => {})
      await page.waitForTimeout(300)
      await showCard.screenshot({ path: join(OUT, `1b-showing-products-${tag}.png`) }).then(() => shots.push(`1b-showing-products-${tag}`)).catch(() => {})
      if (tag === 'desk') {
        await showCard.getByRole('radio', { name: '5 at a time' }).click()
        await showCard.getByRole('switch').nth(1).click()
        await page.waitForTimeout(300)
        await showCard.screenshot({ path: join(OUT, '1c-showing-products-5-no-link-desk.png') }).then(() => shots.push('1c-showing-products-5-no-link-desk')).catch(() => {})
        await page.getByRole('button', { name: 'Save', exact: true }).click()
        await page.waitForTimeout(2500)
        const savedShow = (await rpc('ai_settings_view', {}, T)).body?.settings?.products
        step('Showing products saves from the screen: 5 at a time, no link (the feature and out-of-stock ones stay on); the card shows what the customer gets',
          savedShow?.show === 5 && savedShow?.link === false && savedShow?.feature === true && savedShow?.out_of_stock === true
            && /There are 6 more/.test(await showCard.innerText()) && !/yourshop\.com/.test(await showCard.innerText()),
          JSON.stringify({ savedShow, card: (await showCard.innerText().catch(() => '')).slice(0, 500) }))
        await rpc('ai_products_save', { p: { show: 0, link: true, feature: true, out_of_stock: true } }, T)
        await go('/admin/inbox/assistant?tab=settings')
      }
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
        ? [['0b-setup-delivery', 'Delivery charges'], ['0c-setup-payment', 'Payment'], ['0e-setup-returns', 'Returns and exchanges'],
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
      // The owner's own chat in the inbox: the bracelet with its price, its photo with the price, which one; then the
      // details question, the summary and the confirmation.
      const owConv = await conversationOf('9400')
      if (owConv) {
        // The sample photos sit on the local site's plain http address, and the inbox shows only https photos (Shopify's
        // are https). For these pictures the same files are served from an https address.
        const HTTPS_MEDIA = 'https://media.e2e.test/ai-e2e/'
        const toHttps = async (route) => {
          const req = route.request()
          if (!['fetch', 'xhr'].includes(req.resourceType())) return route.continue()
          const res = await route.fetch()
          if (!(res.headers()['content-type'] ?? '').includes('json')) return route.fulfill({ response: res })
          return route.fulfill({ response: res, body: (await res.text()).split(`${base}/media/ai-e2e/`).join(HTTPS_MEDIA) })
        }
        const sampleFile = (route) => route.fulfill({ path: join(S, 'dist/media/ai-e2e', new URL(route.request().url()).pathname.split('/').pop()), contentType: 'image/png' })
        await page.route(`${base}/**`, toHttps)
        await page.route(`${HTTPS_MEDIA}**`, sampleFile)
        await go(`/admin/inbox?c=${owConv}`, 4500)
        const askedFor = page.getByText('Yes akta bracelet chai ami').first()
        if (await askedFor.count()) {
          await askedFor.evaluate((el) => el.scrollIntoView({ block: 'start' }))
          await page.evaluate(() => { const el = [...document.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 40 && getComputedStyle(d).overflowY !== 'visible' && d.textContent.includes('Yes akta bracelet chai ami') && d.clientHeight < 1200); if (el) el.scrollTop = Math.max(0, el.scrollTop - 60) })
        }
        const loaded = () => [...document.querySelectorAll('img[src*="ai-e2e/cuff-silver.png"]')].some((i) => i.complete && i.naturalWidth > 0)
        await page.waitForFunction(loaded, null, { timeout: 6000 }).catch(() => {})
        await page.waitForTimeout(400)
        const photoShown = await page.evaluate(loaded).catch(() => false)
        if (tag === 'desk') step('the inbox shows the bracelet\'s photo in the chat, with its name and price', photoShown && await page.getByText('Dam ৳799').count() > 0, String(photoShown))
        if (tag === 'desk') {
          // "Ata" sent as a reply to one bracelet's photo: the chat shows which photo it answers, with the product's name.
          const brConv = await conversationOf('9700')
          await go(`/admin/inbox?c=${brConv}`, 4500)
          const quote = page.getByTestId('replied-quote').first()
          const quoteText = await quote.innerText().catch(() => '')
          const quoteImg = await quote.locator('img').count().catch(() => 0)
          await quote.scrollIntoViewIfNeeded().catch(() => {})
          await page.waitForTimeout(800)
          await shoot(page, '87-reply-to-photo-desk')
          step('the chat shows which message a customer replied to: the shop\'s photo, small, with the product it shows',
            /Reply to your message/.test(quoteText) && /Four Leaf Clover Bracelet Black/.test(quoteText) && quoteImg === 1, JSON.stringify({ quoteText, quoteImg }))
        }
        await shoot(page, `55-owner-chat-products-${tag}`)
        await page.evaluate(() => { const el = [...document.querySelectorAll('div')].find((d) => d.scrollHeight > d.clientHeight + 40 && getComputedStyle(d).overflowY !== 'visible' && d.textContent.includes('Order korar jonno dhonnobad') && d.clientHeight < 1200); if (el) el.scrollTop = el.scrollHeight })
        await page.waitForTimeout(600)
        await shoot(page, `56-owner-chat-order-${tag}`)
        await page.unroute(`${base}/**`, toHttps)
        await page.unroute(`${HTTPS_MEDIA}**`, sampleFile)
        // The customer's own Messenger, from what the stand-in Meta received (the photo is the file it was sent).
        if (tag === 'desk' && owChat.length) {
          const cp = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
          await cp.setContent(messengerPage('Sonar Jewellery', owChat))
          await cp.waitForTimeout(300)
          await cp.screenshot({ path: join(OUT, '57-customer-messenger-phone.png'), fullPage: true })
          shots.push('57-customer-messenger-phone')
          step('the customer\'s Messenger: the bracelet\'s photo, then its name and price, whether to order it; the details question, the summary and the confirmation, in that order',
            owChat.filter((x) => x.photo).length === 1 && /^Irregular C Cuff Bracelet Silver\nDam ৳799/.test(owChat[owChat.findIndex((x) => x.photo) + 1]?.text ?? '')
              && owChat.findIndex((x) => x.photo) < owChat.findIndex((x) => x.text === 'Eta order korte chan?'), JSON.stringify(owChat.map((x) => x.photo ? '[photo]' : x.text)))
          await cp.close()
        }
      }
      if (tag === 'desk') {
        for (const [file, shop, list] of [['58-status-by-phone-messenger', 'Sonar Jewellery', stChat], ['59-change-needs-proof-messenger', 'Sonar Jewellery', sxChat],
          ['60-all-bracelets-ata-messenger', 'Sonar Jewellery', brChat], ['61-unknown-photo-messenger', 'Sonar Jewellery', upChat],
          ['62-wrong-number-messenger', 'Sonar Jewellery', wnChat], ['63-bracelet-dekhao-pic-messenger', 'Sonar Jewellery', bdChat],
          ['64-all-products-messenger', 'Sonar Jewellery', apChat], ['65-three-at-a-time-messenger', 'Sonar Jewellery', spChat],
          ['66-chose-one-mid-way-messenger', 'Sonar Jewellery', chose.chat], ['67-ok-mid-way-messenger', 'Sonar Jewellery', okay.chat]]) {
          const cp = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
          await cp.setContent(messengerPage(shop, list))
          await cp.waitForTimeout(300)
          await cp.screenshot({ path: join(OUT, `${file}.png`), fullPage: true })
          shots.push(file)
          await cp.close()
        }
      }
      // Unified Inbox → AI Management: each tab, with a conversation open on the computer.
      for (const [name, queue, id, chat] of [['8-ai-active', 'ACTIVE', dConv, false], ['9-ai-order-requests', 'ORDER_REQUEST', conv, false], ['10-ai-unreplied', 'UNREPLIED', kConv, true],
        ['10b-ai-preorders', 'PREORDER', pConv, true], ['11-ai-tickets', 'TICKET', fConv, true], ['12-ai-resolved', 'RESOLVED', gConv, true],
        ['10c-ai-failed-try', 'UNREPLIED', failConv, true], ['10d-ai-unknown-photo', 'UNREPLIED', upConv, false]]) {
        await go(`/admin/inbox?view=ai&queue=${queue}${tag === 'desk' ? `&c=${id}` : ''}`, 4000)
        if (tag === 'desk' && name === '10c-ai-failed-try') {
          const bar = await page.locator('[role=status]').filter({ hasText: 'Unreplied' }).first().innerText().catch(() => '')
          step('Unified Inbox → Unreplied: the failed try is listed, and above the chat it says it waits for a person and why', /Unreplied/.test(bar) && /AI generation failed/.test(bar) && /Last try failed/.test(bar), bar)
          // In the list: no "Handoff sent" where none went (the failed try); the earphones chat got the handoff message.
          const failedRow = await page.getByRole('button').filter({ hasText: 'Lamia Akter' }).first().innerText().catch(() => '')
          const photoRow = await page.getByRole('button').filter({ hasText: 'Rima Sultana' }).first().innerText().catch(() => '')
          step('the Unreplied list says why each chat waits: "AI generation failed" for the failed try (no "Handoff sent": none went), "Needs staff answer" for the photo it could not match',
            /AI generation failed/.test(failedRow) && !/Handoff sent/.test(failedRow) && /Needs staff answer/.test(photoRow) && /could not match/.test(photoRow), JSON.stringify({ failedRow, photoRow }))
        }
        await shoot(page, `${name}-${tag}`)
        if (tag === 'phone' && chat) {
          await go(`/admin/inbox?view=ai&queue=${queue}&c=${id}`, 4000)
          await shoot(page, `${name}-chat-${tag}`)
        }
      }
      await go('/admin/inbox', 3500)
      await shoot(page, `13-messages-${tag}`)
      // The menu: Messages and Unified Inbox (the assistant's lists), one under the other, straight under Messaging.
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
        const tabRow = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Messaging"] a')].map((a) => `${a.textContent.trim()}${a.getAttribute('aria-current') ? '*' : ''}`))
        step('the menu lists Messages and Unified Inbox straight under Messaging, before Comments, with no row over them, and lights up the one open; the tab row says the same',
          at('Messages') >= 0 && at('Unified Inbox') === at('Messages') + 1 && at('Comments') === at('Messages') + 2 && !names.some((x) => x.startsWith('AI Management'))
            && names.filter((x) => x.startsWith('Unified Inbox')).length === 1
            && onMessages.some((x) => x.startsWith('Messages')) && onAi.some((x) => x.startsWith('Unified Inbox')) && !onAi.some((x) => x.startsWith('Messages'))
            && tabRow[0]?.startsWith('Messages') && /^Unified Inbox.*\*$/.test(tabRow[1] ?? '') && !tabRow[0].endsWith('*'),
          JSON.stringify({ names: names.slice(0, 40), onMessages, onAi, tabRow }))
        const tabs = await page.evaluate(() => [...document.querySelectorAll('[role="tablist"][aria-label="Unified Inbox"] [role="tab"]')].map((t) => t.textContent.trim()))
        step('Unified Inbox\'s eight tabs sit in one row across the top: Active, Order requests, Unreplied, Tickets, Resolved, Pre-orders, Advance payment, Spam',
          tabs.length === 8 && ['Active', 'Order requests', 'Unreplied', 'Tickets', 'Resolved', 'Pre-orders', 'Advance payment', 'Spam'].every((name, n) => tabs[n]?.startsWith(name)),
          JSON.stringify(tabs))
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
      await go('/admin/ai/knowledge', 4000)
      const kf = page.getByText('Knowledge files', { exact: true }).first()
      if (await kf.count()) { await kf.evaluate((el) => el.scrollIntoView({ block: 'start' })); await page.evaluate(() => window.scrollBy(0, -90)); await page.waitForTimeout(400) }
      if (tag === 'desk') step('Training lists the knowledge file', (await page.getByTestId('knowledge-doc').count()) === 1 && /Return policy/.test(await page.getByTestId('knowledge-doc').first().innerText()),
        JSON.stringify({ url: page.url(), docs: await page.getByTestId('knowledge-doc').count(), page: (await page.locator('main').innerText().catch(() => '')).slice(0, 300) }))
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
      await go('/admin/ai/chat-reply?scenario=returns', 3000)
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
        step('Try it: the summary in Banglish, then a PREVIEW order after "ji confirm"', /৳1,330/.test(shown) && /PREVIEW/.test(shown) && /Order confirm korte/.test(shown), shown.slice(-1500))
      }
      if (tag === 'desk') {
        // The chat stays on this device: after a reload it is still there, with what the assistant did.
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.waitForTimeout(3000)
        const kept = await testChat.innerText()
        step('Test your assistant: the chat is still there after a reload (kept on this device for 7 days)', /PREVIEW/.test(kept) && /Order confirm korte/.test(kept) && /What it did/.test(kept), kept.slice(-500))
      }
      const what = testChat.getByRole('button', { name: /What it did/ }).last()
      if (await what.count()) await what.click()
      await page.waitForTimeout(500)
      await shoot(page, `3-try-it-${tag}`, tag === 'desk')
      // "ring ache?" in a new test chat: yes, with each ring's name and price (from the catalog at once, the model not asked).
      await testChat.getByRole('button', { name: 'New chat' }).click()
      await page.waitForTimeout(400)
      await box.fill('ring ache?')
      await box.press('Enter')
      for (let i = 0; i < 24; i++) { await page.waitForTimeout(500); if (/Eta order korte chan\?/.test(await testChat.innerText().catch(() => ''))) break }
      const ringChat = await testChat.innerText().catch(() => '')
      const cardsShown = await testChat.getByRole('region', { name: 'Products' }).count().catch(() => 0)
      step(`Test your assistant (${tag === 'desk' ? 'computer' : 'phone'}): "ring ache?" gets each ring as a card with its photo, name and each colour's price, then whether to order it, the stud earrings left out`,
        /Ancient Ring/.test(ringChat) && /Silver: ৳1,250/.test(ringChat) && /Gold: ৳1,450/.test(ringChat) && /Eta order korte chan\?/.test(ringChat) && !/Leaf Stud/.test(ringChat), ringChat.slice(-400) + ` cards:${cardsShown}`)
      const whatRing = testChat.getByRole('button', { name: /What it did/ }).last()
      if (await whatRing.count()) await whatRing.click()
      await page.waitForTimeout(500)
      await shoot(page, `42-ring-ache-${tag}`)
      // Train AI under the reply: the reply the owner wants, saved as an approved answer; the chat carries on from it.
      const train = testChat.getByRole('button', { name: 'Train AI' }).last()
      if (await train.count()) {
        await train.click()
        const dialog = page.getByRole('dialog', { name: 'Train AI' })
        await dialog.getByLabel('Reply like this').fill('Ji apu, amader Ancient Ring ache: 925 silver, dam ৳1,250 theke ৳1,450. Kon size niben?')
        await page.waitForTimeout(300)
        await shoot(page, `53-train-ai-${tag}`)
        await dialog.getByRole('button', { name: 'Save and train' }).click()
        await page.waitForTimeout(1500)
        const trained = await testChat.innerText().catch(() => '')
        step(`Train AI (${tag === 'desk' ? 'computer' : 'phone'}): the reply the owner wrote takes the old one's place, marked Trained, and is an approved answer`,
          /amader Ancient Ring ache: 925 silver/.test(trained) && /Trained/.test(trained)
            && ((await call('GET', '/rest/v1/ai_examples?select=reply_text,status')).body ?? []).some((e) => /925 silver/.test(e.reply_text ?? '') && e.status === 'APPROVED'), trained.slice(-400))
        await shoot(page, `54-trained-${tag}`)
      }

      // ---- AI Management: Advance payment and Spam, after Pre-orders
      await go('/admin/inbox?view=ai&queue=PAYMENT', 3500)
      const firstPay = page.getByRole('button', { name: /Rumana/ }).first()
      if (await firstPay.count()) { await firstPay.click(); await page.waitForTimeout(1500) }
      if (tag === 'desk') {
        const tabs = await page.getByRole('tablist', { name: 'Unified Inbox' }).innerText().catch(() => '')
        step('Unified Inbox tabs in order: Active, Order requests, Unreplied, Tickets, Resolved, Pre-orders, Advance payment, Spam',
          /Active[\s\S]*Order requests[\s\S]*Unreplied[\s\S]*Tickets[\s\S]*Resolved[\s\S]*Pre-orders[\s\S]*Advance payment[\s\S]*Spam/.test(tabs), tabs)
      }
      await shoot(page, `51-advance-payment-${tag}`)
      await go('/admin/inbox?view=ai&queue=SPAM', 3500)
      await shoot(page, `52-spam-${tag}`)

      // ---- Comment replies: the four switches, Post settings, Test a comment, the defaults, a post's own settings, the practice check
      // On a phone, none of the new pages scrolls sideways (a long post caption in Test a comment once widened the page).
      const sideways = async (name) => {
        if (tag !== 'phone') return
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        step(`no sideways scroll on a phone: ${name}`, over <= 1, `${over}px wider than the screen`)
      }
      await go('/admin/inbox/comment-replies', 4000)
      await sideways('Comment replies')
      await shoot(page, `31-comment-replies-${tag}`, tag === 'desk')
      // Where the price goes: one choice on the card (In their inbox now), saved at a tap.
      const auto = page.getByTestId('automate-all-posts')
      const wayPick = auto.getByRole('radiogroup', { name: 'Where the price goes' })
      const picked = async () => (await wayPick.getByRole('radio', { checked: true }).innerText().catch(() => '')).trim()
      const wayNow = await picked()
      await wayPick.getByRole('radio', { name: 'Both' }).click()
      await page.waitForTimeout(1500)
      const savedBoth = (await rpc('inbox_comment_settings', {}, T)).body?.settings ?? {}
      const wayBothNow = await picked()
      await auto.scrollIntoViewIfNeeded()
      await page.mouse.move(2, 2)
      await auto.screenshot({ path: join(OUT, `31b-comment-price-both-${tag}.png`) }).then(() => shots.push(`31b-comment-price-both-${tag}`)).catch(() => {})
      await wayPick.getByRole('radio', { name: 'In their inbox' }).click()
      await page.waitForTimeout(1500)
      const savedInbox = (await rpc('inbox_comment_settings', {}, T)).body?.settings ?? {}
      await auto.screenshot({ path: join(OUT, `31c-comment-price-inbox-${tag}.png`) }).then(() => shots.push(`31c-comment-price-inbox-${tag}`)).catch(() => {})
      step(`Comment replies (${tag === 'desk' ? 'computer' : 'phone'}): "When a customer asks the price" is one choice on the card: Both saves the price for under the comment with the private message on, In their inbox takes it out of public again`,
        wayNow === 'In their inbox' && wayBothNow === 'Both' && savedBoth.public?.say_price === true && savedBoth.private?.on === true && savedBoth.public?.on === true
          && savedInbox.public?.say_price === false && savedInbox.private?.on === true && (await picked()) === 'In their inbox',
        JSON.stringify({ wayNow, wayBothNow, both: [savedBoth.public, savedBoth.private], inbox: [savedInbox.public, savedInbox.private] }))
      await sideways('Comment replies, the price choice')
      const panel = page.getByTestId('comment-test-panel')
      // It starts on the newest post that gets replies: not the live video (live videos are off), not the post turned off.
      const postPick = panel.getByRole('combobox', { name: 'Post' })
      const firstPick = await postPick.innerText().catch(() => '')
      if (tag === 'desk') step('Test a comment starts on the newest post that gets replies (not the live video while live videos are off, not a post turned off)',
        /Ancient Ring/.test(firstPick) && !/LIVE:|Clover/.test(firstPick), firstPick)
      if (!/Ancient Ring/.test(firstPick)) {
        await postPick.click()
        await page.getByRole('option', { name: /Ancient Ring/ }).click()
      }
      await panel.getByLabel('Comment', { exact: true }).fill('f u c k this page')
      await panel.getByRole('button', { name: 'Test', exact: true }).click()
      await panel.getByTestId('comment-test-result').waitFor({ timeout: 20000 }).catch(() => {})
      const badShown = await panel.innerText().catch(() => '')
      if (tag === 'desk') step('Comment replies page: Test a comment says a spaced-out bad word would be deleted', /Deleted/.test(badShown) && /Bad word: f\*\*k/.test(badShown), badShown.slice(0, 400))
      await panel.scrollIntoViewIfNeeded()
      await page.mouse.move(2, 2)
      await shoot(page, `32-comment-test-bad-${tag}`)
      await panel.getByLabel('Comment', { exact: true }).fill('Price koto?')
      await panel.getByRole('button', { name: 'Test', exact: true }).click()
      await page.waitForTimeout(2500)
      const goodShown = await panel.innerText().catch(() => '')
      if (tag === 'desk') step('Comment replies page: Test a comment shows the public reply and the private message', /Public reply/.test(goodShown) && /Private message/.test(goodShown) && /Ancient Ring er dam/.test(goodShown), goodShown.slice(0, 500))
      await page.mouse.move(2, 2)
      await shoot(page, `33-comment-test-reply-${tag}`)
      if (tag === 'desk') {
        await page.getByRole('button', { name: 'Edit defaults' }).click()
        await page.waitForTimeout(800)
        const dlg = await page.getByRole('dialog').innerText()
        step('Edit defaults: removal first (bad words Delete, the AI catches insults, links, phone numbers, your words, allowed words), then where the price goes, the replies and live videos',
          /Automatic comment removal/.test(dlg) && /Bad words/.test(dlg) && /The AI also catches insults/.test(dlg) && /Allowed words/.test(dlg) && /When a customer asks the price/.test(dlg)
            && /In their inbox/.test(dlg) && /Under the comment/.test(dlg) && /Public replies/.test(dlg) && /Live videos/.test(dlg), dlg.slice(0, 900))
        await shoot(page, '34-comment-defaults-desk')
        await page.keyboard.press('Escape')
        await page.waitForTimeout(400)
        await page.getByTestId('post-row').first().getByRole('button', { name: 'Change' }).click()
        await page.waitForTimeout(800)
        await page.getByLabel('Its own replies').check().catch(() => {})
        await page.waitForTimeout(300)
        await shoot(page, '35-post-settings-desk')
        await page.keyboard.press('Escape')
        await page.waitForTimeout(400)
        await page.getByRole('button', { name: 'Check with practice comments' }).click()
        await page.getByTestId('comment-check-results').waitFor({ timeout: 60000 }).catch(() => {})
        await page.waitForTimeout(500)
        await shoot(page, '36-comment-check-desk')
        await page.keyboard.press('Escape')
      }

      // ---- AI Product Map: Make groups for me, Save, Recommend
      await go('/admin/inbox/product-map', 3500)
      await sideways('AI Product Map')
      if (tag === 'desk') {
        await page.getByRole('button', { name: 'Make groups for me' }).click()
        await page.getByRole('button', { name: 'Replace' }).click().catch(() => {})
        await page.waitForTimeout(600)
        await page.getByRole('button', { name: 'Expand all' }).click()
        await page.waitForTimeout(400)
        const groupsShown = await page.getByTestId('product-groups').innerText()
        step('Make groups for me: rings, necklaces, earrings, bracelets and chains, with the words customers use, waiting for Save',
          /Ring/.test(groupsShown) && /Necklace/.test(groupsShown) && /Earring/.test(groupsShown) && /angti/.test(groupsShown) && await page.getByTestId('map-save-bar').isVisible(), groupsShown.slice(0, 600))
        await shoot(page, '37-product-map-desk', true)
        await page.getByTestId('map-save-bar').getByRole('button', { name: 'Save' }).click()
        await page.waitForTimeout(1500)
      }
      const rec = page.getByTestId('recommend')
      await rec.getByLabel('What is the customer looking for?').fill('ekta angti dekhan')
      await rec.getByRole('button', { name: 'Search' }).click()
      await rec.getByTestId('recommend-result').waitFor({ timeout: 15000 }).catch(() => {})
      const recShown = await rec.innerText().catch(() => '')
      if (tag === 'desk') step('Recommend: "ekta angti dekhan" names the Ring group and shows the ring', /Ring/.test(recShown) && /Ancient Ring/.test(recShown), recShown.slice(0, 400))
      await rec.scrollIntoViewIfNeeded()
      await shoot(page, `38-product-recommend-${tag}`)

      // ---- AI Trainer: the plan, teach by chatting, the Full check
      await go('/admin/inbox/trainer', 4000)
      await sideways('AI Trainer')
      await shoot(page, `39-trainer-${tag}`, tag === 'desk')
      if (tag === 'desk') {
        const teachBox = page.getByTestId('teach-by-chatting')
        await teachBox.getByRole('textbox').fill('When asked about wholesale, hand it to the team')
        await teachBox.getByRole('button', { name: 'Send' }).click()
        await teachBox.getByTestId('trainer-change').waitFor({ timeout: 20000 }).catch(() => {})
        await page.waitForTimeout(1200)
        const tShown = await page.getByTestId('trainer-changes').innerText().catch(() => '')
        step('AI Trainer page: teaching by chatting makes a change card that waits to be added to the training draft', /1 change ready/.test(tShown) && /Wholesale goes to the team/.test(tShown) && /Add to the draft/.test(tShown), tShown.slice(0, 400))
        await teachBox.scrollIntoViewIfNeeded()
        await shoot(page, '40-trainer-teach-desk')
        await page.locator('#full-check').scrollIntoViewIfNeeded()
        await page.getByTestId('check-results').locator('li').first().click().catch(() => {})
        await page.waitForTimeout(400)
        await shoot(page, '41-trainer-full-check-desk')
      }
      // ---------------------------------------------------------------- AI Messaging: its own menu and its 22 pages
      if (tag === 'desk') {
        // Something to show on each page, made the way an owner would (nothing is sent to a customer by any of it).
        const seg = await rpc('ai_segment_save', { p: { name: 'Messenger, no order yet', filter: { platforms: ['FACEBOOK'], has_order: 'NO' } } }, T)
        const cast = await rpc('ai_broadcast_save', { p: { name: 'Eid offer', body: 'Assalamu alaikum {name}, Eid e sob ring e 10% chhar. Dekhte chaile bolun.', segment_id: seg.body?.id ?? null } }, T)
        const started = cast.body?.id ? await rpc('ai_broadcast_start', { p_id: cast.body.id, p_at: new Date(Date.now() + 2 * 86400_000).toISOString() }, T) : { status: 0, body: null }
        const teamNow = await rpc('ai_team', {}, T)
        const people = (teamNow.body?.members ?? []).map((m) => m.user_id)
        const rule = await rpc('ai_assignment_save', { p: { mode: 'LEAST_BUSY', members: people, paused: [], new_chat: true, handover: true, only_checked_in: false, max_open: 40 } }, T)
        const hours = Object.fromEntries(['sat', 'sun', 'mon', 'tue', 'wed', 'thu'].map((d) => [d, ['10:00', '20:00']]))
        const biz = await rpc('ai_business_save', { p: { type: 'BOTH', hours, slot_minutes: 30, notice_minutes: 60, days_ahead: 30, auto_confirm: false, allow_cancel: true, allow_reschedule: true, change_notice_hours: 2,
          note: 'Bring the ring for resizing in its box.', contact: { website: 'https://my-store.example', phone: '01711000000' } } }, T)
        const service = await rpc('ai_service_save', { p: { name: 'Ring resizing', description: 'We resize a ring you bought from us while you wait.', duration_minutes: 30, price: 300, capacity: 1 } }, T)
        // The next open day, 11:00 in Bangladesh.
        let when = null
        for (let d = 1; d <= 8 && !when; d++) {
          const day = new Date(Date.now() + 6 * 3600_000 + d * 86400_000).toISOString().slice(0, 10)
          const free = service.body?.id ? (await rpc('ai_slots', { p_service: service.body.id, p_day: day }, T)).body?.free ?? [] : []
          if (free.includes('11:00')) when = day
        }
        const booking = when ? await rpc('ai_booking_save', { p: { service_id: service.body.id, starts_at: `${when}T11:00:00+06:00`, customer_name: 'Salma Akter', customer_phone: '01711000111', confirmed: false } }, T) : { status: 0, body: null }
        const twice = when ? await rpc('ai_booking_save', { p: { service_id: service.body.id, starts_at: `${when}T11:00:00+06:00`, customer_name: 'Another customer' } }, T) : { status: 0, body: null }
        step('Growth and team, saved as an owner would: a segment, a broadcast scheduled for later (its audience fixed, nothing sent), and a rule that shares chats out',
          seg.status === 200 && seg.body?.size?.contacts >= 1 && started.status === 200 && started.body?.audience >= 1 && rule.status === 200 && rule.body?.mode === 'LEAST_BUSY',
          JSON.stringify({ seg: seg.body ?? seg.status, started: started.body ?? started.status, rule: rule.body ?? rule.status, team: people.length }))
        step('Business Settings: products and services, opening hours, a service and a booking; the same time cannot be booked twice',
          biz.status === 200 && biz.body?.type === 'BOTH' && service.status === 200 && booking.status === 200 && booking.body?.number === 1001 && booking.body?.status === 'PENDING'
            && twice.status >= 400 && /already taken/.test(JSON.stringify(twice.body)),
          JSON.stringify({ biz: biz.body?.type ?? biz.status, service: service.status, when, booking: booking.body ?? booking.status, twice: twice.body }))

        await go('/admin/ai', 4500)
        const menu = page.getByTestId('ai-workspace-nav')
        const wanted = ['Dashboard', 'Unified Inbox', 'AI Controls', 'Version Control', 'AI Trainer', 'Chat Reply', 'Comment Reply', 'Meta Ads', 'Meta Conversation', 'AI Knowledge', 'AI Product Map', 'Performance', 'Lead Center', 'Orders',
          'Auto Funnel', 'Contacts', 'Segments', 'Broadcast', 'Reports', 'Team Overview', 'Agent Assignment', 'Team Performance', 'Business Settings', 'Credits', 'Billing']
        const clean = (list) => list.map((t) => t.trim().split('\n')[0])
        const names = clean(await menu.getByRole('link', { includeHidden: true }).allInnerTexts().catch(() => []))
        const groupNames = clean(await menu.locator('button[aria-expanded]').allInnerTexts().catch(() => []))
        const openNow = async () => clean(await menu.locator('button[aria-expanded="true"]').allInnerTexts().catch(() => []))
        const pagesOf = async (group) => clean(await menu.getByTestId('ai-nav-group').filter({ has: page.locator('button', { hasText: group }) }).getByRole('link', { includeHidden: true }).allInnerTexts().catch(() => []))
        step('AI Messaging has a short menu of its own: the dashboard, Unified Inbox, AI Controls, Version Control and five groups, nothing open on the dashboard, and all 25 pages in it',
          JSON.stringify(groupNames) === JSON.stringify(['AI Sales Agent', 'Sales Funnel', 'Growth', 'My Team', 'Settings']) && (await openNow()).length === 0
            && wanted.every((w) => names.includes(w)) && wanted.map((w) => names.indexOf(w)).every((n, i, a) => i === 0 || n > a[i - 1]),
          JSON.stringify({ groupNames, open: await openNow(), names }))
        await shoot(page, '70-ai-messaging-dashboard-desk')
        // A group opens its pages under it; one group is open at a time; a page keeps its group open.
        await menu.locator('button', { hasText: 'Sales Funnel' }).click({ timeout: 3000 }).catch(() => {})
        await page.waitForTimeout(500)
        const funnelOpen = await openNow()
        const funnelPages = await pagesOf('Sales Funnel')
        await menu.locator('button', { hasText: 'Growth' }).click({ timeout: 3000 }).catch(() => {})
        await page.waitForTimeout(500)
        const growthOpen = await openNow()
        await menu.locator('button', { hasText: 'Sales Funnel' }).click({ timeout: 3000 }).catch(() => {})
        await page.waitForTimeout(400)
        await menu.getByRole('link', { name: 'Lead Center' }).click({ timeout: 3000 }).catch(() => {})
        await page.waitForTimeout(2500)
        const onLeads = { url: page.url(), open: await openNow(), here: clean(await menu.locator('a[aria-current="page"]').allInnerTexts().catch(() => [])) }
        step('a group opens to show its pages, one group at a time, and stays open on the page chosen from it',
          JSON.stringify(funnelOpen) === JSON.stringify(['Sales Funnel']) && JSON.stringify(funnelPages) === JSON.stringify(['Performance', 'Lead Center', 'Orders', 'Auto Funnel'])
            && JSON.stringify(growthOpen) === JSON.stringify(['Growth']) && /\/admin\/ai\/leads$/.test(onLeads.url) && JSON.stringify(onLeads.open) === JSON.stringify(['Sales Funnel'])
            && JSON.stringify(onLeads.here) === JSON.stringify(['Lead Center']),
          JSON.stringify({ funnelOpen, funnelPages, growthOpen, onLeads }))
        await page.mouse.move(700, 500).catch(() => {})
        await shoot(page, '82-ai-menu-sales-funnel-open-desk')
        // Unified Inbox inside the workspace: the assistant's lists fill the page, under the workspace's own menu.
        await menu.getByRole('link', { name: 'Unified Inbox' }).click()
        await page.waitForTimeout(3500)
        const inboxTabs = await page.evaluate(() => [...document.querySelectorAll('[role="tablist"][aria-label="Unified Inbox"] [role="tab"]')].map((t) => t.textContent.trim()))
        const inboxHere = clean(await menu.locator('a[aria-current="page"]').allInnerTexts().catch(() => []))
        const tabsRow = await page.locator('nav[aria-label="Messaging"]').count()
        const box = await page.locator('main [role="tablist"][aria-label="Unified Inbox"]').first().boundingBox().catch(() => null)
        step('AI Messaging → Unified Inbox opens the inbox on its own address inside the workspace: its eight lists, no Messaging tab row over it, the menu lit on it',
          /\/admin\/ai\/inbox/.test(page.url()) && inboxTabs.length === 8 && inboxTabs[0]?.startsWith('Active') && inboxTabs[2]?.startsWith('Unreplied')
            && inboxHere.length === 1 && inboxHere[0].startsWith('Unified Inbox') && tabsRow === 0 && (await menu.isVisible()) && !!box && box.y < 150,
          JSON.stringify({ url: page.url(), inboxTabs, inboxHere, tabsRow, y: box?.y }))
        await page.getByRole('tab', { name: /Unreplied/ }).click().catch(() => {})
        await page.waitForTimeout(1500)
        await page.mouse.move(700, 500).catch(() => {})
        await shoot(page, '84-ai-unified-inbox-desk')
        step('its lists switch on the same address (Unreplied)', /\/admin\/ai\/inbox\?.*queue=UNREPLIED/.test(page.url()), page.url())
        // The main menu: SMS, Email and WhatsApp are Marketing Messages, an item of its own; Messaging keeps the chats.
        await go('/admin/email', 3500)
        const mainMenu = page.locator('nav[aria-label="Admin"]')
        const mainText = (await mainMenu.innerText().catch(() => '')).replace(/\s+/g, ' ')
        const at = (w) => mainText.indexOf(w)
        const mmOpen = await mainMenu.locator('button[aria-label="Collapse Marketing Messages"]').count()
        step('the main menu has Marketing Messages (SMS, Email, WhatsApp) as its own item under Growth, open on the Email page, and Messaging no longer lists them',
          at('Marketing Messages') > at('AI Messaging') && at('SMS') > at('Marketing Messages') && at('Email') > at('SMS') && at('WhatsApp') > at('Email') && at('Ads & Marketing') > at('WhatsApp')
            && !/Messages to customers/.test(mainText) && !/WhatsApp|SMS|Email/.test(mainText.slice(at('Unified Inbox'), at('AI Messaging'))) && mmOpen === 1
            && /Email/.test((await page.locator('main').innerText().catch(() => '')).slice(0, 300)),
          JSON.stringify({ mainText: mainText.slice(0, 700), mmOpen }))
        await shoot(page, '83-marketing-messages-menu-desk')
        await go('/admin/ai', 4000)
        const dash = await page.locator('main').innerText().catch(() => '')
        step('Dashboard: a greeting, yesterday in a sentence, the six main figures, what to do today, leads, chat orders and bookings, from the store\'s own records',
          /Good (morning|afternoon|evening)/.test(dash) && /Total messages/.test(dash) && /AI handled/.test(dash) && /Human handled/.test(dash) && /Busiest day/.test(dash) && /Remaining credits/.test(dash)
            && /What to do today/.test(dash) && /Total leads/.test(dash) && /Taken by the AI/.test(dash) && /Bookings/.test(dash) && !/not installed yet/.test(dash),
          dash.slice(0, 900))
        // AI Controls, a page of its own in the side menu (11 Dec 2026, at the owner's word: not on the dashboard): Fullfilio
        // AI on and off in plain switches (chats, each channel, comments, bad comments, the time after which a chat the team
        // has not answered goes back to the AI), how it replies, and how it shows products.
        const dashHasSwitches = await page.getByTestId('ai-controls').count()
        await go('/admin/ai/controls', 4000)
        const controlsPage = await page.locator('main').innerText().catch(() => '')
        const controls = page.getByTestId('ai-controls')
        const controlsText = await controls.innerText().catch(() => '')
        const aiRow = async () => (await call('GET', '/rest/v1/ai_settings?select=enabled,resume_after_minutes')).body?.[0]
        // Two switches at the top (the owner's list, 11 Dec 2026): AI replies and AI comment replies, each saying what it
        // is doing now; everything else is below under Advanced settings. The publish bar is on Version Control now.
        const master = controls.getByRole('switch', { name: 'AI replies', exact: true })
        const commentsMaster = controls.getByRole('switch', { name: 'AI comment replies', exact: true })
        const wasOn = (await aiRow())?.enabled === true
        const onText = await page.getByTestId('ai-replies-status').innerText().catch(() => '')
        await master.click().catch(() => {})
        await page.waitForTimeout(1500)
        const offNow = (await aiRow())?.enabled === false
        const offText = await page.getByTestId('ai-replies-status').innerText().catch(() => '')
        await shoot(page, '85b-ai-switched-off-desk')
        await master.click().catch(() => {})
        await page.waitForTimeout(1500)
        const onAgain = (await aiRow())?.enabled === true
        // AI comment replies: one switch turns both kinds of reply off, and on again.
        const commentsBefore = await page.getByTestId('ai-comment-replies-status').innerText().catch(() => '')
        const commentsWereOn = await commentsMaster.isChecked().catch(() => false)
        await commentsMaster.click().catch(() => {})
        await page.waitForTimeout(1500)
        const commentsFlipped = await page.getByTestId('ai-comment-replies-status').innerText().catch(() => '')
        const under = await controls.getByRole('switch', { name: 'Reply under comments' }).isChecked().catch(() => null)
        const inbox = await controls.getByRole('switch', { name: 'Send the answer to their inbox' }).isChecked().catch(() => null)
        await commentsMaster.click().catch(() => {})
        await page.waitForTimeout(1500)
        const commentsBack = await page.getByTestId('ai-comment-replies-status').innerText().catch(() => '')
        await controls.getByRole('combobox', { name: 'When your team has not answered' }).click().catch(() => {})
        await page.getByRole('option', { name: 'After 12 hours' }).click().catch(() => {})
        await page.waitForTimeout(1500)
        const timer = (await aiRow())?.resume_after_minutes
        const barOnControls = await page.getByTestId('publish-bar').count()
        const note = await page.getByTestId('controls-versions-note').innerText().catch(() => '')
        await page.mouse.move(0, 0)
        await shoot(page, '85-ai-controls-desk', true)
        // The same page at phone width: the Advanced settings card (13 Dec 2026, the owner: "optimize this section").
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(600)
        await page.getByTestId('ai-advanced').screenshot({ path: join(OUT, '85c-ai-advanced-phone.png') }).catch(() => {})
        shots.push('85c-ai-advanced-phone')
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.waitForTimeout(400)
        step('AI Controls: two switches at the top, AI replies and AI comment replies, each with what it is doing now; off and on are saved at once; the rest is under Advanced settings',
          dashHasSwitches === 0 && /AI Controls/.test(controlsPage) && /How it replies/.test(controlsPage) && /Banglish \+ English/.test(controlsPage) && /Change and cancel orders/.test(controlsPage)
            && /Showing products/.test(controlsPage) && /How many at once/.test(controlsPage) && /AI replies/.test(controlsText) && /AI comment replies/.test(controlsText) && /Advanced settings/.test(controlsText)
            && /Reply under comments/.test(controlsText) && /Send the answer to their inbox/.test(controlsText) && /Remove bad comments/.test(controlsText) && /If your team does not answer/.test(controlsText)
            && wasOn && /^On: answering chats on \d+ channel/.test(onText.trim()) && offNow && /^Off: your team answers every chat/.test(offText.trim()) && onAgain && timer === 720
            && commentsWereOn !== null && (commentsWereOn ? /^Off/.test(commentsFlipped.trim()) && under === false && inbox === false : /^On: replies under the comment and in their inbox/.test(commentsFlipped.trim()) && under === true && inbox === true)
            && (commentsWereOn ? /^On/.test(commentsBack.trim()) : /^Off/.test(commentsBack.trim())),
          JSON.stringify({ dashHasSwitches, wasOn, onText, offNow, offText, onAgain, timer, commentsWereOn, commentsBefore, commentsFlipped, under, inbox, commentsBack, controlsText: controlsText.slice(0, 300) }))
        step('AI Controls no longer carries the version bar: a line at the bottom points to Version Control',
          barOnControls === 0 && /Version Control/.test(note), JSON.stringify({ barOnControls, note }))
        // Back to "Never", so no chat of this run comes back by itself.
        await controls.getByRole('combobox', { name: 'When your team has not answered' }).click().catch(() => {})
        await page.getByRole('option', { name: 'Never' }).click().catch(() => {})
        await page.waitForTimeout(1200)

        // Version Control, a page of its own (11 Dec 2026, at the owner's word): the version bar, every version, and
        // the trash. An old version is moved to the trash, waits there 14 days, and can be put back.
        await go('/admin/ai/versions', 4000)
        const vcPage = await page.locator('main').innerText().catch(() => '')
        const vcBar = await page.getByTestId('publish-bar').count()
        const versionRows = page.getByTestId('training-version')
        const rowCount = await versionRows.count()
        let trashedName = ''
        for (let i = 0; i < rowCount && !trashedName; i++) {
          const row = versionRows.nth(i)
          const text = await row.innerText().catch(() => '')
          if (/Published\n|\nPublished$|Published\s*$/m.test(text.split('\n').slice(0, 3).join('\n'))) continue
          await row.getByRole('button', { name: /^Actions for Version/ }).click().catch(() => {})
          const item = page.getByRole('menuitem', { name: 'Move to trash' })
          if (!(await item.count())) { await page.keyboard.press('Escape'); continue }
          trashedName = text.split('\n').map((l) => l.trim()).find((l) => l && !/^v\d+$/.test(l)) ?? 'a version'
          await item.click().catch(() => {})
          await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click().catch(() => {})
          await page.waitForTimeout(1800)
        }
        const trashText = await page.getByTestId('training-trash').innerText().catch(() => '')
        const inTrash = await page.getByTestId('trashed-version').count()
        const rowsAfter = await versionRows.count()
        await page.getByTestId('training-trash').scrollIntoViewIfNeeded().catch(() => {})
        await page.mouse.move(0, 0)
        await shoot(page, '88-version-control-trash-desk', true)
        await page.getByTestId('trashed-version').first().getByRole('button', { name: 'Put back' }).click().catch(() => {})
        await page.waitForTimeout(1800)
        const inTrashAfter = await page.getByTestId('trashed-version').count()
        const rowsBack = await versionRows.count()
        step('Version Control (its own page in the side menu): the version bar, every version, and the trash; an old version moved to the trash is kept 14 days and can be put back',
          /Version Control/.test(vcPage) && vcBar === 1 && rowCount >= 2 && !!trashedName && inTrash === 1 && rowsAfter === rowCount - 1 && /Deleted in 14 days/.test(trashText)
            && /kept for 14 days, then deleted for good/.test(trashText) && inTrashAfter === 0 && rowsBack === rowCount,
          JSON.stringify({ vcBar, rowCount, trashedName, inTrash, rowsAfter, trashText: trashText.slice(0, 300), inTrashAfter, rowsBack }))

        // Every page of the menu opens and shows its own content (none says its SQL is missing, none fails).
        const opened = []
        for (const [path, heading] of [['controls', 'AI Controls'], ['versions', 'Version Control'], ['credits', 'Credits'], ['trainer', 'AI Trainer'], ['chat-reply', 'Chat Reply'], ['comment-reply', 'Comment Reply'], ['meta-ads', 'Meta Ads'], ['meta-conversations', 'Meta Conversation'],
          ['knowledge', 'AI Knowledge'], ['product-map', 'Product Map'], ['performance', 'Performance'], ['leads', 'Lead Center'], ['orders', 'Orders'], ['auto-funnel', 'Auto Funnel'], ['contacts', 'Contacts'],
          ['segments', 'Segments'], ['broadcast', 'Broadcast'], ['reports', 'Chat reports'], ['team', 'Team Overview'], ['assignment', 'Agent Assignment'], ['team-performance', 'Team Performance'],
          ['billing', 'Billing'], ['business', 'Business Settings']]) {
          await go(`/admin/ai/${path}`, 2600)
          const text = await page.locator('main').innerText().catch(() => '')
          const bad = /not installed yet|Something went wrong|could not be loaded|permission/i.test(text) || !text.includes(heading) || !(await menu.isVisible().catch(() => false))
          opened.push(`${path}:${bad ? 'BAD' : 'ok'}`)
          if (bad) opened.push(text.slice(0, 160).replace(/\s+/g, ' '))
        }
        step('each of the other 21 pages opens on its own address, inside the AI Messaging menu, with its content', !opened.some((x) => x.endsWith(':BAD')), opened.join(' | '))

        await go('/admin/ai/trainer?tab=versions', 3500)
        const versions = await page.locator('main').innerText().catch(() => '')
        step('AI Trainer → Versions: the published version and the older ones, each with its name, who made it and what changed',
          /Version \d+/.test(versions) && /Published/.test(versions) && /Initial training/.test(versions), versions.slice(0, 700))
        await shoot(page, '71-trainer-versions-desk')
        await go('/admin/ai/chat-reply', 3500)
        await shoot(page, '72-chat-reply-desk')
        await go('/admin/ai/meta-ads', 3500)
        const adsText = await page.locator('main').innerText().catch(() => '')
        step('Meta Ads: chats, leads and orders per ad, with the chats Meta named no ad for counted apart', /Chats from ads/.test(adsText) && /Not from an ad/.test(adsText) && /Spend \(Meta\)/.test(adsText), adsText.slice(0, 600))
        await shoot(page, '73-meta-ads-desk')
        await go('/admin/ai/leads', 3500)
        await shoot(page, '74-lead-center-desk')
        await go('/admin/ai/contacts', 3200)
        await shoot(page, '75-contacts-desk')
        await go('/admin/ai/broadcast', 3500)
        const castText = await page.locator('main').innerText().catch(() => '')
        step('Broadcast: the scheduled broadcast with its audience, and Meta\'s 24-hour rule said plainly', /Eid offer/.test(castText) && /Scheduled/.test(castText) && /24 hours/.test(castText), castText.slice(0, 600))
        await shoot(page, '76-broadcast-desk')
        await go('/admin/ai/assignment', 3500)
        await shoot(page, '77-agent-assignment-desk')
        await go('/admin/ai/team', 3500)
        await shoot(page, '78-team-overview-desk')
        await go('/admin/ai/business', 3500)
        await shoot(page, '79-business-settings-desk')
        await go('/admin/ai/business?tab=bookings', 3500)
        const bookText = await page.locator('main').innerText().catch(() => '')
        step('Business Settings → Bookings: the booking waits to be confirmed, with Confirm beside it', /Ring resizing/.test(bookText) && /Salma Akter/.test(bookText) && /To confirm/.test(bookText) && /Confirm/.test(bookText), bookText.slice(0, 600))
        await shoot(page, '80-bookings-desk')
        await go('/admin/ai/knowledge', 3500)
        await page.getByTestId('trained-images').scrollIntoViewIfNeeded().catch(() => {})
        await page.waitForTimeout(600)
        await shoot(page, '81-ai-knowledge-trained-images-desk')
        // An old address still works: it opens the new page.
        await go('/admin/inbox/assistant?tab=settings', 3000)
        step('an old AI assistant address opens the new page', /\/admin\/ai\/trainer/.test(page.url()), page.url())
      }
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
      const aiCard = page.locator('[data-slot="card"]').filter({ hasText: 'Add as many' }).first()
      if (await aiCard.count()) await aiCard.scrollIntoViewIfNeeded()
      await shoot(page, '7-super-admin-ai-models-desk')
      {
        await page.goto(`${base}/super-admin/credits?tab=ai`, { waitUntil: 'domcontentloaded', timeout: 60000 })
        await page.waitForTimeout(4500)
        const panel = page.getByTestId('platform-ai-billing')
        const panelText = await panel.innerText().catch(() => '')
        const errors = await page.getByTestId('platform-ai-errors').innerText().catch(() => '')
        const featureSwitches = await panel.getByRole('switch', { name: /^AI Messaging for / }).count().catch(() => 0)
        const creditButtons = await panel.getByRole('button', { name: 'Add or remove' }).count().catch(() => 0)
        await page.getByTestId('platform-ai-errors').scrollIntoViewIfNeeded().catch(() => {})
        await shoot(page, '86-super-admin-ai-stores-errors-desk')
        step('Super Admin → Credits → AI replies: AI Messaging on or off per store, credits added or removed by hand, and the AI answers that failed across stores (the error only)',
          featureSwitches >= 1 && creditButtons >= 1 && /AI Messaging/.test(panelText) && /AI answers that failed/.test(errors) && /no customer message is shown/i.test(errors),
          JSON.stringify({ featureSwitches, creditButtons, errors: errors.slice(0, 400) }))
        // The owner's list, 11 Dec 2026: the Owner plan (free, unlimited), the ৳7,000 plan, one store's usage history,
        // and the answers that were slow or are missing.
        const slow = await page.getByTestId('platform-ai-slow').innerText().catch(() => '')
        const missing = await page.getByTestId('platform-ai-missing').innerText().catch(() => '')
        await panel.getByRole('button', { name: 'History' }).first().click().catch(() => {})
        await page.waitForTimeout(2500)
        const usage = await page.getByTestId('platform-ai-usage').innerText().catch(() => '')
        await shoot(page, '89-super-admin-ai-usage-desk')
        await page.keyboard.press('Escape')
        step('Super Admin → AI replies: the Owner plan (free, unlimited), the ৳7,000 plan, slow answers, missing replies, and one store\'s usage with every credit added or taken away',
          /Owner plan/.test(panelText) && /7,000/.test(panelText) && /5,000/.test(panelText) && !/7,800/.test(panelText) && /Slow answers/.test(slow) && /20 seconds or more/.test(slow)
            && /Missing replies/.test(missing) && /more than 30 minutes/.test(missing) && /AI usage:/.test(usage) && /Per day/.test(usage) && /Credits added and taken away/.test(usage) && /no customer message is shown/i.test(usage),
          JSON.stringify({ slow: slow.slice(0, 200), missing: missing.slice(0, 200), usage: usage.slice(0, 400), plans: (panelText.match(/AI Messaging (Starter|Pro)[^\n]*\n[^\n]*\n[^\n]*/g) ?? []).join(' | ') }))
      }
      if (await aiCard.count()) {
        const list = await aiCard.innerText()
        step('Super Admin: the AI models card lists every provider in the order they answer, each with its own key; Groq, OpenRouter and a custom address can be added',
          /Answers first/.test(list) && /Steps in 2nd/.test(list) && /key AIza…0000/.test(list) && /key sk-a…0000/.test(list) && /Groq/.test(list) && /OpenRouter/.test(list) && /Custom \(OpenAI-style\)/.test(list), list.slice(0, 900))
        // Set up a custom OpenAI-style address (OmniRoute or LiteLLM): its address, key and model (nothing saved here).
        await aiCard.locator('li').filter({ hasText: 'Custom (OpenAI-style)' }).getByRole('button', { name: 'Set up' }).click()
        await page.waitForTimeout(400)
        await aiCard.getByLabel('Address').fill('https://router.example.com/v1')
        await aiCard.getByLabel('Model').fill('qwen-2.5-72b')
        await aiCard.scrollIntoViewIfNeeded()
        await shoot(page, '7b-super-admin-ai-custom-desk')
      }
      await ctx.close()
    }
    // ---- the owner's list of 9 Dec 2026, on the screens a store owner uses: a reply Meta refused waits in Unreplied
    // with the reason, the channel says what to do, Remove asks about the chats, and AI replies turn on again for a
    // Page that was removed and connected again.
    {
      const CW = '9805'
      seen.restricted = true
      const held = await say(CW, messenger(CW, 'm.rst9', { text: 'Silver bracelet ta ache? Dam koto?' }), { expectRun: true, wait: 30000 })
      await sleep(2500)
      seen.restricted = false
      const outlet = { platform: 'FACEBOOK', external_id: '3333333333', name: 'Sonar Outlet' }
      const first = await call('POST', '/rest/v1/rpc/inbox_channel_save', { body: { p: outlet, p_actor: null } })
      const onNow = (await rpc('ai_settings_view', {}, T)).body?.settings?.channel_ids ?? []
      await rpc('ai_settings_save', { p: { channel_ids: [...onNow, first.body?.id] } }, T)
      await fn('inbox', { action: 'remove', id: first.body?.id }, T)
      const outletId = (await call('POST', '/rest/v1/rpc/inbox_channel_save', { body: { p: outlet, p_actor: null } })).body?.id
      for (const [vw, vh, tag] of [[1440, 900, 'desk'], [390, 844, 'phone']]) {
        const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: DSF, timezoneId: 'Asia/Dhaka', ...(tag === 'phone' ? { isMobile: true, hasTouch: true } : {}) })
        await ctx.addInitScript(() => { try { localStorage.setItem('admin-whats-new-seen', '9999-12-31'); localStorage.setItem('install-guide-seen', '1'); localStorage.setItem('admin-major-update-seen', '9999-12-31|x') } catch {} })
        const page = await ctx.newPage()
        page.on('pageerror', (e) => errors.push(`${tag} ${e.message.slice(0, 200)}`))
        await page.goto(`${base}/admin/login`, { waitUntil: 'domcontentloaded', timeout: 60000 })
        await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(owner.session)])
        const go = async (path, wait = 3500) => { await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForTimeout(wait) }

        await go('/admin/inbox/channels', 3500)
        const problem = page.getByTestId('channel-problem').first()
        const problemText = await problem.innerText().catch(() => '')
        const channelsText = await page.locator('main').innerText().catch(() => '')
        if (tag === 'desk') step('Channels page: the Page Meta put on hold says "Needs attention", with what the owner can do and Meta\'s own numbers',
          /Needs attention/.test(channelsText) && /Page Quality/.test(problemText) && /code 10, subcode 2018300, trace E2ETrace77/.test(problemText), problemText || channelsText.slice(0, 400))
        await problem.scrollIntoViewIfNeeded().catch(() => {})
        await shoot(page, `60-channel-needs-attention-${tag}`)
        await page.getByRole('button', { name: 'Remove Sonar Outlet' }).click().catch(() => {})
        await page.waitForTimeout(700)
        const removeText = await page.getByRole('dialog').innerText().catch(() => '')
        const keepChosen = await page.locator('#rm-keep').getAttribute('aria-checked').catch(() => null)
        if (tag === 'desk') step('Remove asks what happens to the Page\'s chats: keep them (chosen to start with) or delete them too',
          /Remove Sonar Outlet\?/.test(removeText) && /Keep its chats/.test(removeText) && /Delete its chats too/.test(removeText) && keepChosen === 'true', JSON.stringify({ removeText: removeText.slice(0, 400), keepChosen }))
        await shoot(page, `61-remove-channel-${tag}`)
        await page.keyboard.press('Escape')
        await page.waitForTimeout(300)

        if (tag === 'desk') {
          await go('/admin/inbox/assistant?tab=settings')
          const outletSwitch = () => page.getByRole('switch', { name: 'AI assistant on Sonar Outlet' })
          await outletSwitch().scrollIntoViewIfNeeded().catch(() => {})
          const wasOn = await outletSwitch().getAttribute('aria-checked').catch(() => null)
          await outletSwitch().click().catch(() => {})
          await page.getByRole('button', { name: 'Save', exact: true }).click().catch(() => {})
          await page.waitForTimeout(2500)
          const refused = await page.getByText(/not connected to this store/).count()
          await go('/admin/inbox/assistant?tab=settings')
          const onAfterReload = await outletSwitch().getAttribute('aria-checked').catch(() => null)
          const saved = (await rpc('ai_settings_view', {}, T)).body?.settings?.channel_ids ?? []
          step('AI assistant → Settings: AI replies turned on for the Page that was removed and connected again; it saves, and it is still on after the page is opened again',
            wasOn === 'false' && onAfterReload === 'true' && refused === 0 && saved.includes(outletId), JSON.stringify({ wasOn, onAfterReload, refused, saved: saved.includes(outletId) }))
          await outletSwitch().scrollIntoViewIfNeeded().catch(() => {})
          await page.mouse.move(2, 2)
          await shoot(page, '65-ai-replies-on-again-desk')
        }

        await go('/admin/inbox?view=ai&queue=UNREPLIED', 3500)
        const listText = await page.locator('main').innerText().catch(() => '')
        if (tag === 'desk') step('Unified Inbox → Unreplied: each chat says why it waits ("Meta send failed" on the reply Meta refused)', /Meta send failed/.test(listText), listText.slice(0, 500))
        await shoot(page, `62-unreplied-reasons-${tag}`)
        await go(`/admin/inbox?view=ai&queue=UNREPLIED&c=${held.conv}`, 4500)
        const chatText = await page.locator('main').innerText().catch(() => '')
        const stillChecking = page.getByRole('switch', { name: 'Still checking: keep in Unreplied' })
        if (tag === 'desk') step('the chat Meta refused: the reason above it, the customer\'s message marked "Waiting for an answer", and a Still checking switch beside Send',
          /Meta send failed/.test(chatText) && /Waiting for an answer/.test(chatText) && /Silver bracelet ta ache/.test(chatText) && await stillChecking.count() === 1, chatText.slice(0, 700))
        await shoot(page, `63-unreplied-chat-${tag}`)
        if (tag === 'desk') {
          await stillChecking.click().catch(() => {})
          await page.waitForTimeout(300)
          const sendName = await page.getByRole('button', { name: /^Send/ }).last().innerText().catch(() => '')
          step('Still checking on: the button says the reply keeps the chat in Unreplied', /Send, keep in Unreplied/.test(sendName), sendName)
          await page.mouse.move(2, 2)
          await shoot(page, '64-still-checking-desk')
        }
        await ctx.close()
      }
      // As it was: the team answers (the Page is Connected again and the chat leaves Unreplied), the extra Page goes.
      const backOk = await fn('inbox', { action: 'send', conversation_id: held.conv, text: 'Ji apu, silver ta ache. Dam ৳650.' }, T)
      const backChannel = (await call('GET', `/rest/v1/inbox_channels?id=eq.${fb}&select=status,status_error`)).body?.[0]
      step('the team\'s answer goes once Meta lifts the hold: the Page is Connected again and the chat leaves Unreplied',
        backOk.status === 200 && backChannel?.status === 'OK' && (await call('GET', `/rest/v1/ai_conversations?conversation_id=eq.${held.conv}&select=queue`)).body?.[0]?.queue === 'RESOLVED', JSON.stringify({ send: backOk.status, channel: backChannel }))
      await call('POST', '/rest/v1/rpc/inbox_channel_remove', { body: { p_id: outletId, p_actor: null } })
    }
    step('screens open without errors', errors.length === 0, errors.join(' | '))
    const approved = await rpc('transition_order_status', { p_order_id: made[0]?.id, p_to: 'CONFIRMED' }, T)
    const aView = await rpc('ai_conversation_view', { p_conversation: conv }, T)
    step('the team approves the order request: the chat moves to Resolved, still linked to the order', approved.status === 200 && aView.body?.queue === 'RESOLVED' && aView.body?.order_request?.approved === true,
      JSON.stringify({ approved: approved.body, view: aView.body }))
    // The failed try: a minute later (the next try is due after a minute) with the AI model back, the scheduled run
    // answers the customer and the chat leaves Unreplied.
    await call('PATCH', `/rest/v1/ai_conversations?conversation_id=eq.${failConv}`, { body: { due_at: new Date(Date.now() - 1000).toISOString() } })
    const sentBeforeRetry = seen.sends.length
    const cron2 = await fetch(`${base}/functions/v1/inbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE}` }, body: JSON.stringify({ action: 'ai_cron' }) })
    let ftRuns = []
    for (let i = 0; i < 40; i++) { await sleep(500); ftRuns = await runsOf(failConv); if (ftRuns.at(-1)?.status !== 'FAILED') break }
    const ftAfter = (await rpc('ai_conversation_view', { p_conversation: failConv }, T)).body ?? {}
    const ftSent = seen.sends.slice(sentBeforeRetry).filter((x) => x.to === '9620')
    step('the AI model back: the next scheduled try answers the customer (the greeting and the answer), and the chat leaves Unreplied',
      cron2.status === 200 && ftRuns.at(-1)?.status === 'REPLIED' && ftAfter.queue === 'ACTIVE' && !ftAfter.last_error && ftSent.length >= 2 && ftSent[0].text === greetingText,
      JSON.stringify({ cron: cron2.status, runs: ftRuns.map((x) => x.status), queue: ftAfter.queue, last_error: ftAfter.last_error, sent: ftSent.map((x) => x.text) }))
    const previewOrders = (await call('GET', '/rest/v1/orders?select=id')).body?.length
    step('Try it made no order (the eight real ones: three seeded, the Messenger order, the coupon order, the shop-flow order, the owner\'s bracelet order, the order whose status was asked)', previewOrders === 8, String(previewOrders))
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
