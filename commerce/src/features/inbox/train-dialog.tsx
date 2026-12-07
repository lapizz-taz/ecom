import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { type AiProductHit, aiExampleSave, aiPhotoLink } from '@/services/ai-assistant'
import { ProductPicker, smallerPhoto } from './product-picker'

export interface TrainTarget {
  /** What the customer wrote (or said in a voice note). */
  customer: string
  /** The assistant's reply, to correct. */
  reply: string
  /** The customer's photo in this test chat, when they sent one. */
  image?: { mime: string; data: string; url: string } | null
}

/**
 * Train AI, under a reply in Test your assistant: write the reply you want for the customer's message (saved as an
 * approved answer, used at once for the same and similar questions), and when the customer sent a photo the assistant
 * did not recognise, pick the product it shows (the photo is kept with that product and compared next time).
 */
export function TrainDialog({ value, onClose, onTrained }: { value: TrainTarget | null; onClose: () => void; onTrained: (reply: string) => void }) {
  const qc = useQueryClient()
  const [customer, setCustomer] = useState('')
  const [reply, setReply] = useState('')
  const [product, setProduct] = useState<AiProductHit | null>(null)
  useEffect(() => {
    if (!value) return
    setCustomer(value.customer)
    setReply(value.reply)
    setProduct(null)
  }, [value])
  const teachText = !!customer.trim() && !!reply.trim()
  const save = useMutation({
    mutationFn: async () => {
      if (teachText) await aiExampleSave({ source: 'PREVIEW', customer_text: customer.trim(), reply_text: reply.trim() })
      if (value?.image && product) await aiPhotoLink({ product_id: product.product_id, image: await smallerPhoto(value.image) })
    },
    onSuccess: () => {
      toast.success(product ? `Trained. It knows this photo is ${product.name}` : 'Trained. It answers like this from now on')
      void qc.invalidateQueries({ queryKey: ['ai-examples'] })
      void qc.invalidateQueries({ queryKey: ['ai-settings'] })
      onTrained(reply.trim())
      onClose()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Train AI</DialogTitle>
          <DialogDescription>Write the reply you want. The assistant answers this message, and ones like it, this way from now on.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="train-customer">When the customer says</Label>
            <Textarea id="train-customer" rows={2} maxLength={1000} value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="What the customer asks" />
          </div>
          {value?.image && (
            <div className="space-y-1.5">
              <Label>Their photo</Label>
              <div className="flex items-start gap-3">
                <img src={value.image.url} alt="The customer's photo" className="size-20 shrink-0 rounded-md border object-cover" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-xs text-muted-foreground">Did it not recognise the product? Pick the one in the photo: it is kept with that product and compared next time.</p>
                  <ProductPicker value={product} onPick={setProduct} />
                </div>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="train-reply">Reply like this</Label>
            <Textarea id="train-reply" rows={5} maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="The reply as the assistant should send it" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={save.isPending || (!teachText && !(value?.image && product))} onClick={() => save.mutate()}>
              {save.isPending && <Spinner />} Save and train
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
