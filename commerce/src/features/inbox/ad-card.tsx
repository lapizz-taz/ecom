import { ExternalLink, Megaphone } from 'lucide-react'
import { useState } from 'react'
import { timeAgo } from '@/lib/format'
import type { AdReferral } from '@/services/inbox'

const FROM: Record<AdReferral['source'], string> = {
  AD: 'From an ad', POST: 'From a post', PRODUCT: 'From a product', LINK: 'From a link', OTHER: 'From an ad or post',
}

/**
 * Above the chat: the ad, post or link the customer started from (Meta's referral), so the team knows which
 * product "price koto?" is about. Meta's picture links expire, so a picture that no longer loads is left out.
 */
export function AdCard({ referral, at }: { referral: AdReferral; at?: string | null }) {
  const [broken, setBroken] = useState(false)
  const photo = !broken ? referral.photo_url : undefined
  const title = referral.title ?? (referral.source === 'LINK' && referral.ref ? `ref ${referral.ref}` : null)
  const id = referral.ad_id ? `Ad ${referral.ad_id}` : referral.post_id ? `Post ${referral.post_id}` : referral.product_id ? `Product ${referral.product_id}` : null
  return (
    <div className="flex min-w-0 items-center gap-2.5 border-b bg-muted/40 px-4 py-2 text-xs" data-testid="ad-card">
      {photo
        ? <img src={photo} alt="" className="size-8 shrink-0 rounded object-cover" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : <Megaphone className="size-3.5 shrink-0 text-muted-foreground" />}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-muted-foreground">{FROM[referral.source]}</span>
          {title && <span className="truncate font-medium">{title}</span>}
        </div>
        {(referral.body || id) && (
          <div className="flex min-w-0 items-baseline gap-1.5 text-muted-foreground">
            {referral.body && <span className="truncate">{referral.body}</span>}
            {id && <span className="shrink-0 font-mono text-[11px]">{id}</span>}
          </div>
        )}
      </div>
      {at && <span className="hidden shrink-0 text-muted-foreground sm:inline">{timeAgo(at)}</span>}
      {referral.source_url && (
        <a href={referral.source_url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 underline">Open <ExternalLink className="size-3" /></a>
      )}
    </div>
  )
}
