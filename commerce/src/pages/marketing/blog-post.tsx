import { ArrowLeft, Lightbulb } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { type Block, formatPostDate, postBySlug, relatedPosts } from '@/features/site/blog-posts'
import { SitePage } from '@/features/site/site-chrome'
import MarketingNotFound from '@/pages/marketing/not-found'
import { PostMeta } from '@/pages/marketing/blog'

/** One blog post. */
export default function BlogPostPage() {
  const { slug } = useParams()
  const post = postBySlug(slug)
  if (!post) return <MarketingNotFound />
  const more = relatedPosts(post)
  return (
    <SitePage title={`${post.title} | Fullfilio`}>
      <article className="mx-auto max-w-2xl px-5 pt-16 pb-20 sm:pt-24">
        <Link to="/blog" className="inline-flex items-center gap-1.5 text-[13px] text-(--s-muted) hover:text-(--s-fg)"><ArrowLeft className="size-3.5" /> All posts</Link>
        <div className="mt-8"><PostMeta tag={post.tag} date={post.date} minutes={post.minutes} /></div>
        <h1 className="mt-5 text-[34px] leading-[1.1] font-medium tracking-[-0.03em] text-balance sm:text-[44px]">{post.title}</h1>
        <p className="mt-5 text-[17px] leading-relaxed text-(--s-fg2)">{post.excerpt}</p>
        {post.updated && post.updated > post.date && <p className="mt-3 text-[13px] text-(--s-muted)">Updated {formatPostDate(post.updated)}</p>}
        <div className="mt-10 space-y-5 text-[15px] leading-[1.75] text-(--s-fg2)">
          {post.body.map((b, i) => <BlockView key={i} b={b} />)}
        </div>
        <div className="mt-14 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-(--s-line) bg-(--s-panel) p-6">
          <p className="text-[15px] font-medium">Try it with your own orders</p>
          <div className="flex gap-2">
            <Link to="/start" className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-(--s-cta) px-4 text-[13px] font-medium text-(--s-cta-fg) hover:bg-(--s-cta-hover) btn-3d btn-3d-site">Start for free</Link>
            <Link to="/contact" className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-(--s-line-strong) px-4 text-[13px] text-(--s-fg2) hover:bg-(--s-tint) btn-3d btn-3d-site-ghost">Talk to us</Link>
          </div>
        </div>
      </article>
      <section className="border-t border-(--s-line)">
        <div className="mx-auto max-w-2xl px-5 pt-14"><h2 className="text-[15px] font-medium">Read next</h2></div>
        <div className="mx-auto grid max-w-2xl gap-4 px-5 pt-5 pb-14 sm:grid-cols-2">
          {more.map((p) => (
            <Link key={p.slug} to={`/blog/${p.slug}`} className="rounded-xl border border-(--s-line) bg-(--s-card) p-5 transition-colors hover:border-(--s-line-strong)">
              <p className="font-mono text-[12px] text-(--s-muted)">{p.tag}</p>
              <p className="mt-2 text-[15px] leading-snug font-medium">{p.title}</p>
            </Link>
          ))}
        </div>
      </section>
    </SitePage>
  )
}

/** Text with [links](/path) and **bold**: links inside the website stay in the app, others open as usual. */
function Inline({ text }: { text: string }) {
  const out: ReactNode[] = []
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g
  let at = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push(text.slice(at, m.index))
    const k = out.length
    if (m[3]) out.push(<strong key={k} className="font-medium text-(--s-fg)">{m[3]}</strong>)
    else if (m[2].startsWith('/')) out.push(<Link key={k} to={m[2]} className="text-(--s-fg) underline decoration-(--s-line-strong) underline-offset-2 hover:decoration-(--s-fg)">{m[1]}</Link>)
    else out.push(<a key={k} href={m[2]} rel="noopener" className="text-(--s-fg) underline decoration-(--s-line-strong) underline-offset-2 hover:decoration-(--s-fg)">{m[1]}</a>)
    at = m.index + m[0].length
  }
  if (at < text.length) out.push(text.slice(at))
  return <>{out}</>
}

function BlockView({ b }: { b: Block }) {
  if ('h' in b) return <h2 className="pt-4 text-[22px] leading-snug font-medium tracking-[-0.02em] text-(--s-fg)">{b.h}</h2>
  if ('h3' in b) return <h3 className="pt-2 text-[17px] leading-snug font-medium text-(--s-fg)">{b.h3}</h3>
  if ('list' in b) return <ul className="list-disc space-y-2 pl-5 marker:text-(--s-subtle)">{b.list.map((t) => <li key={t}><Inline text={t} /></li>)}</ul>
  if ('steps' in b) return <ol className="list-decimal space-y-2 pl-5 marker:font-mono marker:text-[13px] marker:text-(--s-muted)">{b.steps.map((t) => <li key={t} className="pl-1"><Inline text={t} /></li>)}</ol>
  if ('tip' in b) return <p className="flex gap-3 rounded-xl border border-(--s-line) bg-(--s-card) p-4 text-[14px] text-(--s-fg2)"><Lightbulb className="mt-0.5 size-4 shrink-0 text-(--s-muted)" strokeWidth={1.5} /><span><Inline text={b.tip} /></span></p>
  if ('table' in b) return (
    <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
      <table className="w-full min-w-[520px] border-collapse text-left text-[14px] leading-snug">
        <thead><tr>{b.table.head.map((h) => <th key={h} scope="col" className="border-b border-(--s-line-strong) py-2.5 pr-4 font-medium text-(--s-fg)">{h}</th>)}</tr></thead>
        <tbody>{b.table.rows.map((r) => (
          <tr key={r.join('|')}>{r.map((c, i) => i === 0
            ? <th key={i} scope="row" className="border-b border-(--s-line) py-2.5 pr-4 align-top font-medium text-(--s-fg)"><Inline text={c} /></th>
            : <td key={i} className="border-b border-(--s-line) py-2.5 pr-4 align-top"><Inline text={c} /></td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  )
  if ('faq' in b) return (
    <div className="space-y-5 pt-2">
      {b.faq.map((f) => (
        <div key={f.q}>
          <h3 className="text-[16px] leading-snug font-medium text-(--s-fg)">{f.q}</h3>
          <p className="mt-1.5"><Inline text={f.a} /></p>
        </div>
      ))}
    </div>
  )
  return <p><Inline text={b.p} /></p>
}
