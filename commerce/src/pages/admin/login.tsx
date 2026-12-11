import { SignIn } from '@clerk/clerk-react'
import { ArrowRight } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { BrandLoader } from '@/components/brand/logo'
import { Spinner } from '@/components/common/states'
import { AuthShell, useDarkPage } from '@/features/auth/auth-shell'
import { authPageAppearance } from '@/features/auth/clerk'
import { useAuth } from '@/features/auth/auth-context'
import { ClerkLinkNotice, useClerkLinkPending } from '@/features/auth/clerk-link-notice'
import { AccessCheckFailed, NoAccessYet } from '@/features/auth/no-access'
import { useAdminTheme } from '@/hooks/use-admin-theme'
import { env } from '@/lib/env'
import { SignInForm } from '@/pages/storefront/login'

const CANONICAL_ORIGIN = 'https://fullfilio.com'

export default function AdminLoginPage() {
  useAdminTheme()
  const dark = useDarkPage()
  const { session, access, loading, accessLoading, accessError, clerkError, usesClerk, signingOut } = useAuth()
  const linkPending = useClerkLinkPending()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next') ?? '/admin'
  if (signingOut) return <BrandLoader label="Signing out…" />
  if (session && access) return <Navigate to={next} replace />

  // Signed in but not on a team yet (or the check failed): checked again by itself, so this page goes on to the
  // dashboard once the owner gives access (auth-context), with Check again / Try again and Sign out meanwhile.
  const noBusiness = session && !access && !accessLoading && (accessError ? <AccessCheckFailed error={accessError} compact /> : <NoAccessYet compact />)

  // Clerk's own sign-in box: password, a code by e-mail, Google, "Forgot password?" and sign-up.
  // Not while Clerk is already signed in here: the box would send the browser straight back.
  if (usesClerk) {
    return (
      <AuthShell>
        {linkPending ? <ClerkLinkNotice /> : (
          <>
            {clerkError && (
              <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm" role="alert">
                <p className="text-destructive">{clerkError.message}</p>
              </div>
            )}
            {loading || (session && accessLoading) ? <div className="flex justify-center"><Spinner className="size-5" /></div>
              : noBusiness || (
                <div className="w-full">
                  <SignIn routing="hash" signUpUrl="/start" fallbackRedirectUrl={next} appearance={authPageAppearance(dark)} />
                </div>
              )}
          </>
        )}
      </AuthShell>
    )
  }

  // The built-in form is for local development only: a live address without Clerk
  // (an old preview copy) sends people to the real sign-in instead.
  if (!env.isDev) {
    window.location.replace(`${CANONICAL_ORIGIN}/admin/login${window.location.search}`)
    return null
  }

  return (
    <AuthShell>
      {/* On phones the dark header above already says it (as with Clerk's box, which hides its own title). */}
      <h1 className="text-[28px] leading-tight font-medium tracking-[-0.025em] max-lg:sr-only">Sign in to Fullfilio</h1>
      <p className="mt-2 text-sm text-muted-foreground max-lg:hidden">Sign in to manage your orders, stock and couriers.</p>
      <div className="mt-8 max-lg:mt-0">
        {noBusiness || <SignInForm onDone={() => navigate(next)} forgotPath="/admin/forgot-password" />}
      </div>
      <div className="mt-8 rounded-2xl border bg-muted/40 p-4 text-sm">
        <p className="font-medium">New to Fullfilio?</p>
        <p className="mt-0.5 text-muted-foreground">Open your business in two minutes and start with a free trial.</p>
        <Link to="/start" className="mt-2 inline-flex items-center gap-1 font-medium text-brand hover:underline">Create your business <ArrowRight className="size-3.5" /></Link>
      </div>
    </AuthShell>
  )
}
