import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { type AiProductHit, aiPhotoLink, aiProductVariants } from '@/services/ai-assistant'
import { inboxThread } from '@/services/inbox'
import { ProductPicker } from './product-picker'

const time = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const ANY = 'ANY'

/**
 * Train this image: a photo a customer sent, linked to the product (and the size or colour) it shows. The photo is
 * kept as a reference for that product, in this store only, and compared with photos customers send later. A Draft is
 * kept but not compared; an approved one is used at once. Price, stock and variants are never stored with it: the
 * agent reads them from the catalog each time.
 */
export function TrainImageDialog({ conversationId, open, onOpenChange, messageId }: {
  conversationId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Start with this message's photo. */
  messageId?: string | null
}) {
  const qc = useQueryClient()
  const thread = useQuery({ queryKey: ['inbox-thread', conversationId], queryFn: () => inboxThread(conversationId), enabled: open })
  const photos = useMemo(() => (thread.data?.messages ?? []).filter((m) => m.direction === 'IN' && m.attachments.some((a) => a.type === 'image')).slice(-12).reverse(), [thread.data])
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [product, setProduct] = useState<AiProductHit | null>(null)
  const [variant, setVariant] = useState(ANY)
  const [description, setDescription] = useState('')
  const [notes, setNotes] = useState('')
  useEffect(() => {
    if (!open) return
    setProduct(null); setVariant(ANY); setDescription(''); setNotes('')
  }, [open])
  useEffect(() => {
    if (!open || !photos.length) return
    setPhotoId((old) => old ?? (messageId && photos.some((m) => m.id === messageId) ? messageId : photos.find((m) => m.ai_photo === 'UNIDENTIFIED')?.id ?? photos[0].id))
  }, [open, photos, messageId])
  useEffect(() => { if (!open) setPhotoId(null) }, [open])
  const variants = useQuery({ queryKey: ['ai-product-variants', product?.product_id], queryFn: () => aiProductVariants(product!.product_id), enabled: !!product })
  const choices = (variants.data ?? []).filter((v) => v.title && v.title !== 'Default')
  const picked = photos.find((m) => m.id === photoId)
  const url = picked?.attachments.find((a) => a.type === 'image')?.url

  const save = useMutation({
    mutationFn: (status: 'DRAFT' | 'APPROVED') => aiPhotoLink({ product_id: product!.product_id, variant_id: variant === ANY ? null : variant, notes: notes.trim() || undefined,
      description: description.trim() || undefined, status, conversation_id: conversationId, message_id: photoId! }),
    onSuccess: (_r, status) => {
      toast.success(status === 'APPROVED' ? `Saved. The AI knows photos like this are ${product?.name ?? 'this product'} now` : 'Saved as a draft. It is not used until you approve it (AI Knowledge → Trained images)')
      void qc.invalidateQueries({ queryKey: ['inbox-thread', conversationId] })
      void qc.invalidateQueries({ queryKey: ['ai-trained-images'] })
      onOpenChange(false)
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const ready = !!photoId && !!product

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl" data-testid="train-image">
        <DialogHeader>
          <DialogTitle>Train this image</DialogTitle>
          <DialogDescription>Tell the AI which product this photo shows. Next time a customer sends a photo like it, the AI finds the product and answers with its price and stock as they are then.</DialogDescription>
        </DialogHeader>
        {thread.isLoading ? <div className="flex justify-center py-8"><Spinner /></div> : photos.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">The customer sent no photo in this chat.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[220px_minmax(0,1fr)]">
            <div className="space-y-2">
              <div className="grid aspect-square place-items-center overflow-hidden rounded-lg border bg-muted/40">
                {url ? <img src={url} alt="The customer's photo" className="size-full object-contain" /> : <span className="text-sm text-muted-foreground">Photo</span>}
              </div>
              {picked?.ai_photo === 'UNIDENTIFIED' && <p className="text-xs text-amber-600 dark:text-amber-400">The AI could not identify this photo.</p>}
              {photos.length > 1 && (
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="The customer's photos">
                  {photos.map((m) => {
                    const a = m.attachments.find((x) => x.type === 'image')
                    return (
                      <button key={m.id} type="button" role="radio" aria-checked={photoId === m.id} title={time(m.created_at)} onClick={() => setPhotoId(m.id)}
                        className={cn('overflow-hidden rounded-[6px] border', photoId === m.id && 'ring-2 ring-primary')}>
                        {a?.url ? <img src={a.url} alt="" className="size-11 object-cover" loading="lazy" /> : <span className="grid size-11 place-items-center text-[10px] text-muted-foreground">Photo</span>}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-3">
              <div className="space-y-1.5">
                <Label className="text-sm">The product it shows</Label>
                <ProductPicker value={product} onPick={(p) => { setProduct(p); setVariant(ANY) }} />
                {product && (
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-lg border px-3 py-2 text-xs">
                    <dt className="text-muted-foreground">Product</dt><dd className="truncate font-medium">{product.name}</dd>
                    <dt className="text-muted-foreground">Product ID</dt><dd className="truncate font-mono">{product.product_id}</dd>
                    <dt className="text-muted-foreground">Now</dt><dd>{formatMoney(product.price_min)}{product.price_max > product.price_min ? ` to ${formatMoney(product.price_max)}` : ''} · {product.in_stock ? 'in stock' : 'out of stock'}</dd>
                  </dl>
                )}
              </div>
              {product && choices.length > 1 && (
                <div>
                  <Label className="text-sm">Size or colour in the photo <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Select value={variant} onValueChange={setVariant}>
                    <SelectTrigger className="mt-1" aria-label="Variant"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ANY}>Any of them</SelectItem>
                      {choices.map((v) => <SelectItem key={v.variant_id} value={v.variant_id}>{v.title}{v.in_stock ? '' : ' (out of stock now)'}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div>
                <Label htmlFor="train-image-description" className="text-sm">What the photo shows <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="train-image-description" className="mt-1" maxLength={400} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Left empty, the AI describes it itself" />
              </div>
              <div>
                <Label htmlFor="train-image-notes" className="text-sm">How to tell it apart <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Textarea id="train-image-notes" className="mt-1" rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Square buckle; the round-buckle one is another product" />
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
                <Button variant="outline" disabled={!ready || save.isPending} onClick={() => save.mutate('DRAFT')}>Save as a draft</Button>
                <Button disabled={!ready || save.isPending} onClick={() => save.mutate('APPROVED')}>{save.isPending && <Spinner />} Approve</Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
