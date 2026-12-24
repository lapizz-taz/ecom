// Local stand-in for the Supabase API, for the gateway end-to-end test only (never production).
//
//   /rest/v1/*               → PostgREST (POSTGREST_URL), the same database the gateway's Asterisk reads
//   /auth/v1/user            → checks a test JWT signed with JWT_SECRET (what auth.getUser asks)
//   /functions/v1/voicedrive → the real voicedrive function (gateway API and softphone credentials)
//   /storage/v1/*            → a small stand-in for Supabase Storage (files in STORAGE_DIR): signed download
//                              and upload links, upload, download and delete; enough for the tune and recordings
//
// Build and run (see test/README-local.md):
//   npx esbuild pbx-gateway/test/local-api.ts --bundle --platform=node --format=esm --outfile=<dir>/local-api.mjs
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ANON_KEY=… JWT_SECRET=… node <dir>/local-api.mjs
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, join, normalize } from 'node:path'
import voicedrive from '../../supabase/functions/voicedrive/handler.ts'

const PORT = Number(process.env.LOCAL_API_PORT ?? 54321)
const POSTGREST = (process.env.POSTGREST_URL ?? 'http://127.0.0.1:3001').replace(/\/+$/, '')
const SECRET = process.env.JWT_SECRET ?? ''
if (!SECRET) throw new Error('JWT_SECRET is required')

const STORAGE = process.env.STORAGE_DIR ?? ''
const signed = new Map<string, { path: string; upload: boolean }>()   // token → object

/** The file for a bucket/path key, never outside STORAGE_DIR. */
function objectFile(key: string): string {
  const file = normalize(join(STORAGE, decodeURIComponent(key)))
  if (!STORAGE || !file.startsWith(normalize(STORAGE) + '/')) throw new Error('bad object path')
  return file
}

function storage(method: string, path: string, url: URL, raw: Buffer | undefined): Response {
  const token = url.searchParams.get('token')
  let m: RegExpExecArray | null
  if (method === 'POST' && (m = /^\/object\/upload\/sign\/(.+)$/.exec(path))) {
    const t = randomUUID(); signed.set(t, { path: m[1], upload: true })
    return Response.json({ url: `/object/upload/sign/${m[1]}?token=${t}` })
  }
  if (method === 'PUT' && (m = /^\/object\/upload\/sign\/(.+)$/.exec(path))) {
    const s = token ? signed.get(token) : undefined
    if (!s?.upload || s.path !== m[1]) return Response.json({ error: 'bad token' }, { status: 400 })
    const file = objectFile(m[1]); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, raw ?? Buffer.alloc(0))
    return Response.json({ Key: m[1] })
  }
  if (method === 'POST' && (m = /^\/object\/sign\/(.+)$/.exec(path))) {
    const t = randomUUID(); signed.set(t, { path: m[1], upload: false })
    return Response.json({ signedURL: `/object/sign/${m[1]}?token=${t}` })
  }
  if (method === 'GET' && (m = /^\/object\/sign\/(.+)$/.exec(path))) {
    const s = token ? signed.get(token) : undefined
    if (!s || s.upload || s.path !== m[1]) return Response.json({ error: 'bad token' }, { status: 400 })
    try { return new Response(readFileSync(objectFile(m[1]))) } catch { return Response.json({ error: 'not found' }, { status: 404 }) }
  }
  if (method === 'DELETE' && (m = /^\/object\/([^/]+)$/.exec(path))) {
    const prefixes = (JSON.parse(raw?.toString('utf8') || '{}').prefixes ?? []) as string[]
    for (const p of prefixes) rmSync(objectFile(`${m[1]}/${p}`), { force: true })
    return Response.json(prefixes.map((name) => ({ name })))
  }
  return Response.json({ error: 'not found' }, { status: 404 })
}

const b64url = (b: Buffer) => b.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

/** The claims of a test JWT (HS256, JWT_SECRET), or null. */
function verify(token: string): Record<string, unknown> | null {
  const [h, p, s] = token.split('.')
  if (!h || !p || !s) return null
  const expected = Buffer.from(b64url(createHmac('sha256', SECRET).update(`${h}.${p}`).digest()))
  const given = Buffer.from(s)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>
  if (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now()) return null
  return claims
}

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
}

async function send(res: ServerResponse, r: Response) {
  const headers: Record<string, string> = {}
  r.headers.forEach((v, k) => { if (k !== 'content-encoding' && k !== 'transfer-encoding' && k !== 'content-length') headers[k] = v })
  res.writeHead(r.status, headers)
  res.end(Buffer.from(await r.arrayBuffer()))
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
    const raw = req.method === 'GET' || req.method === 'HEAD' ? undefined : await body(req)
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)

    if (url.pathname.startsWith('/rest/v1/')) {
      headers.delete('host')
      return send(res, await fetch(`${POSTGREST}${url.pathname.slice('/rest/v1'.length)}${url.search}`, { method: req.method, headers, body: raw }))
    }
    if (url.pathname === '/auth/v1/user') {
      const claims = verify((headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''))
      if (!claims?.sub) return send(res, Response.json({ code: 401, msg: 'invalid JWT' }, { status: 401 }))
      return send(res, Response.json({ id: claims.sub, aud: 'authenticated', role: 'authenticated', email: claims.email ?? null, app_metadata: {}, user_metadata: {} }))
    }
    if (url.pathname.startsWith('/storage/v1/')) {
      return send(res, storage(req.method ?? 'GET', url.pathname.slice('/storage/v1'.length), url, raw))
    }
    if (url.pathname === '/functions/v1/voicedrive') {
      return send(res, await voicedrive(new Request(url, { method: req.method, headers, body: raw })))
    }
    send(res, Response.json({ error: 'not found' }, { status: 404 }))
  } catch (error) {
    send(res, Response.json({ error: (error as Error).message }, { status: 500 }))
  }
}).listen(PORT, '127.0.0.1', () => console.log(`local API on http://127.0.0.1:${PORT}`))
