import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { docKind, readDocText, toBase64 } from '@/lib/doc-text'
import { toUserMessage } from '@/lib/errors'
import { formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { aiKnowledgeDelete, aiKnowledgeGet, aiKnowledgeList, aiKnowledgeReadPdf, aiKnowledgeSave, aiKnowledgeToggle, type KnowledgeList } from '@/services/ai-assistant'

const MAX_PDF_BYTES = 4 * 1024 * 1024

/**
 * AI assistant → Training → Knowledge files: the shop's own documents (FAQs, the return policy, size guides, care
 * notes) the assistant answers from. Each answer gets the passages closest to the customer's words.
 */
export function KnowledgeFiles({ Section }: { Section: (p: { title: string; hint?: string; children: React.ReactNode }) => React.ReactNode }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['ai-knowledge'], queryFn: aiKnowledgeList })
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const set = (data: KnowledgeList) => qc.setQueryData(['ai-knowledge'], data)
  const toggle = useMutation({
    mutationFn: async ({ id, on }: { id: string; on: boolean }) => aiKnowledgeToggle(id, on, await aiKnowledgeGet(id)),
    onSuccess: set,
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const remove = useMutation({
    mutationFn: aiKnowledgeDelete,
    onSuccess: (data) => { set(data); setDeleting(null); toast.success('Document removed') },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const k = list.data
  if (!k) return null // before the SQL is installed, or while loading

  return (
    <Section title="Knowledge files"
      hint="Your own documents the assistant answers from: FAQs, the return policy, size guides, care instructions. Prices, stock and delivery charges still come from your products and settings.">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{formatNumber(k.docs.length)} of {k.max_docs} documents · {formatNumber(k.chars)} of {formatNumber(k.max_chars)} characters</span>
          {k.can_manage && (
            <Button size="sm" variant="outline" className="ml-auto" disabled={k.docs.length >= k.max_docs} onClick={() => setEditing('new')}>
              <Plus /> Add a document
            </Button>
          )}
        </div>
        {k.docs.length ? (
          <ul className="divide-y rounded-lg border">
            {k.docs.map((d) => (
              <li key={d.id} className="flex items-start gap-3 px-3 py-2.5" data-testid="knowledge-doc">
                <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-sm font-medium">{d.title}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">{formatNumber(d.chars)} chars</span>
                  </div>
                  <p className="line-clamp-1 text-xs text-muted-foreground">{d.preview}</p>
                  <p className="text-[11px] text-muted-foreground">{d.file_name ? `${d.file_name} · ` : ''}{timeAgo(d.updated_at)}{d.updated_by_name ? ` by ${d.updated_by_name}` : ''}</p>
                </div>
                {deleting === d.id ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="text-xs">Remove?</span>
                    <Button size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(d.id)}>{remove.isPending ? <Spinner /> : 'Remove'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>Keep</Button>
                  </div>
                ) : (
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch checked={d.enabled} disabled={!k.can_manage || toggle.isPending} aria-label={d.enabled ? `Stop using ${d.title}` : `Use ${d.title}`}
                      onCheckedChange={(on) => toggle.mutate({ id: d.id, on })} />
                    {k.can_manage && <Button size="icon-sm" variant="ghost" aria-label={`Edit ${d.title}`} onClick={() => setEditing(d.id)}><Pencil /></Button>}
                    {k.can_manage && <Button size="icon-sm" variant="ghost" aria-label={`Remove ${d.title}`} onClick={() => setDeleting(d.id)}><Trash2 /></Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            No documents yet. Add your FAQ or return policy as a Word, PDF or text file, or paste the text.
          </p>
        )}
      </div>
      {editing && <DocDialog id={editing === 'new' ? null : editing} left={k.max_chars - k.chars} onClose={() => setEditing(null)} onSaved={set} />}
    </Section>
  )
}

function DocDialog({ id, left, onClose, onSaved }: { id: string | null; left: number; onClose: () => void; onSaved: (k: KnowledgeList) => void }) {
  const existing = useQuery({ queryKey: ['ai-knowledge-doc', id], queryFn: () => aiKnowledgeGet(id!), enabled: !!id })
  const [title, setTitle] = useState<string | null>(null)
  const [body, setBody] = useState<string | null>(null)
  const [file, setFile] = useState<{ name: string; mime: string } | null>(null)
  const [reading, setReading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const t = title ?? existing.data?.title ?? ''
  const b = body ?? existing.data?.body ?? ''
  const room = left + (existing.data?.body.length ?? 0)

  const pick = async (f: File) => {
    const kind = docKind(f)
    if (!kind) { toast.error('Use a .txt, .md, .csv, .docx or .pdf file, or paste the text'); return }
    setReading(true)
    try {
      let text = await readDocText(f)
      if (text === null) {
        if (f.size > MAX_PDF_BYTES) throw new Error('This PDF is over 4 MB. Save it as a smaller PDF or paste the text.')
        text = (await aiKnowledgeReadPdf({ name: f.name, mime: 'application/pdf', data: toBase64(new Uint8Array(await f.arrayBuffer())) })).text
      }
      if (!text.trim()) throw new Error('No text found in this file. Paste the text instead.')
      setBody(text.slice(0, 100_000))
      setFile({ name: f.name, mime: f.type || (kind === 'pdf' ? 'application/pdf' : 'text/plain') })
      if (!t.trim()) setTitle(f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').slice(0, 120))
    } catch (e) {
      toast.error(toUserMessage(e))
    } finally {
      setReading(false)
      if (input.current) input.current.value = ''
    }
  }

  const save = useMutation({
    mutationFn: () => aiKnowledgeSave({ ...(id ? { id } : {}), title: t, body: b, ...(file ? { file_name: file.name, mime: file.mime } : {}) }),
    onSuccess: (k) => { onSaved(k); toast.success(id ? 'Document saved' : 'Document added'); onClose() },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{id ? 'Edit document' : 'Add a document'}</DialogTitle>
          <DialogDescription>Upload a Word, PDF or text file, or paste the text. Check the text before saving: the assistant uses it as written.</DialogDescription>
        </DialogHeader>
        {id && existing.isLoading ? <div className="py-10 text-center"><Spinner /></div> : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="kd-title">Name</Label>
              <Input id="kd-title" value={t} maxLength={120} placeholder="Return policy" onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={input} type="file" className="hidden" accept=".txt,.md,.csv,.docx,.pdf,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f) }} />
              <Button size="sm" variant="outline" disabled={reading} onClick={() => input.current?.click()}>{reading ? <Spinner /> : <Upload />} {reading ? 'Reading the file…' : 'Upload a file'}</Button>
              <span className="text-xs text-muted-foreground">{file ? file.name : '.docx, .pdf, .txt, .md or .csv; a PDF is read by the AI model'}</span>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <Label htmlFor="kd-body">Text</Label>
                <span className={`font-mono text-[11px] tabular-nums ${b.length > Math.min(room, 100_000) ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {formatNumber(b.length)} / {formatNumber(Math.min(room, 100_000))}
                </span>
              </div>
              <Textarea id="kd-body" value={b} rows={14} className="font-mono text-xs" placeholder={'Returns\nYou can return an item within 3 days of delivery if it is unused…'}
                onChange={(e) => setBody(e.target.value)} />
              <p className="text-xs text-muted-foreground">Put each topic under a short heading (Returns, Delivery, Sizes): the assistant finds answers faster.</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button disabled={save.isPending || reading || !t.trim() || b.trim().length < 20 || b.length > Math.min(room, 100_000)} onClick={() => save.mutate()}>
                {save.isPending && <Spinner />} {id ? 'Save' : 'Add document'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
