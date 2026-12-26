import type { Session, User } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { type ClerkLink, clerkEnabled, ClerkSessionSync } from '@/features/auth/clerk'
import { accessRecheckMs, sessionIdOf } from '@/lib/access-refresh'
import { registerDevice } from '@/lib/device'
import { setStaffMerchant } from '@/lib/merchant'
import { setMonitoringUser } from '@/lib/monitoring'
import { getMyAccess } from '@/services/users'
import { disablePush } from '@/services/push'
import { supabase } from '@/lib/supabase'
import { clearLeaving, isLeaving, isSignInPath, leavingLeft, markLeaving, signOutMark } from './sign-out-mark'
import { forgetDeviceData } from '@/lib/device-data'
import type { MyAccess } from '@/types/domain'

interface AuthState {
  session: Session | null
  user: User | null
  /** Staff access (role + permissions) or null for customers/visitors. */
  access: MyAccess | null
  loading: boolean
  accessLoading: boolean
  isStaff: boolean
  can: (permission: string) => boolean
  /** Signs out; with Clerk, the sign-in page `to` (default the businesses' one) loads afterwards. */
  signOut: (to?: string) => Promise<void>
  /** Sign out was pressed: pages show "Signing out…", never the dashboard, until the sign-in form is ready. */
  signingOut: boolean
  /** The sign-in page is ready to show its form: the one "Signing out…" screen ends. */
  finishSigningOut: () => void
  /** Clerk is the sign-in on this page (otherwise the built-in sign-in is used). */
  usesClerk: boolean
  /** After a Clerk sign-in: resolves once the account is open in this browser. */
  syncClerk: () => Promise<void>
  /** A Clerk sign-in that could not be opened here (shown on the sign-in page). */
  clerkError: Error | null
  /** Clerk has a signed-in person here, even if the account is not open (yet). */
  clerkSignedIn: boolean
  /** Tries to open the account again after clerkError. */
  retryClerk: () => void
  /** The first access check failed (network, server) and nothing is known yet: pages say so, with Try again. */
  accessError: Error | null
  /** Checks this person's access again now (after the owner added them, or after accessError). */
  recheckAccess: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

/** The sign-in already linked to this browser (device approval), so the re-checks below do not link it again. */
let linkedSession: string | null = null

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const queryClient = useQueryClient()
  const [usesClerk] = useState(clerkEnabled)
  const [clerk, setClerk] = useState<ClerkLink | null>(null)
  // Kept across Clerk's reload to the sign-in page (sessionStorage), so only one "Signing out…" screen shows. Read only on
  // the sign-in page: a sign-in made within the mark's 20 s must never land on "Signing out…" (12 Dec 2026, the owner).
  const [signingOut, setSigningOut] = useState(() => typeof window !== 'undefined' && isLeaving() && isSignInPath(window.location.pathname))
  const reloadDueAt = useRef(0)
  // Sign out was pressed in this page (its account is still open while it closes).
  const leavingHere = useRef(false)
  const endSigningOut = useCallback(() => { clearLeaving(); setSigningOut(false) }, [])

  useEffect(() => {
    // Just signed out (sign-out-mark.ts): an account found open now was opened again by another tab during the
    // sign-out, so it is closed here before any page shows (the dashboard used to flash for 1-2 s).
    const closeFirst = usesClerk && signOutMark() ? supabase.auth.signOut({ scope: 'local' }).catch(() => undefined) : Promise.resolve()
    void closeFirst.then(() => supabase.auth.getSession()).then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next)
      if (event === 'SIGNED_OUT') queryClient.clear()
    })
    return () => data.subscription.unsubscribe()
  }, [queryClient, usesClerk])

  // An account open that this page is not signing out of is a sign-in: any "Signing out…" is over.
  useEffect(() => { if (session && !leavingHere.current) endSigningOut() }, [session, endSigningOut])
  // Never stuck: the screen ends when the mark lapses, whatever else happens.
  useEffect(() => {
    if (!signingOut || leavingHere.current) return
    const t = window.setTimeout(endSigningOut, leavingLeft() + 50)
    return () => window.clearTimeout(t)
  }, [signingOut, endSigningOut])

  const userId = session?.user.id
  const accessToken = session?.access_token
  const accessQuery = useQuery({
    queryKey: ['my-access', userId],
    enabled: Boolean(userId),
    // Access changes while pages are open (the owner adds someone, changes a role, switches them off): see accessRecheckMs.
    // A failed re-check keeps the access already known; only a first check that fails shows an error.
    staleTime: 10_000,
    // Coming back to the page always checks again (someone told "you have access now" switches back to it).
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: true,
    refetchInterval: (query) => accessRecheckMs(Boolean(query.state.data)),
    refetchIntervalInBackground: false,
    queryFn: async () => {
      // Link this sign-in to this browser first (once per sign-in), so device approval (when on) can recognise it.
      const sid = sessionIdOf(accessToken) ?? `user:${userId}`
      if (sid !== linkedSession && (await registerDevice())) linkedSession = sid
      return getMyAccess()
    },
  })

  const staffAccess = userId ? (accessQuery.data ?? null) : null
  // Uploads go into the staff member's merchant folder.
  setStaffMerchant(staffAccess?.merchant_id ?? null)
  useEffect(() => {
    setMonitoringUser(userId && staffAccess ? { id: userId, role: staffAccess.role } : null)
  }, [userId, staffAccess])

  const value = useMemo<AuthState>(() => {
    const access = userId ? (accessQuery.data ?? null) : null
    return {
      session,
      user: session?.user ?? null,
      access,
      // With Clerk, wait until its sign-in and the account here agree.
      loading: loading || (usesClerk && !clerk?.ready),
      accessLoading: Boolean(userId) && accessQuery.isLoading,
      isStaff: Boolean(access),
      // Mirrors the database: a read-only account keeps *.view and *.export, a blocked one nothing.
      can: (permission) => Boolean(access && !access.device_blocked && access.access_mode !== 'BLOCKED'
        && (access.access_mode !== 'READ_ONLY' || /\.(view|export)$/.test(permission))
        && (access.role === 'OWNER' || access.permissions.includes(permission))),
      signOut: async (to?: string) => {
        leavingHere.current = true
        markLeaving()
        // Customers' phones in recent searches and the AI test chats stay with the person, not the device (#62, #149).
        forgetDeviceData()
        setSigningOut(true)
        try {
          // New-order notifications belong to the person signed in on this device (not waited on for more than 1.5 s).
          await Promise.race([disablePush().catch(() => undefined), new Promise((r) => setTimeout(r, 1500))])
          if (clerk) {
            await clerk.signOut(to)
            // Clerk reloads the page on the sign-in page now: this page keeps "Signing out…" until then (4 s at most).
            reloadDueAt.current = Date.now() + 4000
          } else await supabase.auth.signOut()
        } catch (e) {
          // The sign-out failed: the page goes on as it was.
          leavingHere.current = false
          endSigningOut()
          throw e
        }
        // Signed out: "Signing out…" stays until the sign-in page is ready (finishSigningOut), through Clerk's reload too.
      },
      signingOut,
      // The sign-in form can show: the screen and the mark end (in the page that signed out, once Clerk's reload had its
      // time to come, so the reload still shows the same screen).
      finishSigningOut: () => {
        const wait = reloadDueAt.current - Date.now()
        const end = () => { leavingHere.current = false; endSigningOut() }
        if (wait > 0) window.setTimeout(end, wait)
        else end()
      },
      usesClerk,
      syncClerk: () => clerk?.sync() ?? Promise.resolve(),
      clerkError: clerk?.error ?? null,
      clerkSignedIn: clerk?.signedIn ?? false,
      retryClerk: () => clerk?.retry(),
      accessError: userId && accessQuery.isLoadingError ? (accessQuery.error as Error) : null,
      recheckAccess: () => accessQuery.refetch().then(() => undefined),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, loading, userId, accessQuery.data, accessQuery.isLoading, accessQuery.isLoadingError, accessQuery.error, usesClerk, clerk, signingOut, endSigningOut])

  return (
    <AuthContext.Provider value={value}>
      {usesClerk && <ClerkSessionSync session={session} onChange={setClerk} />}
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
