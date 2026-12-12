import { useClerk, useUser } from '@clerk/clerk-react'
import { Boxes, CircleHelp, CreditCard, KeyRound, LogOut, Settings2, Smartphone, Store, UserRound, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useAuth } from '@/features/auth/auth-context'
import { usePlan } from '@/features/billing/plan-summary'
import { isStandalone } from '@/lib/app-install'
import { initials } from '@/lib/format'
import { useStoreAddress } from '@/hooks/use-store-address'
import { cn } from '@/lib/utils'

/**
 * The account menu under the profile picture (12 Dec 2026, the owner's reference: a card with the name, e-mail and picture
 * at the top, quiet rows with an icon each, the plan as a small badge, Help and Sign out under a hairline). The same menu
 * with Clerk or the built-in sign-in; Sign out is always ours (see auth-context: the account closes before Clerk's).
 */
interface Props {
  showLowStock: boolean
  showSettings: boolean
  onInstall: () => void
  onHelp: () => void
}

export function ClerkAccountMenu(props: Props) {
  const { user } = useUser()
  const clerk = useClerk()
  return <AccountMenu {...props} image={user?.imageUrl ?? null} onSecurity={() => clerk.openUserProfile()} />
}

function Avatar({ name, image, className }: { name: string; image: string | null; className?: string }) {
  return image
    ? <img src={image} alt="" className={cn('rounded-full object-cover', className)} referrerPolicy="no-referrer" />
    : <span className={cn('flex items-center justify-center rounded-full bg-foreground text-[11px] font-medium text-background', className)}>{initials(name)}</span>
}

// Phones (the owner's reference, 12 Dec 2026): smaller and quieter, 32 px rows, 13 px text and 15 px icons.
const row = 'h-9 gap-2.5 rounded-[8px] px-2.5 text-[13.5px] [&_svg]:size-4 [&_svg]:text-muted-foreground max-lg:h-8 max-lg:gap-2 max-lg:rounded-[7px] max-lg:px-2 max-lg:text-[13px] max-lg:[&_svg]:size-[15px]'

function Item({ icon, children, trail, onSelect, to, href }: { icon: ReactNode; children: ReactNode; trail?: ReactNode; onSelect?: () => void; to?: string; href?: string }) {
  const body = <>{icon}<span className="min-w-0 flex-1 truncate">{children}</span>{trail}</>
  if (to) return <DropdownMenuItem asChild className={row}><Link to={to}>{body}</Link></DropdownMenuItem>
  if (href) return <DropdownMenuItem asChild className={row}><a href={href} target="_blank" rel="noreferrer">{body}</a></DropdownMenuItem>
  return <DropdownMenuItem className={row} onSelect={onSelect}>{body}</DropdownMenuItem>
}

/** The plan as a small badge (only for people who see Settings → Billing). */
function PlanBadge() {
  const plan = usePlan()
  const name = plan.data?.subscription?.plan.name
  if (!name) return null
  return (
    <span className="inline-flex items-center gap-0.5 rounded-[6px] bg-emerald-500/15 px-1.5 py-0.5 text-[11px] max-lg:rounded-[5px] max-lg:px-1 max-lg:text-[10.5px] font-medium text-emerald-700">
      <Zap className="size-3! fill-current text-current!" aria-hidden /> {name}
    </span>
  )
}

export function AccountMenu({ showLowStock, showSettings, onInstall, onHelp, image = null, onSecurity }: Props & { image?: string | null; onSecurity?: () => void }) {
  const { access, signOut } = useAuth()
  const navigate = useNavigate()
  const store = useStoreAddress()
  const name = access?.full_name || access?.email || 'Account'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Account menu"
          className="ml-0.5 rounded-full p-0.5 ring-1 ring-border transition-shadow outline-none hover:ring-foreground/20 focus-visible:ring-2 focus-visible:ring-ring">
          <Avatar name={name} image={image} className="size-8 max-lg:size-7" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8}
        className="w-64 rounded-[14px] p-1.5 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.22),0_2px_6px_rgb(0_0_0/0.05)] max-lg:w-[224px] max-lg:rounded-[12px] max-lg:p-1">
        <div className="mb-1 flex items-center gap-3 rounded-[10px] border bg-card px-3 py-2.5 max-lg:gap-2 max-lg:rounded-[9px] max-lg:px-2.5 max-lg:py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-medium max-lg:text-[13px]">{name}</p>
            <p className="truncate text-[12.5px] text-muted-foreground max-lg:text-[11.5px]">{access?.email}</p>
          </div>
          <Avatar name={name} image={image} className="size-9 shrink-0 ring-1 ring-border max-lg:size-8" />
        </div>
        <Item icon={<UserRound />} to="/admin/account">My account</Item>
        {showSettings && <Item icon={<CreditCard />} to="/admin/settings/billing" trail={<PlanBadge />}>Subscription</Item>}
        {showSettings && <Item icon={<Settings2 />} to="/admin/settings">Settings</Item>}
        {onSecurity && <Item icon={<KeyRound />} onSelect={onSecurity}>Password and sign-in</Item>}
        <Item icon={<Smartphone />} onSelect={onInstall}>{isStandalone() ? 'App and notifications' : 'Install the app'}</Item>
        {store.url && <Item icon={<Store />} href={store.url}>View store</Item>}
        {showLowStock && <Item icon={<Boxes />} to="/admin/inventory?view=alerts">Low stock</Item>}
        <DropdownMenuSeparator className="mx-1 my-1.5 max-lg:my-1" />
        <Item icon={<CircleHelp />} onSelect={onHelp}>Help center</Item>
        <Item icon={<LogOut />} onSelect={() => void signOut().then(() => navigate('/admin/login'))}>Sign out</Item>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
