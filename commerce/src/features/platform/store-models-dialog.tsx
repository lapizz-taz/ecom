import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { aiServiceStatus, type AiProviderRow } from '@/services/ai-assistant'
import { type PlatformAiBilling, platformAiModels, type PlatformAiStore } from '@/services/credits'

const TIER: Record<1 | 2 | 3, string> = { 1: 'Lower cost', 2: 'Mid cost', 3: 'Higher cost' }

/** A model row's name in the list: "PROVIDER:model" (the same as the server's rowKey). */
export const modelKey = (p: Pick<AiProviderRow, 'id' | 'model' | 'default_model' | 'key'>) => p.key ?? `${p.id}:${p.model || p.default_model}`

/** The platform's model rows (not a provider's bare place for its key). */
export function modelRows(rows: AiProviderRow[] | undefined): AiProviderRow[] {
  return (rows ?? []).filter((p) => p.listed !== false && (p.model || p.default_model))
}

/** How a store's models read in the table: "All models", or the chosen models' names. */
export function storeModelsLabel(models: string[] | null | undefined, rows: AiProviderRow[]): string {
  if (!models || models.length === 0) return 'All models'
  const name = (k: string) => {
    const r = rows.find((p) => modelKey(p) === k)
    return r ? `${r.name} · ${r.model || r.default_model}` : k.split(':').slice(1).join(':')
  }
  return `Only ${models.map(name).join(', ')}`
}

/**
 * Super Admin → AI replies → a store's AI models: all of them (the platform's list, in its order) or only the ones
 * ticked. A ticked model answers this store even when it is switched off for the other stores.
 */
export function StoreModelsDialog({ store, onClose, onSaved }: { store: PlatformAiStore; onClose: () => void; onSaved: (v: PlatformAiBilling) => void }) {
  const service = useQuery({ queryKey: ['platform-ai-service'], queryFn: aiServiceStatus })
  const rows = modelRows(service.data?.providers)
  const [only, setOnly] = useState(Boolean(store.models?.length))
  const [picked, setPicked] = useState<string[]>(store.models ?? [])
  const [note, setNote] = useState('')
  const save = useMutation({
    mutationFn: () => platformAiModels(store.id, only ? picked.filter((k) => rows.some((p) => modelKey(p) === k)) : null, note),
    onSuccess: (v) => { onSaved(v); toast.success(only ? `${store.name} now uses only the models ticked` : `${store.name} uses all models again`); onClose() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const toggle = (k: string, on: boolean) => setPicked((now) => (on ? [...now.filter((x) => x !== k), k] : now.filter((x) => x !== k)))
  // A choice whose model was removed from the platform's list since (it answers nothing now).
  const gone = picked.filter((k) => !rows.some((p) => modelKey(p) === k))
  const usable = picked.filter((k) => rows.some((p) => modelKey(p) === k && p.has_key))

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>AI models for {store.name}</DialogTitle>
          <DialogDescription>Which models answer this store's customers. The store never sees the model's name.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2" role="radiogroup" aria-label="Which models">
          {[
            { value: false, title: 'All models', hint: 'The list under Integrations → AI models, in its order: the next one answers when one fails.' },
            { value: true, title: 'Only these models', hint: 'Only the models ticked below, in the list\'s order. No other model ever answers this store.' },
          ].map((o) => (
            <button key={String(o.value)} type="button" role="radio" aria-checked={only === o.value} onClick={() => setOnly(o.value)}
              className={cn('rounded-lg border px-3 py-2.5 text-left transition-colors', only === o.value ? 'border-primary bg-primary/5' : 'hover:bg-muted/50')}>
              <span className="flex items-center gap-2 text-sm font-medium">
                <span className={cn('size-3.5 rounded-full border', only === o.value && 'border-[4px] border-primary')} />{o.title}
              </span>
              <span className="mt-0.5 block pl-5.5 text-xs text-muted-foreground">{o.hint}</span>
            </button>
          ))}
        </div>

        {only && (
          <div className="expand-in grid gap-1.5">
            {service.isLoading ? <p className="text-sm text-muted-foreground">Loading the models…</p> : rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No model is in the list yet. Add one under Integrations → AI models.</p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {rows.map((p) => {
                  const k = modelKey(p)
                  return (
                    <li key={k}>
                      <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                        <Checkbox checked={picked.includes(k)} onCheckedChange={(v) => toggle(k, v === true)} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm">{p.name} <span className="font-mono text-xs">{p.model || p.default_model}</span></span>
                          <span className="flex flex-wrap gap-1.5 pt-0.5 text-xs text-muted-foreground">
                            {p.tier && <span>{TIER[p.tier]}</span>}
                            {!p.on && <span>· off for the other stores</span>}
                          </span>
                        </span>
                        {!p.has_key && <Badge variant="warning">No key</Badge>}
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
            {gone.length > 0 && <p className="text-xs text-amber-700">{gone.length === 1 ? 'One model ticked before is' : `${gone.length} models ticked before are`} no longer in the list and will be left out.</p>}
            {picked.length > 0 && usable.length === 0 && <p className="text-xs text-amber-700">None of the ticked models has a key, so the AI would answer no customer in this store.</p>}
          </div>
        )}

        <label className="grid gap-1 text-xs text-muted-foreground">Note for the audit log (optional)
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} placeholder="Why this store uses these models" />
        </label>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending || (only && picked.filter((k) => !gone.includes(k)).length === 0)}
            onClick={() => save.mutate()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
