import { SignIn } from '@clerk/clerk-react'
import { useEffect } from 'react'
import { dark } from '@clerk/themes'
import { Lock, ShieldCheck } from 'lucide-react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { LogoMark, Wordmark } from '@/components/brand/logo'
import { Spinner } from '@/components/common/states'
import { useAuth } from '@/features/auth/auth-context'
import { ClerkLinkNotice, useClerkLinkPending } from '@/features/auth/clerk-link-notice'
import { isArriving, markArriving } from '@/features/auth/sign-out-mark'
import { MarkSignInOnLeave, ThemedLoader, useSsoReturn } from '@/features/auth/signing-in'
import { superAdminUnlocked } from '@/lib/super-admin-gate'
import MarketingNotFound from '@/pages/marketing/not-found'
import { SignInForm } from '@/pages/storefront/login'

/** Only internal paths, so a crafted link cannot send the sign-in elsewhere. */
const safeNext = (next: string | null) => (next && next.startsWith('/super-admin') && !next.startsWith('//') ? next : '/super-admin')

/**
 * The Super Admin's own sign-in: a dark console screen, no sign-up. Like the
 * panel itself it only opens on a device that came in through the secret
 * address; who may use the panel is still decided by the database.
 */
export default function SuperAdminLoginPage() {
  const { session, loading, clerkError, clerkSignedIn, usesClerk, signingOut, finishSigningOut } = useAuth()
  const linkPending = useClerkLinkPending()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const formReady = !loading && !session
  useEffect(() => { if (signingOut && formReady) finishSigningOut() }, [signingOut, formReady, finishSigningOut])
  const ssoReturn = useSsoReturn(usesClerk && !signingOut)
  // Also while Clerk opens the panel in place (clerkInAppPath): it says "not loaded" for that moment.
  const signingIn = !signingOut && !clerkError && usesClerk && (clerkSignedIn || ssoReturn || (loading && isArriving()))
  useEffect(() => { if (signingIn) markArriving() }, [signingIn])
  if (!superAdminUnlocked()) return <MarketingNotFound />
  // The loading screens in the panel's own light or dark colours (this page itself is always dark): one screen from the
  // panel to this page when signing out, and from Google to the panel when signing in.
  if (signingOut) return <ThemedLoader label="Signing out…" />
  if (session) return <><ThemedLoader label="Signing in…" /><Navigate to={next} replace /></>
  if (signingIn) {
    return (
      <>
        <ThemedLoader label="Signing in…" />
        <MarkSignInOnLeave />
        {ssoReturn && !clerkSignedIn && <div hidden><SignIn routing="hash" fallbackRedirectUrl={next} forceRedirectUrl={next} /></div>}
      </>
    )
  }

  return (
    // Always dark, whatever the admin theme is: the "dark" class gives this page the dark colours.
    <div className="dark relative flex min-h-dvh flex-col overflow-hidden bg-[#060608] px-4 text-zinc-100">

      <header className="relative mx-auto flex w-full max-w-5xl items-center justify-between py-5">
        <span className="flex items-center gap-2.5">
          <LogoMark className="size-7" />
          <Wordmark className="h-[18px] text-white" />
          <span className="ml-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.18em] text-zinc-400 uppercase">Ops</span>
        </span>
        <span className="hidden items-center gap-1.5 font-mono text-[11px] tracking-wide text-zinc-500 sm:flex">
          <span className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400/70" /> Platform console
        </span>
      </header>

      <main className="relative mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center py-10">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-4 flex size-11 items-center justify-center rounded-2xl border border-amber-400/25 bg-amber-400/10 text-amber-300">
            <Lock className="size-5" />
          </span>
          <h1 className="text-2xl font-medium tracking-[-0.02em] text-white">Super Admin</h1>
          <p className="mt-1.5 text-sm text-zinc-400">Restricted area. Sign in with your platform staff account.</p>
        </div>

        {clerkError && !linkPending && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm" role="alert">
            <p className="text-red-300">{clerkError.message}</p>
          </div>
        )}

        {linkPending ? (
          // Clerk is signed in here but the account did not open: Clerk's box would send the browser straight back.
          <ClerkLinkNotice className="border-white/10 bg-[#0d0d10]" />
        ) : loading ? (
          <div className="flex justify-center py-10"><Spinner className="size-5" /></div>
        ) : usesClerk ? (
          <div className="flex justify-center">
            <SignIn routing="hash" fallbackRedirectUrl={next} forceRedirectUrl={next}
              appearance={{
                baseTheme: dark,
                layout: { logoPlacement: 'none', socialButtonsPlacement: 'top', socialButtonsVariant: 'blockButton' },
                variables: {
                  colorPrimary: '#f4f4f5', colorTextOnPrimaryBackground: '#09090b', colorBackground: '#0d0d10',
                  colorInputBackground: '#141418', colorInputText: '#f4f4f5', borderRadius: '0.7rem', fontFamily: 'inherit',
                },
                elements: {
                  rootBox: 'w-full',
                  cardBox: 'w-full shadow-none border border-white/10',
                  card: 'bg-[#0d0d10]',
                  header: 'hidden',
                  footerAction: 'hidden',
                },
              }} />
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-[#0d0d10] p-6 text-zinc-100 [&_label]:text-zinc-300">
            <SignInForm onDone={() => navigate(next)} forgotPath="/admin/forgot-password" />
          </div>
        )}

        <p className="mt-6 flex items-start justify-center gap-1.5 text-center text-xs text-zinc-500">
          <ShieldCheck className="mt-px size-3.5 shrink-0" /> Every sign-in and action here is recorded in the platform audit log.
        </p>
      </main>

      <footer className="relative py-5 text-center font-mono text-[11px] text-zinc-600">Fullfilio Ops · authorised staff only</footer>
    </div>
  )
}
