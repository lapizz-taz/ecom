import { createClient } from '@supabase/supabase-js'
import { acceptAuthCallback } from '@/lib/auth-url'
import { env } from '@/lib/env'
import { merchantFetch } from '@/lib/merchant'
import type { Database } from '@/types/database'

// Every request names the store (x-merchant-id): see lib/merchant.ts.
export const supabase = createClient<Database>(
  env.supabaseUrl || 'http://localhost:54321',
  env.supabaseAnonKey || 'missing-anon-key',
  // A session in the address is taken only from our own e-mailed links (auth-url.ts).
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: (url, params) => acceptAuthCallback(url, params) }, global: { fetch: merchantFetch } },
)

export type TypedClient = typeof supabase
