import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ImagePlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { SearchInput } from '@/components/common/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatNumber, timeAgo } from '@/lib/format'
import { cn } from '@/lib/utils'
import { type AiProductHit, aiProductVariants, aiTrainedImage, aiTrainedImageDelete, aiTrainedImages, aiTrainedImageUpdate, type TrainedImage } from '@/services/ai-assistant'
import { ProductPicker } from './product-picker'
import { Expand } from '@/components/ui/expand'

const ANY = 'ANY'
const notInstalled = (e: unknown) => /ai_photo_links_list|PGRST202|42883|does not exist|Could not find the function/i.test(e instanceof Error ? e.message : JSON.stringify(e ?? ''))

/** One reference photo, read on its own so the list stays light. */
function Picture({ id, className }: { id: string; className?: string }) {
  const q = useQuery({ queryKey: ['ai-trained-image', id], queryFn: () => aiTrainedImage(id), staleTime: 600_000 })
  return (
    <div className={cn('grid place-items-center overflow-hidden rounded-lg border bg-muted/40', className)}>
      {q.data ? <img src={`data:${q.data.mime};base64,${q.data.data}`} alt="Trained customer photo" className="size-full object-cover" /> : <ImagePlus className="size-5 text-muted-foreground" />}
    </div>
  )
}

function EditDialog({ image, onClose }: { image: TrainedImage | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [product, setProduct] = useState<AiProductHit | null>(null)
  const [variant, setVariant] = useState(ANY)
  const [notes, setNotes] = useState('')
  const [description, setDescription] = useState('')
  useEffect(() => {
    if (!image) return
    setProduct({ product_id: image.product_id, name: image.product_name ?? 'Product', price_min: 0, price_max: 0, in_stock: true, image_url: null })
    setVariant(image.variant_id ?? ANY); setNotes(image.notes ?? ''); setDescription(image.description ?? '')
  }, [image])
  const variants = useQuery({ queryKey: ['ai-product-variants', product?.product_id], queryFn: () => aiProductVariants(product!.product_id), enabled: !!product })
  const choices = (variants.data ?? []).filter((v) => v.title && v.title !== 'Default')
  const save = useMutation({
    mutationFn: () => aiTrainedImageUpdate(image!.id, { product_id: product!.product_id, variant_id: variant === ANY ? null : variant, notes, description }),
    onSuccess: () => { toast.success('Saved'); void qc.invalidateQueries({ queryKey: ['ai-trained-images'] }); onClose() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <FormDialog open={!!image} onOpenChange={(o) => !o && onClose()} title="Change trained image" submitLabel="Save" onSubmit={() => save.mutate()} busy={save.isPending} disabled={!product}
      description="Wrong product? Choose the right one. The photo stays; only what it is linked to changes.">
      {image && <Picture id={image.id} className="mx-auto size-40" />}
      <Field label="The product it shows"><ProductPicker value={product} onPick={(p) => { setProduct(p); setVariant(ANY) }} /></Field>
      {choices.length > 1 && (
        <Field label="Size or colour in the photo">
          <Select value={choices.some((c) => c.variant_id === variant) ? variant : ANY} onValueChange={setVariant}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ANY}>Any of them</SelectItem>{choices.map((v) => <SelectItem key={v.variant_id} value={v.variant_id}>{v.title}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      )}
      <Field label="What the photo shows"><Textarea rows={2} maxLength={400} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field label="How to tell it apart"><Textarea rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </FormDialog>
  )
}

/**
 * AI Knowledge → Trained images: customers' photos your team linked to products (Train this image, in a chat). An
 * approved one is compared with photos customers send; a draft is kept but not used. Each store sees and uses only
 * its own.
 */
export function TrainedImages() {
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [editing, setEditing] = useState<TrainedImage | null>(null)
  const [removing, setRemoving] = useState<TrainedImage | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const list = useQuery({ queryKey: ['ai-trained-images', q, status], queryFn: () => aiTrainedImages({ q, status, limit: 48 }), retry: (n, e) => !notInstalled(e) && n < 2, placeholderData: (p) => p })
  const set = useMutation({
    mutationFn: (x: { id: string; status: 'DRAFT' | 'APPROVED' }) => aiTrainedImageUpdate(x.id, { status: x.status }),
    onSuccess: (r) => { toast.success(r.status === 'APPROVED' ? 'Approved: the AI compares customer photos with it now' : 'Back to a draft: not used'); void qc.invalidateQueries({ queryKey: ['ai-trained-images'] }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  if (list.error && notInstalled(list.error)) return null
  const d = list.data
  return (
    <section className="rounded-xl border p-4 sm:p-5" data-testid="trained-images">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">Trained images</h2>
          <p className="text-xs text-muted-foreground">Customers' photos linked to your products. When the AI cannot identify a photo, open the chat and choose Train this image. Price and stock are read fresh from the catalog each time, never from here.</p>
        </div>
        {d && <span className="font-mono text-xs tabular-nums text-muted-foreground">{formatNumber(d.counts.approved + d.counts.draft)} of {formatNumber(d.max)}</span>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Product or note" />
        <div className="flex gap-1 rounded-lg bg-muted p-1" role="tablist">
          {([['', 'All', d ? d.counts.approved + d.counts.draft : 0], ['APPROVED', 'Approved', d?.counts.approved ?? 0], ['DRAFT', 'Draft', d?.counts.draft ?? 0]] as Array<[string, string, number]>).map(([k, label, n]) => (
            <button key={k || 'all'} type="button" role="tab" aria-selected={status === k} onClick={() => setStatus(k)}
              className={cn('flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-sm', status === k ? 'bg-background shadow-xs' : 'text-muted-foreground hover:text-foreground')}>
              {label} <span className="font-mono text-xs tabular-nums">{formatNumber(n)}</span>
            </button>
          ))}
        </div>
        {d && d.history.length > 0 && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShowHistory((v) => !v)}>{showHistory ? 'Hide history' : 'History'}</Button>}
      </div>
      {d && <Expand open={showHistory}>
        <ul className="mt-3 divide-y rounded-lg border text-sm">
          {d.history.map((h, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2 px-3 py-1.5">
              <span className="font-medium">{h.action.charAt(0) + h.action.slice(1).toLowerCase()}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">{h.product ?? 'A product'}{h.detail ? `: ${h.detail}` : ''}</span>
              <span className="text-xs text-muted-foreground">{h.by ?? 'Team'} · {timeAgo(h.at)}</span>
            </li>
          ))}
        </ul>
      </Expand>}
      {!d ? <p className="mt-4 text-sm text-muted-foreground">Loading…</p> : d.rows.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{q || status ? 'No trained image matches.' : 'No trained images yet. They are made from a chat: a customer\'s photo, then Train this image.'}</p>
      ) : (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {d.rows.map((r) => (
            <li key={r.id} className="flex gap-3 rounded-lg border p-3">
              <Picture id={r.id} className="size-20 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-medium">{r.product_name ?? 'Product removed'}</p>
                <p className="flex flex-wrap items-center gap-1">
                  <Badge variant={r.status === 'APPROVED' ? 'success' : 'outline'}>{r.status === 'APPROVED' ? 'Approved' : 'Draft'}</Badge>
                  {r.variant && r.variant !== 'Default' && <Badge variant="neutral">{r.variant}</Badge>}
                  {r.product_status && r.product_status !== 'ACTIVE' && <Badge variant="warning">Not for sale now</Badge>}
                </p>
                {(r.notes || r.description) && <p className="line-clamp-2 text-xs text-muted-foreground">{r.notes ?? r.description}</p>}
                <p className="text-xs text-muted-foreground">{r.created_by ?? 'Team'} · {formatDate(r.created_at)}</p>
                {d.can_manage && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={set.isPending} onClick={() => set.mutate({ id: r.id, status: r.status === 'APPROVED' ? 'DRAFT' : 'APPROVED' })}>{r.status === 'APPROVED' ? 'Stop using' : 'Approve'}</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditing(r)}>Change</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setRemoving(r)}>Remove</Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {d && d.total > d.rows.length && <p className="mt-3 text-xs text-muted-foreground">The newest {formatNumber(d.rows.length)} of {formatNumber(d.total)} are shown. Search to find another.</p>}
      <EditDialog image={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Remove this trained image?" destructive confirmLabel="Remove"
        description={`The AI stops comparing customer photos with it. ${removing?.product_name ?? 'The product'} itself is not changed.`}
        onConfirm={async () => {
          try { await aiTrainedImageDelete(removing!.id); toast.success('Removed'); await qc.invalidateQueries({ queryKey: ['ai-trained-images'] }) } catch (e) { toast.error(toUserMessage(e)) }
          setRemoving(null)
        }} />
    </section>
  )
}
