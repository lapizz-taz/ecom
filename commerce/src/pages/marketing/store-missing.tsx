import { Store } from 'lucide-react'
import { LogoMark } from '@/components/brand/logo'

/**
 * A store address that does not exist, or whose online store is switched off. In the website's warm
 * paper white (unslop, by Damir Sokolovsky, CC BY 4.0), without the website's tracking: the visitor came
 * for a shop, not for Fullfilio.
 */
export default function StoreMissing() {
  const home = `${location.protocol}//${location.host}/`
  return (
    <main data-site-theme="light" className="site grid min-h-dvh place-items-center bg-(--s-bg) px-6 text-center text-(--s-fg)">
      <div className="max-w-sm">
        <span className="mx-auto grid size-12 place-items-center rounded-[12px] border border-(--s-line) bg-(--s-card) text-(--s-muted)"><Store className="size-5" strokeWidth={1.5} /></span>
        <h1 className="mt-5 text-[24px] leading-tight font-medium tracking-[-0.02em]">This store isn’t available</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">The address may be mistyped, or the business has closed its online store. Check the link the shop gave you.</p>
        <a href={home.includes('/s/') ? '/' : home} className="mt-6 inline-flex items-center gap-2 text-[12px] text-(--s-muted) transition-colors hover:text-(--s-fg)">
          <LogoMark className="size-5" /> Powered by Fullfilio
        </a>
      </div>
    </main>
  )
}
