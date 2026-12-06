import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/auth-context'
import { toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'

/** "Check again": shows it is checking, and never leaves the button spinning when the check fails. */
function useCheck() {
  const { recheckAccess } = useAuth()
  const [checking, setChecking] = useState(false)
  const check = () => {
    setChecking(true)
    void recheckAccess().catch(() => undefined).finally(() => setChecking(false))
  }
  return { checking, check }
}

/**
 * Signed in, but not on a business's team: not added yet, or switched off (6 Dec 2026). The access is checked again
 * every few seconds (auth-context, accessRecheckMs) and on "Check again", so someone the owner has just added goes
 * straight on to their dashboard without reloading. Opening a business of their own is offered last and quietly: an
 * employee who did that could no longer be added to their owner's business.
 */
export function NoAccessYet({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { session, signOut } = useAuth()
  const { checking, check } = useCheck()
  return (
    <div className={cn(compact ? 'rounded-2xl border bg-muted/40 p-4 text-sm' : 'w-full max-w-md text-center', className)} role="status" aria-live="polite">
      <h1 className={cn('font-medium', compact ? 'text-sm' : 'text-lg')}>No access to a business yet</h1>
      <p className={cn('mt-1.5 text-muted-foreground', compact ? '' : 'text-sm')}>
        {session?.user.email ?? 'This account'} is signed in, but is not on a business&rsquo;s team yet, or its access was turned off.
        If your owner has just given you access, this page opens by itself.
      </p>
      <div className={cn('mt-4 flex flex-wrap gap-2', !compact && 'justify-center')}>
        <Button size={compact ? 'sm' : 'default'} onClick={check} disabled={checking}>{checking ? <Spinner /> : <RefreshCw />} Check again</Button>
        <Button size={compact ? 'sm' : 'default'} variant="outline" onClick={() => void signOut()}>Sign out</Button>
      </div>
      <p className={cn('mt-4 text-xs text-muted-foreground', !compact && 'text-center')}>
        Starting your own shop? <Link to="/start/finish" className="underline underline-offset-2 hover:text-foreground">Open your own business</Link>
      </p>
    </div>
  )
}

/** The access check itself failed (network, server): say so, with Try again; it is also tried again by itself. */
export function AccessCheckFailed({ error, className, compact = false }: { error: Error; className?: string; compact?: boolean }) {
  const { signOut } = useAuth()
  const { checking, check } = useCheck()
  return (
    <div className={cn(compact ? 'rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm' : 'w-full max-w-md text-center', className)} role="alert">
      <h1 className={cn('font-medium', compact ? 'text-sm' : 'text-lg')}>We couldn&rsquo;t check your access</h1>
      <p className={cn('mt-1.5 text-muted-foreground', compact ? '' : 'text-sm')}>{toUserMessage(error)}</p>
      <div className={cn('mt-4 flex flex-wrap gap-2', !compact && 'justify-center')}>
        <Button size={compact ? 'sm' : 'default'} onClick={check} disabled={checking}>{checking ? <Spinner /> : <RefreshCw />} Try again</Button>
        <Button size={compact ? 'sm' : 'default'} variant="outline" onClick={() => void signOut()}>Sign out</Button>
      </div>
    </div>
  )
}
