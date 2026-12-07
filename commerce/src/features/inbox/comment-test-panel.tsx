import { useMutation } from '@tanstack/react-query'
import { FlaskConical } from 'lucide-react'
import { useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { type CommentTry, commentTry, type PostRow } from '@/services/comment-replies'
import { Outcome, PostThumb } from './comment-replies-parts'

const EXAMPLES = ['Price koto?', 'দাম কত? ঢাকার বাইরে ডেলিভারি হবে?', 'Inbox plz', 'f u c k this page', 'Call me 01712-345678']

/**
 * Test a comment: pick a post, write a comment, see whether it would be removed and the public reply and private
 * message it would get. Nothing is posted.
 */
export function CommentTestPanel({ posts, post, onPost }: { posts: PostRow[]; post: PostRow | null; onPost: (p: PostRow) => void }) {
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [result, setResult] = useState<{ text: string; r: CommentTry } | null>(null)
  const run = useMutation({
    mutationFn: () => commentTry({ channel_id: post!.channel_id, post_id: post!.external_id, text: text.trim(), name: name.trim() || undefined }),
    onSuccess: (r) => setResult({ text: text.trim(), r }),
  })
  const key = (p: PostRow) => `${p.channel_id}:${p.external_id}`

  return (
    <section id="test-a-comment" className="space-y-3 rounded-xl border bg-card p-4" data-testid="comment-test-panel">
      <div className="space-y-0.5">
        <h2 className="flex items-center gap-2 text-sm font-medium"><FlaskConical className="size-4 text-muted-foreground" /> Test a comment</h2>
        <p className="text-xs text-muted-foreground">See the public reply, the private message and whether it would be removed. Nothing is posted.</p>
      </div>

      {posts.length ? (
        <Select value={post ? key(post) : ''} onValueChange={(v) => { const p = posts.find((x) => key(x) === v); if (p) { onPost(p); setResult(null) } }}>
          <SelectTrigger aria-label="Post" className="h-auto min-h-9 w-full py-1.5">
            <SelectValue placeholder="Choose a post to get started" />
          </SelectTrigger>
          <SelectContent>
            {posts.map((p) => (
              <SelectItem key={key(p)} value={key(p)}>
                <span className="flex min-w-0 items-center gap-2">
                  <PostThumb src={p.image_url} className="size-6" />
                  <span className="truncate">{p.caption?.slice(0, 50) || (p.posted_at ? formatDate(p.posted_at) : 'Post')}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">No posts yet. Load your latest posts under Post settings, or wait for the first comment.</p>}

      {post && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="try-name" className="text-xs">Commenter's name</Label>
            <Input id="try-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Nadia Islam" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="try-text" className="text-xs">Comment</Label>
            <Textarea id="try-text" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a comment like a customer would"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) run.mutate() }} />
            <div className="flex flex-wrap gap-1">
              {EXAMPLES.map((x) => (
                <button key={x} type="button" onClick={() => setText(x)} className="rounded-[5px] bg-muted px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground">{x}</button>
              ))}
            </div>
          </div>
          <Button className="w-full" disabled={!text.trim() || run.isPending} onClick={() => run.mutate()}>{run.isPending && <Spinner />} Test</Button>
          {run.error && <p className="text-xs text-red-600">{toUserMessage(run.error)}</p>}
          {result && (
            <div className="space-y-2 border-t pt-3" data-testid="comment-test-result">
              <p className="text-xs text-muted-foreground">“{result.text}”</p>
              <Outcome result={result.r} />
              {result.r.ai && !result.r.removal && (
                <p className="text-[11px] text-muted-foreground">
                  The AI read it as {result.r.ai.intent.toLowerCase()} · {{ BN: 'Bangla', EN: 'English', BANGLISH: 'Banglish' }[result.r.ai.language]} · {Math.round(result.r.ms / 100) / 10}s
                </p>
              )}
              {!!result.r.products.length && !result.r.removal && (
                <p className="text-[11px] text-muted-foreground">Products it knew: {result.r.products.map((p) => p.name).join(', ')}</p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
