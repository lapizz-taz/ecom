import { RefreshCw } from 'lucide-react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'
import { AppError } from '@/lib/errors'
import { cn } from '@/lib/utils'

/**
 * The sign-in had no Fullfilio account and Super Admin has sign-up closed (12 Dec 2026: "Continue with Google" with a
 * new Google address used to get a login anyway). The server refused it and removed the Clerk account it made.
 */
export const signupClosed = (e: unknown) => e instanceof AppError && e.code === 'SIGNUP_CLOSED'

/**
 * Stands in for Clerk's sign-in and sign-up boxes while Clerk already has a
 * signed-in person here but their Fullfilio account is not open in this
 * browser. Clerk's boxes send a signed-in person straight on to the next page,
 * which sends them back to sign in: shown then, a failed link would reload
 * the page again and again. Instead: a spinner while the account opens, or
 * the reason it did not, with "Try again" and "Sign out".
 */
export function ClerkLinkNotice({ className }: { className?: string }) {
  const { clerkError, retryClerk, signOut } = useAuth()
  if (!clerkError) {
    return (
      <div className={cn('flex flex-col items-center gap-3 py-8 text-sm text-muted-foreground', className)}>
        <Spinner className="size-5" />
        Opening your account…
      </div>
    )
  }
  if (signupClosed(clerkError)) {
    // Nothing to try again: they leave Clerk's sign-in first, so the sign-up page shows its WhatsApp request.
    return (
      <div className={cn('rounded-xl border p-4 text-sm', className)} role="alert">
        <p className="font-medium">No Fullfilio account for this e-mail</p>
        <p className="mt-1 text-muted-foreground">New businesses join by sending a sign-up request on WhatsApp. If you work for a business on Fullfilio, ask its owner to add you, then sign in with that e-mail.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void signOut().finally(() => location.assign('/start'))}>Request an account on WhatsApp</Button>
          <Button size="sm" variant="outline" onClick={() => void signOut()}>Use another account</Button>
        </div>
      </div>
    )
  }
  return (
    <div className={cn('rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm', className)} role="alert">
      <p className="font-medium text-destructive">Your account could not be opened</p>
      <p className="mt-1 text-muted-foreground">{clerkError.message}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={retryClerk}><RefreshCw /> Try again</Button>
        <Button size="sm" variant="outline" onClick={() => void signOut()}>Sign out and use another account</Button>
      </div>
    </div>
  )
}

/** Clerk is signed in here but the Fullfilio account is not open: show ClerkLinkNotice, not Clerk's boxes. */
export function useClerkLinkPending(): boolean {
  const { usesClerk, clerkSignedIn, session } = useAuth()
  return usesClerk && clerkSignedIn && !session
}
