import { SignIn } from '@clerk/clerk-react'
import { useEffect } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { BrandLoader } from '@/components/brand/logo'
import { Spinner } from '@/components/common/states'
import { AuthHeading, AuthShell, useDarkPage } from '@/features/auth/auth-shell'
import { authPageAppearance } from '@/features/auth/clerk'
import { useAuth } from '@/features/auth/auth-context'
import { ClerkLinkNotice, useClerkLinkPending } from '@/features/auth/clerk-link-notice'
import { isArriving, markArriving } from '@/features/auth/sign-out-mark'
import { MarkSignInOnLeave, useSsoReturn } from '@/features/auth/signing-in'
import { AccessCheckFailed, NoAccessYet } from '@/features/auth/no-access'
import { useAdminTheme } from '@/hooks/use-admin-theme'
import { env } from '@/lib/env'
import { safeNext } from '@/lib/safe-next'
import { SignInForm } from '@/pages/storefront/login'

const CANONICAL_ORIGIN = 'https://fullfilio.com'

/** Phones (the owner's reference): the centred heading above the form and a line for new businesses below it. */
const PHONE_TITLE = 'Welcome to Fullfilio'
const PHONE_SUBTITLE = 'Sign in with your e-mail or Google account'

function NewBusiness() {
  return (
    <p className="mt-5 text-center text-[12.5px] text-(--s-fg2) lg:hidden">
      New to Fullfilio? <Link to="/start" className="font-medium text-(--s-fg) underline-offset-4 hover:underline">Open your business</Link>
    </p>
  )
}

export default function AdminLoginPage() {
  useAdminTheme()
  const dark = useDarkPage()
  const { session, access, loading, accessLoading, accessError, clerkError, clerkSignedIn, usesClerk, signingOut, finishSigningOut } = useAuth()
  const linkPending = useClerkLinkPending()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  // Only a page of this site, before Clerk or the router sees it (safe-next.ts).
  const next = safeNext(params.get('next'), '/admin')
  // After Sign out: one "Signing out…" screen until the sign-in form can show (no account open, nothing loading).
  const formReady = !loading && !session
  useEffect(() => { if (signingOut && formReady) finishSigningOut() }, [signingOut, formReady, finishSigningOut])
  const ssoReturn = useSsoReturn(usesClerk && !signingOut)

  // Signed in but not on a team yet (or the check failed): checked again by itself, so this page goes on to the
  // dashboard once the owner gives access (auth-context), with Check again / Try again and Sign out meanwhile.
  const noBusiness = session && !access && !accessLoading && (accessError ? <AccessCheckFailed error={accessError} compact /> : <NoAccessYet compact />)
  // One "Signing in…" screen from the moment the sign-in is made (or Google sends the browser back) to the dashboard,
  // instead of a spinner in the form, a blank page and "Loading your workspace…" (12 Dec 2026, the owner).
  // Also while Clerk opens the next page in place (clerkInAppPath): it says "not loaded" for that moment.
  const signingIn = !signingOut && !noBusiness && !clerkError && (Boolean(session) || (usesClerk && (clerkSignedIn || ssoReturn || (loading && isArriving()))))
  useEffect(() => { if (signingIn) markArriving() }, [signingIn])

  if (signingOut) return <BrandLoader label="Signing out…" />
  // The dashboard opens in place: the loading screen stays while its code arrives (never a blank page in between).
  if (session && access) return <><BrandLoader label="Signing in…" /><Navigate to={next} replace /></>
  if (signingIn) {
    return (
      <>
        <BrandLoader label="Signing in…" />
        {usesClerk && <MarkSignInOnLeave />}
        {/* Back from Google: Clerk's box finishes the sign-in, out of sight. */}
        {ssoReturn && !clerkSignedIn && <div hidden><SignIn routing="hash" signUpUrl="/start" fallbackRedirectUrl={next} appearance={authPageAppearance(dark)} /></div>}
      </>
    )
  }

  // Clerk's own sign-in box: password, a code by e-mail, Google, "Forgot password?" and sign-up.
  // Not while Clerk is already signed in here: the box would send the browser straight back.
  if (usesClerk) {
    return (
      <AuthShell>
        <MarkSignInOnLeave />
        {linkPending ? <ClerkLinkNotice /> : (
          <>
            {clerkError && (
              <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm" role="alert">
                <p className="text-destructive">{clerkError.message}</p>
              </div>
            )}
            {loading || (session && accessLoading) ? <div className="flex justify-center"><Spinner className="size-5" /></div>
              : noBusiness || (
                <>
                  <AuthHeading title={PHONE_TITLE} text={PHONE_SUBTITLE} />
                  <div className="w-full">
                    <SignIn routing="hash" signUpUrl="/start" fallbackRedirectUrl={next} appearance={authPageAppearance(dark)} />
                  </div>
                  <NewBusiness />
                </>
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
      <AuthHeading title={PHONE_TITLE} text={PHONE_SUBTITLE} />
      <h1 className="text-[28px] leading-tight font-medium tracking-[-0.025em] max-lg:hidden">Sign in to Fullfilio</h1>
      <p className="mt-2 text-sm text-muted-foreground max-lg:hidden">Sign in to manage your orders, stock and couriers.</p>
      <div className="mt-8 max-lg:mt-0">
        {noBusiness || <SignInForm onDone={() => navigate(next)} forgotPath="/admin/forgot-password" />}
      </div>
      <NewBusiness />
      <div className="mt-8 rounded-2xl border bg-muted/40 p-4 text-sm max-lg:hidden">
        <p className="font-medium">New to Fullfilio?</p>
        <p className="mt-0.5 text-muted-foreground">Open your business in two minutes and start with a free trial.</p>
        <Link to="/start" className="mt-2 inline-flex items-center gap-1 font-medium text-brand hover:underline">Create your business <ArrowRight className="size-3.5" /></Link>
      </div>
    </AuthShell>
  )
}
