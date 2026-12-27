import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/auth-context'
import { myProducts } from '@/services/billing'

/**
 * Order Management and AI Messaging are two products (SQL 69). A business on an AI Messaging plan sees only the AI
 * Messaging workspace, with the pages it needs to set itself up. Unknown (loading, an error, SQL 69 not run) counts as
 * Order Management, so nothing is hidden by mistake.
 */
export function useMyProducts(enabled = true) {
  const { access } = useAuth()
  const q = useQuery({ queryKey: ['my-products'], queryFn: myProducts, enabled: enabled && Boolean(access), staleTime: 60_000, retry: 1 })
  return { loading: q.isLoading, data: q.data ?? null, aiOnly: q.data?.product === 'AI' }
}

/** The pages outside the AI workspace that an AI Messaging business uses: setting up, its team, its plan, help. */
const AI_ONLY_PAGES = [
  /^\/admin\/ai(\/|$)/,
  /^\/admin\/inbox(\/|$)/,
  /^\/admin\/channels\/?$/,
  /^\/admin\/products(\/|$)/,
  /^\/admin\/users\/?$/,
  /^\/admin\/settings\/billing\/?$/,
  /^\/admin\/account\/?$/,
  /^\/admin\/help\/?$/,
  /^\/admin\/announcements\/?$/,
  /^\/admin\/support\//,
  // An order the AI took, opened from AI Messaging → Orders or Lead Center (its own page, printouts).
  /^\/admin\/orders\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\/(invoice|packing-slip))?\/?$/i,
]

/** May an AI Messaging business open this page? Everything else sends it to its AI Messaging dashboard. */
export const aiOnlyPage = (pathname: string) => AI_ONLY_PAGES.some((re) => re.test(pathname))
