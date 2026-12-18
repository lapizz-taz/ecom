import { afterEach, describe, expect, it, vi } from 'vitest'

// Security audit run 7, finding 52: after the switch to the Cloudflare database, the file permission check is asked
// of that database, never of the old Supabase copy (which no longer knows who was removed or demoted).
const MERCHANT = '00000000-0000-4000-8000-000000000001'
const asked: Request[] = []
vi.mock('./db/gateway.ts', () => ({
  INTERNAL_ORIGIN: 'https://database.internal',
  usesCloudflareDb: (env: { DATABASE_BACKEND?: string }) => env.DATABASE_BACKEND === 'cloudflare',
  database: vi.fn(async (req: Request) => { asked.push(req); return Response.json(MERCHANT) }),
}))
const { filesApi } = await import('./files.ts')

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const r2 = () => {
  const items = new Map<string, unknown>()
  return { items, async put(key: string, value: unknown) { items.set(key, value) } } as unknown as R2Bucket & { items: Map<string, unknown> }
}
const upload = () => new Request('https://app.example.com/functions/v1/files/upload?bucket=product-images&folder=prod-1&name=a.png', {
  method: 'POST', body: PNG, headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'image/png', 'x-merchant-id': MERCHANT },
})

afterEach(() => { asked.length = 0; vi.unstubAllGlobals() })

describe('file permission checks follow the database in use', () => {
  it('asks the Cloudflare database once it is switched on, and never Supabase', async () => {
    const supabase = vi.fn(async () => Response.json(MERCHANT))
    vi.stubGlobal('fetch', supabase)
    const res = await filesApi({ FILES: r2(), DATABASE_BACKEND: 'cloudflare', SUPABASE_URL: 'https://db.example.supabase.co', SUPABASE_ANON_KEY: 'anon', FILES_SIGNING_KEY: 'k'.repeat(32) })(upload())
    expect(res.status).toBe(201)
    expect(supabase).not.toHaveBeenCalled()
    expect(asked).toHaveLength(1)
    expect(asked[0].url).toBe('https://database.internal/rest/v1/rpc/file_access')
    expect(asked[0].headers.get('authorization')).toBe('Bearer user-jwt')
    expect(asked[0].headers.get('x-merchant-id')).toBe(MERCHANT)
  })

  it('keeps asking Supabase while Supabase is the database', async () => {
    const supabase = vi.fn(async () => Response.json(MERCHANT))
    vi.stubGlobal('fetch', supabase)
    const res = await filesApi({ FILES: r2(), SUPABASE_URL: 'https://db.example.supabase.co', SUPABASE_ANON_KEY: 'anon', FILES_SIGNING_KEY: 'k'.repeat(32) })(upload())
    expect(res.status).toBe(201)
    expect(supabase).toHaveBeenCalledOnce()
    expect(asked).toHaveLength(0)
  })
})
