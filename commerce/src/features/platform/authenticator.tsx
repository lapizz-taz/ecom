import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, LogOut, ShieldCheck } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { BrandLoader, Logo } from '@/components/brand/logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/auth-context'
import { clearArriving } from '@/features/auth/sign-out-mark'
import { supabase } from '@/lib/supabase'
import type { PlatformMe } from '@/services/platform'

/**
 * The Super Admin's second step (SQL 68): after signing in, platform staff enter the 6-digit code from an
 * authenticator app. The first time, they set the app up here (a QR code, or the key typed in). The code is
 * Supabase Auth's own TOTP factor; once it is entered the sign-in's token says aal2 and the database opens
 * the panel. Store admins never see this.
 */

type Setup = { factorId: string; qr: string; secret: string }

/** "JBSWY3DPEHPK3PXP" → "JBSW Y3DP EHPK 3PXP": easier to type into an app. */
export function groupKey(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')
}

/** Supabase's refusal in plain words. */
export function codeError(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code ?? ''
  if (code === 'mfa_verification_failed' || /invalid totp code/i.test(error?.message ?? '')) {
    return 'That code did not match. Codes change every 30 seconds, so enter the newest one. Check that the phone\'s time is set automatically.'
  }
  if (code === 'mfa_challenge_expired') return 'That took too long. Enter the newest code.'
  if (code === 'over_request_rate_limit' || code === 'too_many_requests') return 'Too many tries. Wait a minute, then enter the newest code.'
  if (code.startsWith('mfa_totp_') && code.endsWith('not_enabled')) {
    return 'Authenticator apps are switched off for this project in Supabase (Authentication → Multi-Factor → TOTP). Turn them on, then try again.'
  }
  if (code === 'session_not_found' || code === 'session_expired') return 'Your sign-in has ended. Sign out and sign in again.'
  return error?.message || 'Something went wrong. Try again.'
}

/** Only the digits, at most six: pasting "123 456" works too. */
export const onlyCode = (v: string) => v.replace(/\D/g, '').slice(0, 6)

/**
 * 26 Dec 2026, the owner: "Continue with Google, then the authenticator, then Loading the Super Admin, then it loads".
 * The step gets ready (the app already set up, or a new key made) behind the loading screen it is given, so the card
 * shows once, complete; after a good code one "Loading the Super Admin…" screen stays until the panel opens.
 */
export function AuthenticatorStep({ email, enrolled, loadingLabel = 'Loading the Super Admin…' }: { email: string; enrolled: boolean; loadingLabel?: string }) {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [setup, setSetup] = useState<Setup | null>(null)
  const [factorId, setFactorId] = useState<string | null>(null)
  const [mode, setMode] = useState<'loading' | 'setup' | 'code'>('loading')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  // The code was right: the panel is opening.
  const [opening, setOpening] = useState(false)
  const started = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      const listed = await supabase.auth.mfa.listFactors()
      if (listed.error) { setError(codeError(listed.error)); setMode(enrolled ? 'code' : 'setup'); return }
      const verified = listed.data.totp.find((f) => f.status === 'verified')
      if (verified) { setFactorId(verified.id); setMode('code'); return }
      // An app half set up earlier (the page closed before its code): start again with a new key.
      for (const f of listed.data.all.filter((x) => x.factor_type === 'totp' && x.status !== 'verified')) {
        await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => null)
      }
      const enrolledNow = await supabase.auth.mfa.enroll({
        factorType: 'totp', issuer: 'Fullfilio', friendlyName: `Super Admin ${new Date().toISOString().slice(0, 16)}`,
      })
      if (enrolledNow.error) { setError(codeError(enrolledNow.error)); setMode('setup'); return }
      setSetup({ factorId: enrolledNow.data.id, qr: enrolledNow.data.totp.qr_code, secret: enrolledNow.data.totp.secret })
      setFactorId(enrolledNow.data.id)
      setMode('setup')
    })()
  }, [enrolled])

  useEffect(() => { if (mode !== 'loading') input.current?.focus() }, [mode])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!factorId || code.length !== 6 || busy) return
    setBusy(true)
    setError(null)
    const r = await supabase.auth.mfa.challengeAndVerify({ factorId, code })
    if (r.error) {
      setBusy(false)
      setError(codeError(r.error))
      setCode('')
      input.current?.focus()
      return
    }
    // The session now says aal2: the database opens the panel, behind one "Loading the Super Admin…" screen.
    setOpening(true)
    clearArriving()
    await queryClient.refetchQueries({ queryKey: ['platform-me'] }).catch(() => undefined)
    const opened = queryClient.getQueriesData<PlatformMe | null>({ queryKey: ['platform-me'] })
      .some(([, me]) => Boolean(me && !me.mfa_required && !me.session_expired))
    // The panel replaces this step by itself; only when it did not open is the step shown again, saying so.
    if (!opened) {
      setOpening(false)
      setBusy(false)
      setError('The code was right, but the Super Admin did not open. Check your connection and press Continue with the newest code.')
    }
  }

  async function copyKey() {
    if (!setup) return
    try {
      await navigator.clipboard.writeText(setup.secret)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch { /* the key stays on screen to type */ }
  }

  const codeForm = (
    <form onSubmit={submit} className="space-y-3">
      <label className="block text-sm font-medium" htmlFor="authenticator-code">
        {mode === 'setup' ? 'Enter the 6-digit code the app shows' : 'Authenticator code'}
      </label>
      <Input id="authenticator-code" ref={input} value={code} onChange={(e) => { setCode(onlyCode(e.target.value)); setError(null) }}
        inputMode="numeric" autoComplete="one-time-code" placeholder="123456" aria-invalid={Boolean(error)}
        className="h-11 text-center font-mono text-xl tracking-[0.4em] tabular-nums" />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={code.length !== 6 || busy || !factorId}>
        {busy ? 'Checking…' : mode === 'setup' ? 'Turn on and continue' : 'Continue'}
      </Button>
    </form>
  )

  if (opening) return <BrandLoader label="Loading the Super Admin…" />
  // Getting ready (is the app set up? a new key for the first time): the loading screen before this carries on.
  if (mode === 'loading') return <BrandLoader label={loadingLabel} />

  return (
    <div className="flex min-h-dvh items-start justify-center bg-shell px-4 py-10 sm:items-center">
      <div className="w-full max-w-md space-y-5">
        <div className="flex justify-center"><Logo subtitle="Super Admin" /></div>
        <div className="space-y-5 rounded-xl border bg-card p-5 shadow-xs sm:p-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><ShieldCheck className="size-4 text-primary" /> Second step</div>
            <h1 className="text-xl font-medium text-balance">{mode === 'setup' ? 'Set up your authenticator app' : 'Enter your authenticator code'}</h1>
            <p className="text-sm text-muted-foreground">
              {mode === 'setup'
                ? 'The Super Admin asks for a code from your phone after every sign-in. You set it up once.'
                : `Open the authenticator app on your phone and enter the code for Fullfilio (${email}).`}
            </p>
          </div>

          {mode === 'setup' && (
            <ol className="space-y-5 text-sm">
              <li className="space-y-1">
                <p className="font-medium">1. Install an authenticator app</p>
                <p className="text-muted-foreground">Google Authenticator, Microsoft Authenticator or 1Password, from the App Store or Play Store.</p>
              </li>
              <li className="space-y-3">
                <p className="font-medium">2. Add Fullfilio to it</p>
                <p className="text-muted-foreground">In the app, tap + and scan this code.</p>
                {setup ? (
                  <>
                    <div className="flex justify-center">
                      <img src={setup.qr} alt="QR code for Fullfilio in an authenticator app" width={176} height={176}
                        className="size-44 rounded-lg border bg-white p-2" />
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-muted-foreground">Can't scan? Choose "Enter a setup key" in the app and type this key:</p>
                      <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2">
                        <code className="min-w-0 flex-1 font-mono text-sm break-all select-all" data-testid="authenticator-key">{groupKey(setup.secret)}</code>
                        <Button type="button" size="sm" variant="ghost" onClick={copyKey} aria-label="Copy the key">
                          {copied ? <Check /> : <Copy />}
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">Keep this key somewhere safe and private. With it you can add Fullfilio to a new phone.</p>
                    </div>
                  </>
                ) : !error && <p className="text-muted-foreground">Making your code…</p>}
              </li>
              <li className="space-y-3">
                <p className="font-medium">3. Check it works</p>
                {codeForm}
              </li>
            </ol>
          )}

          {mode === 'code' && codeForm}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
          <span>Lost your phone? Another Super Admin can reset it under Security Center.</span>
          <Button variant="ghost" size="sm" onClick={() => signOut('/super-admin/login').then(() => navigate('/super-admin/login'))}><LogOut /> Sign out</Button>
        </div>
      </div>
    </div>
  )
}
