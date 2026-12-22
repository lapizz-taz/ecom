import { MessageSquareText } from 'lucide-react'
import { BrandLogo } from '@/components/brand/brand-logo'
import { initials } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { InboxPlatform } from '@/services/inbox'
import { useFreshPicture } from './fresh-picture'

export const PLATFORM: Record<InboxPlatform, { label: string; short: string; color: string }> = {
  FACEBOOK: { label: 'Messenger', short: 'Facebook', color: '#0866FF' },
  INSTAGRAM: { label: 'Instagram', short: 'Instagram', color: '#E1306C' },
  WHATSAPP: { label: 'WhatsApp', short: 'WhatsApp', color: '#25D366' },
  WEB: { label: 'Website', short: 'Website', color: '#52525b' },
}

/**
 * The platform's icon. Messenger chats and Instagram use the official files (BrandLogo; a Facebook Page or its
 * comments can ask for the Facebook icon with `as="page"`). WhatsApp uses the owner's WhatsApp Business file; the
 * website chat is not a brand and keeps its small mark.
 */
export function PlatformIcon({ platform, className, as = 'chat', size = 16 }: { platform: InboxPlatform; className?: string; as?: 'chat' | 'page'; size?: number }) {
  const p = PLATFORM[platform]
  if (platform === 'FACEBOOK' || platform === 'INSTAGRAM' || platform === 'WHATSAPP') {
    const brand = platform === 'WHATSAPP' ? 'whatsapp' : platform === 'INSTAGRAM' ? 'instagram' : as === 'page' ? 'facebook' : 'messenger'
    return <BrandLogo brand={brand} size={size} className={className} title={as === 'page' && platform === 'FACEBOOK' ? 'Facebook' : p.label} />
  }
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-full text-white', className)}
      style={{ background: p.color, width: size, height: size }}
      title={p.label} aria-label={p.label}>
      <svg viewBox="0 0 24 24" className="size-[62%]" fill="currentColor" aria-hidden>
        {platform === 'WEB' && <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-2.95a15.7 15.7 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.9 8ZM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96ZM4.26 14a8.2 8.2 0 0 1 0-4h3.38a16.5 16.5 0 0 0 0 4H4.26Zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A8 8 0 0 1 5.08 16Zm2.95-8H5.08a8 8 0 0 1 4.33-3.56A15.7 15.7 0 0 0 8.03 8ZM12 19.96A14.1 14.1 0 0 1 10.09 16h3.82A14.1 14.1 0 0 1 12 19.96ZM14.34 14H9.66a14.7 14.7 0 0 1 0-4h4.68a14.7 14.7 0 0 1 0 4Zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56ZM16.36 14a16.5 16.5 0 0 0 0-4h3.38a8.2 8.2 0 0 1 0 4h-3.38Z" />}
      </svg>
    </span>
  )
}

/** Customer picture, or their initials, with the platform in the corner. */
export function ChatAvatar({ name, src: saved, platform, size = 'md', className, conversationId }: {
  name: string | null; src?: string | null; platform?: InboxPlatform; size?: 'sm' | 'md' | 'lg'; className?: string
  /** The chat whose customer this is: a picture that no longer loads (Meta's links expire) is asked for again. */
  conversationId?: string | null
}) {
  const box = size === 'lg' ? 'size-16 text-lg' : size === 'sm' ? 'size-7 text-[10px]' : 'size-9 text-xs'
  const { src, onError } = useFreshPicture(saved, conversationId ? { kind: 'conversation', id: conversationId } : null)
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      {src
        ? <img src={src} alt="" onError={onError} className={cn(box, 'rounded-full bg-muted object-cover')} referrerPolicy="no-referrer" />
        : <span className={cn(box, 'inline-flex items-center justify-center rounded-full bg-muted font-medium text-muted-foreground')}>
          {name ? initials(name) : <MessageSquareText className="size-1/2" />}
        </span>}
      {platform && (
        <span className="absolute -right-0.5 -bottom-0.5 inline-flex rounded-full bg-background p-px">
          <PlatformIcon platform={platform} size={size === 'lg' ? 20 : 16} />
        </span>
      )}
    </span>
  )
}

/** "10:42", "Yesterday", "Mon", "12 Oct" — like a chat app. */
export function chatTime(value: string | null | undefined, now = new Date()): string {
  if (!value) return ''
  const d = new Date(value)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86_400_000)
  if (diff === 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

/** Day separator text inside a conversation. */
export function dayLabel(value: string, now = new Date()): string {
  const d = new Date(value)
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  if (same(d, now)) return 'Today'
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (same(d, y)) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

export const EMOJI = ['😀', '😁', '😂', '🤣', '😊', '😍', '🥰', '😘', '😉', '😎', '🤗', '🤔', '😅', '😢', '😭', '😡', '🙏', '👍', '👎', '👌', '✌️', '👏', '🙌', '💪', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '💯', '🔥', '✨', '🎉', '🎁', '🛍️', '📦', '🚚', '✅', '❌', '⏰', '📞', '💬', '💰', '🏷️', '⭐', '🌸']

/** "now", "5m", "6h", "3d": how long ago, as short as possible. */
export function shortAgo(value: string | null | undefined, now = Date.now()): string {
  if (!value) return ''
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** "Waiting 6h": amber under a day, red after. */
export function Waiting({ since, className }: { since: string | null | undefined; className?: string }) {
  if (!since) return null
  const late = Date.now() - Date.parse(since) >= 86_400_000
  return <span className={cn('text-[11px] font-medium whitespace-nowrap tabular-nums', late ? 'text-red-500' : 'text-amber-500', className)}>Waiting {shortAgo(since)}</span>
}

/** Time left in Meta's 24-hour reply window: "16h 7m left". */
export function windowLeft(lastCustomerMessageAt: string | null | undefined, now = Date.now()): { label: string; open: boolean; minutes: number } {
  if (!lastCustomerMessageAt) return { label: 'No customer message yet', open: false, minutes: 0 }
  const minutes = Math.floor((Date.parse(lastCustomerMessageAt) + 86_400_000 - now) / 60_000)
  if (minutes <= 0) return { label: '24-hour window closed', open: false, minutes: 0 }
  return { label: `${Math.floor(minutes / 60)}h ${minutes % 60}m left`, open: true, minutes }
}
