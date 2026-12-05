import { RefreshCw, WifiOff } from 'lucide-react'

/**
 * The first lookup for this address failed: no guess at what the address shows, only a retry. In the
 * website's warm paper white (unslop, by Damir Sokolovsky, CC BY 4.0).
 */
export default function SiteUnreachable() {
  return (
    <main data-site-theme="light" className="site grid min-h-dvh place-items-center bg-(--s-bg) px-6 text-center text-(--s-fg)">
      <div className="max-w-sm" role="alert">
        <span className="mx-auto grid size-12 place-items-center rounded-[12px] border border-(--s-line) bg-(--s-card) text-(--s-muted)"><WifiOff className="size-5" strokeWidth={1.5} /></span>
        <h1 className="mt-5 text-[24px] leading-tight font-medium tracking-[-0.02em]">This site could not be reached</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-(--s-fg2)">The connection failed before the page could load. Check your internet connection and try again.</p>
        <button type="button" onClick={() => location.reload()}
          className="mt-6 inline-flex h-10 items-center gap-2 rounded-[10px] bg-(--s-cta) px-4 text-[14px] font-medium text-(--s-cta-fg) transition-colors hover:bg-(--s-cta-hover) btn-3d btn-3d-site">
          <RefreshCw className="size-4" /> Try again
        </button>
      </div>
    </main>
  )
}
