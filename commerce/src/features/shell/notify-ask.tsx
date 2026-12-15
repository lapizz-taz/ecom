import { Dialog as DialogPrimitive } from 'radix-ui'
import { XIcon } from 'lucide-react'
import { useId } from 'react'
import { cn } from '@/lib/utils'

/**
 * The ask to turn on new-order notifications (the owner's reference video, 14 Dec 2026): a card in the logo's blue (the
 * owner, 15 Dec 2026: "in blue"), lighter at the top, a white bell drawn here that swings now and then, a title, one line, and Not now / Turn on. Fullfilio's own
 * bell and words; the swing stops with reduced motion (index.css `.bell-swing`).
 */
export function NotifyAsk({ open, busy, onTurnOn, onClose, title, body }: {
  open: boolean
  busy?: boolean
  onTurnOn: () => void
  onClose: () => void
  title: string
  body: string
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          data-testid="notify-ask"
          className="fixed top-1/2 left-1/2 z-[51] w-[calc(100%-2rem)] max-w-[22rem] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[28px] bg-[#1f3fe0] text-white shadow-2xl shadow-[#2142e7]/30 ring-1 ring-white/12 duration-300 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:slide-in-from-bottom-4"
        >
          <div className="relative h-52 bg-[linear-gradient(180deg,#6f86ff_0%,#4a64f5_45%,#2a48e6_78%,#1f3fe0_100%)]">
            <span aria-hidden className="absolute top-1/2 left-1/2 size-40 -translate-x-1/2 -translate-y-[58%] rounded-full bg-white/30 blur-2xl" />
            <Bell className="absolute top-1/2 left-1/2 h-32 w-32 -translate-x-1/2 -translate-y-[55%]" />
            <DialogPrimitive.Close
              className="absolute top-4 right-4 flex size-8 items-center justify-center rounded-full bg-white/18 text-white/90 transition-colors hover:bg-white/28 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none"
              aria-label="Close"
            >
              <XIcon className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <div className="px-6 pt-1 pb-6">
            <DialogPrimitive.Title className="text-[22px] leading-tight font-medium tracking-[-0.01em]">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="mt-2 text-sm leading-relaxed text-white/75">{body}</DialogPrimitive.Description>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button type="button" onClick={onClose} disabled={busy}
                className="h-11 rounded-full bg-white/15 text-sm font-medium text-white transition-colors hover:bg-white/22 focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:outline-none disabled:opacity-60">
                Not now
              </button>
              <button type="button" onClick={onTurnOn} disabled={busy} data-testid="notify-ask-on"
                className={cn('h-11 rounded-full bg-white text-sm font-medium text-[#1f3fe0] transition-[background-color,transform] hover:bg-[#eef1ff] focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none active:scale-[0.98] disabled:opacity-70')}>
                {busy ? 'Turning on…' : 'Turn on'}
              </button>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** A soft, lit bell: the body swings from its top, the clapper a moment behind it. */
export function Bell({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden>
      <defs>
        <radialGradient id={`${id}b`} cx="38%" cy="30%" r="75%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#f1f4ff" />
          <stop offset="1" stopColor="#c3ceff" />
        </radialGradient>
        <linearGradient id={`${id}r`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e3e8ff" />
          <stop offset="1" stopColor="#aebcff" />
        </linearGradient>
        <radialGradient id={`${id}c`} cx="40%" cy="35%" r="70%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#c9d3ff" />
        </radialGradient>
      </defs>
      <g className="bell-swing">
        <g className="bell-clapper">
          <line x1="60" y1="70" x2="60" y2="92" stroke="#dfe5ff" strokeWidth="4" strokeLinecap="round" />
          <circle cx="60" cy="96" r="9" fill={`url(#${id}c)`} />
        </g>
        <circle cx="60" cy="17" r="5.5" fill={`url(#${id}c)`} />
        <path d="M60 21c-17 0-28 13-29 31-.6 11-2.5 20-9 28-2 2.6-.4 6 3 6h70c3.4 0 5-3.4 3-6-6.5-8-8.4-17-9-28-1-18-12-31-29-31Z" fill={`url(#${id}b)`} />
        <ellipse cx="60" cy="86" rx="38" ry="5" fill={`url(#${id}r)`} />
        <path d="M44 34c-5 5-7 12-7.6 19" stroke="#fff" strokeOpacity=".9" strokeWidth="4" strokeLinecap="round" fill="none" />
      </g>
    </svg>
  )
}
