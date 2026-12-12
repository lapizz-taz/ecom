import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { LogoMark } from '@/components/brand/logo'
import { type ReactNode, useState } from 'react'
import { LoadingState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { aiAccess, aiSetupView, type AiSetupView } from '@/services/ai-assistant'
import { AiOnboarding } from './onboarding'
import { started } from './steps'

/**
 * Is AI Messaging still waiting to be set up? Until the setup is finished, or the AI was turned on (stores from before
 * this onboarding), the workspace shows only its turn-on page and its menu only "Fullfilio AI". Unknown (loading, an
 * error, or the setup's SQL not run) never locks it.
 */
export function aiLocked(v: AiSetupView | null | undefined): boolean {
  return !!v && !v.done_at && !v.settings.enabled
}

export function useAiSetupState(enabled = true) {
  const q = useQuery({ queryKey: ['ai-setup'], queryFn: aiSetupView, enabled, staleTime: 30_000 })
  return { loading: enabled && q.isLoading, locked: aiLocked(q.data), view: q.data ?? null }
}

/** Every AI Messaging page: the page itself once the AI is set up, else the turn-on page; and the setup over it. */
export function AiGate({ children }: { children: ReactNode }) {
  const { loading, locked, view } = useAiSetupState()
  const [open, setOpen] = useState(false)
  if (loading) return <LoadingState />
  return (
    <>
      {locked && view ? <TurnOn view={view} onStart={() => setOpen(true)} /> : children}
      {open && view && <AiOnboarding view={view} onClose={() => setOpen(false)} />}
    </>
  )
}

function TurnOn({ view, onStart }: { view: AiSetupView; onStart: () => void }) {
  const access = useQuery({ queryKey: ['ai-access'], queryFn: aiAccess, staleTime: 60_000 })
  const off = access.data && !access.data.allowed
  const going = started(view)
  return (
    <div className="grid min-h-[calc(100dvh-9rem)] place-items-center px-4 py-10" data-testid="ai-turn-on">
      <div className="grid max-w-[440px] justify-items-center gap-3 text-center">
        <LogoMark title="Fullfilio" className="mb-1 size-12 rounded-[14px]" />
        <h1 className="text-xl leading-tight font-medium text-balance md:text-[22px]">An AI sales agent for your chats</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          It answers customers on Messenger, Instagram and WhatsApp, shows products with prices, takes orders and tracks parcels, in Bangla, Banglish or English.
        </p>
        {off ? (
          <p className="rounded-lg bg-muted px-4 py-3 text-sm">AI Messaging is switched off for your business. Ask Fullfilio to switch it on.</p>
        ) : view.can_manage ? (
          <>
            <Button className="mt-2 h-10 px-4 max-md:h-11" onClick={onStart}>
              {going ? 'Continue setup' : 'Turn on Fullfilio AI'} <ArrowRight />
            </Button>
            <p className="text-xs text-muted-foreground">{going ? 'Your answers so far are saved.' : 'A short setup comes next.'} Nothing is sent to customers until you go live.</p>
          </>
        ) : (
          <p className="rounded-lg bg-muted px-4 py-3 text-sm">The owner or a manager turns on Fullfilio AI. Once it is on, its inbox and pages show here.</p>
        )}
      </div>
    </div>
  )
}
