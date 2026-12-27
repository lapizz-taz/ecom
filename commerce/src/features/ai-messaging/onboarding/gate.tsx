import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { LogoMark } from '@/components/brand/logo'
import { type ReactNode, useState } from 'react'

import { Button } from '@/components/ui/button'
import { aiAccess, aiSetupView, type AiSetupView } from '@/services/ai-assistant'
import { AiOnboarding } from './onboarding'
import { started } from './steps'
import { PageLoading } from '@/features/shell/page-skeletons'
import { AiAddonOffer } from '@/features/billing/ai-addon'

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
  if (loading) return <PageLoading />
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
  // Order Management without AI Messaging (SQL 69): it is added to the plan here, before any setup.
  if (off) {
    return (
      <div className="grid min-h-[calc(100dvh-9rem)] place-items-center px-4 py-10" data-testid="ai-turn-on">
        <div className="grid w-full max-w-[560px] justify-items-center gap-2 text-center">
          <LogoMark title="Fullfilio" className="mb-1 size-9 rounded-[10px]" />
          <h1 className="text-base leading-tight font-medium text-balance">Add AI Messaging to your plan</h1>
          <p className="max-w-[420px] text-[13px] leading-relaxed text-muted-foreground">
            Your plan has the inbox. AI Messaging adds an AI sales agent that answers your customers in the same chats.
          </p>
          <div className="mt-3 w-full"><AiAddonOffer /></div>
        </div>
      </div>
    )
  }
  return (
    <div className="grid min-h-[calc(100dvh-9rem)] place-items-center px-4 py-10" data-testid="ai-turn-on">
      <div className="grid max-w-[360px] justify-items-center gap-2 text-center">
        <LogoMark title="Fullfilio" className="mb-1 size-9 rounded-[10px]" />
        <h1 className="text-base leading-tight font-medium text-balance">An AI sales agent for your chats</h1>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          It answers customers on Messenger, Instagram and WhatsApp, shows products with prices, takes orders and tracks parcels, in Bangla, Banglish or English.
        </p>
        {view.can_manage ? (
          <Button size="sm" className="mt-2 h-8 gap-1.5 px-3 text-[13px] [&_svg]:size-3.5" onClick={onStart}>
            {going ? 'Continue setup' : 'Turn on Fullfilio AI'} <ArrowRight />
          </Button>
        ) : (
          <p className="mt-1 rounded-md bg-muted px-3 py-2 text-[13px]">The owner or a manager turns on Fullfilio AI. Once it is on, its inbox and pages show here.</p>
        )}
      </div>
    </div>
  )
}
