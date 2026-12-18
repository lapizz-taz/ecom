import { SignIn } from '@clerk/clerk-react'
import { useEffect } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { Spinner } from '@/components/common/states'
import { AuthHeading, AuthLoader, AuthShell, useDarkPage } from '@/features/auth/auth-shell'
import { authPageAppearance } from '@/features/auth/clerk'
import { useAuth } from '@/features/auth/auth-context'
import { ClerkLinkNotice, useClerkLinkPending } from '@/features/auth/clerk-link-notice'
import { markArriving } from '@/features/auth/sign-out-mark'
import { MarkSignInOnLeave, useSsoReturn } from '@/features/auth/signing-in'
import { AccessCheckFailed, NoAccessYet } from '@/features/auth/no-access'
import { useAdminTheme } from '@/hooks/use-admin-theme'
import { env } from '@/lib/env'
import { SignInForm } from '@/pages/storefront/login'

const CANONICAL_ORIGIN = 'https://fullfilio.com'

/** The centred heading above the form and a line for new businesses below it (the card on the sky). */
const PHONE_TITLE = 'Welcome to Fullfilio'
const PHONE_SUBTITLE = 'Sign in with your e-mail or Google account'

function NewBusiness() {
  return (
    <p className="mt-5 text-center text-[12.5px] text-(--s-fg2)">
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
  const next = params.get('next') ?? '/admin'
  // After Sign out: one "Signing out…" screen until the sign-in form can show (no account open, nothing loading).
  const formReady = !loading && !session
  useEffect(() => { if (signingOut && formReady) finishSigningOut() }, [signingOut, formReady, finishSigningOut])
  const ssoReturn = useSsoReturn(usesClerk && !signingOut)

  // Signed in but not on a team yet (or the check failed): checked again by itself, so this page goes on to the
  // dashboard once the owner gives access (auth-context), with Check again / Try again and Sign out meanwhile.
  const noBusiness = session && !access && !accessLoading && (accessError ? <AccessCheckFailed error={accessError} compact /> : <NoAccessYet compact />)
  // One "Signing in…" screen from the moment the sign-in is made (or Google sends the browser back) to the dashboard,
  // instead of a spinner in the form, a blank page and "Loading your workspace…" (12 Dec 2026, the owner).
  const signingIn = !signingOut && !noBusiness && !clerkError && (Boolean(session) || (usesClerk && (clerkSignedIn || ssoReturn)))
  useEffect(() => { if (signingIn) markArriving() }, [signingIn])

  if (signingOut) return <AuthLoader label="Signing out…" />
  if (session && access) return <Navigate to={next} replace />
  if (signingIn) {
    return (
      <>
        <AuthLoader label="Signing in…" />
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
      <div>
        {noBusiness || <SignInForm onDone={() => navigate(next)} forgotPath="/admin/forgot-password" />}
      </div>
      <NewBusiness />
    </AuthShell>
  )
}
