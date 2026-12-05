import { Link } from 'react-router'
import { LogoMark } from '@/components/brand/logo'
import { LabelTag } from '@/features/site/parcel-label'
import { SiteRoot, useSiteHead } from '@/features/site/site-chrome'

/** A page that does not exist on the Fullfilio website. */
export default function MarketingNotFound() {
  useSiteHead('Page not found | Fullfilio')
  return (
    <SiteRoot>
    <main className="grid min-h-dvh place-items-center px-6 text-center">
      <div className="max-w-sm">
        <LogoMark className="mx-auto size-10" />
        <LabelTag className="mt-6">404</LabelTag>
        <h1 className="mt-4 text-[28px] leading-tight font-medium tracking-[-0.02em]">This page doesn’t exist</h1>
        <p className="mt-2 text-[14px] text-(--s-fg2)">The address may be mistyped, or the page has moved.</p>
        <div className="mt-6 flex justify-center gap-2">
          <Link to="/" className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-(--s-cta) px-4 text-sm font-medium text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d btn-3d-site">Fullfilio home</Link>
          <Link to="/admin/login" className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-(--s-line-strong) px-4 text-sm text-(--s-fg2) hover:bg-(--s-tint) btn-3d btn-3d-site-ghost">Log in</Link>
        </div>
      </div>
    </main>
    </SiteRoot>
  )
}
