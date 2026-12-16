import { AppWindow, ChevronDown, Hash, KeyRound, PlugZap, ShieldCheck, UserCog } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Expand } from '@/components/ui/expand'
import { cn } from '@/lib/utils'

const out = (href: string, label: string) => (
  <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2">{label}</a>
)

/** The steps to connect a Meta ad account, in the order the owner does them in Meta's own screens. */
const STEPS: Array<{ icon: ReactNode; title: string; text: ReactNode }> = [
  {
    icon: <AppWindow />,
    title: 'Make a Meta app (once)',
    text: <>On {out('https://developers.facebook.com/apps', 'Meta for Developers')}, Create app, type Business, linked to your
      business portfolio. In App settings → Basic copy the App ID and the App Secret. Optional, but with them every request
      Fullfilio sends is signed.</>,
  },
  {
    icon: <UserCog />,
    title: 'Add a system user',
    text: <>In {out('https://business.facebook.com/settings/system-users', 'Business settings → Users → System users')}, Add, name
      it "Fullfilio", role Employee. A system user's token does not stop working when someone leaves or changes a password.</>,
  },
  {
    icon: <ShieldCheck />,
    title: 'Give it your ad account and the app',
    text: <>On that system user, Assign assets: Ad accounts → your ad account → View performance. Then Apps → your app. Nothing
      more is needed: Fullfilio only reads spend and results, it never changes your ads.</>,
  },
  {
    icon: <KeyRound />,
    title: 'Make the access token',
    text: <>Still on the system user, Generate new token: choose your app, expiry Never, and tick ads_read (read_insights too if
      it is offered). Copy the token straight away; Meta shows it only once.</>,
  },
  {
    icon: <Hash />,
    title: 'Find the ad account ID',
    text: <>In {out('https://adsmanager.facebook.com', 'Ads Manager')}, the number beside the account name, or after act= in the
      address bar. Type the numbers only, without act_.</>,
  },
  {
    icon: <PlugZap />,
    title: 'Paste it here and test',
    text: <>Add account, fill in the name, App ID, App Secret, token and ad account ID, and the USD rate if Meta bills you in
      dollars. Test Connection, then Create: the last 30 days come in at once, then every 3 hours.</>,
  },
]

const TROUBLE: Array<[string, string]> = [
  ['"The access token stopped working"', 'Make a new token on the same system user (step 4) and paste it with Edit.'],
  ['"The token can no longer read this ad account"', 'Assign the ad account to the system user again (step 3).'],
  ['"Ad account not found"', 'Check the ID in Ads Manager, numbers only, and that this system user has the account.'],
]

/** "How to connect your Meta ad account", six steps, closed to start with unless `defaultOpen`; opens like
 *  "How Fullfilio Delivery works" (the height grows and the steps come in one by one, nothing moves with reduced motion). */
export function MetaConnectGuide({ defaultOpen = false, compact = false }: { defaultOpen?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="rounded-xl border bg-card">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="meta-connect-guide"
        className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:bg-muted/40">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">How to connect your Meta ad account</span>
          <span className="block text-[13px] text-muted-foreground">Six steps in Meta Business Suite, about 10 minutes, done once</span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-out motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      <Expand id="meta-connect-guide" open={open} className="border-t px-4 py-4">
        <ol className={cn('grid gap-x-6 gap-y-4 expand-stagger', !compact && 'sm:grid-cols-2 lg:grid-cols-3')}>
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">{s.icon}</span>
              <span className="min-w-0">
                <span className="block text-sm font-medium"><span className="font-mono text-xs text-muted-foreground tabular-nums">{i + 1}</span> {s.title}</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-muted-foreground">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="mt-4 border-t pt-3">
          <p className="text-[13px] font-medium">If it says</p>
          <dl className="mt-1.5 grid gap-1.5 text-[13px]">
            {TROUBLE.map(([say, fix]) => (
              <div key={say} className="grid gap-x-3 sm:grid-cols-[minmax(0,18rem)_1fr]">
                <dt className="text-foreground">{say}</dt>
                <dd className="text-muted-foreground">{fix}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">The token and App Secret are kept on the server and never shown again; only their last characters are.</p>
        </div>
      </Expand>
    </section>
  )
}
