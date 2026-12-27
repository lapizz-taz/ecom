// Settings → Phone → Recording & tune (owners and admins, pbx.manage).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, Mic, Music, Play, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { durationLabel, pbx, type AudioKind, type MediaSettings } from '@/services/voicedrive'
import { toPhoneWav, type PhoneAudio } from './phone-audio'

const KEEP_DAYS = [7, 30, 60, 90, 180, 365]
const LIMIT: Record<AudioKind, number> = { tune: 300, notice: 30 }

const notReady = (error: unknown) => /pbx_media_settings|function .* does not exist|PGRST202|42883/i.test(String((error as { message?: string })?.message ?? error))

export function RecordingSettings() {
  const queryClient = useQueryClient()
  const q = useQuery({ queryKey: ['vd-media'], queryFn: () => pbx.mediaSettings(), retry: false })
  const save = useMutation({
    mutationFn: (p: { record_calls?: boolean; record_keep_days?: number }) => pbx.setBusinessSettings(p),
    onSuccess: (r, p) => {
      queryClient.setQueryData<MediaSettings>(['vd-media'], (old) => (old ? { ...old, ...r } as MediaSettings : old))
      toast.success(p.record_calls === undefined ? 'Saved' : p.record_calls ? 'Calls are recorded from now on' : 'Recording is off')
    },
    onError: (e) => toast.error((e as Error).message),
  })

  if (q.isLoading) return <LoadingState shape="settings" />
  if (q.error) {
    return notReady(q.error)
      ? <EmptyState icon={<Mic />} title="Recording and caller tune are not ready for your line yet" description="Please contact Fullfilio support." />
      : <ErrorState error={q.error} onRetry={() => q.refetch()} />
  }
  const m = q.data!

  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card className="xl:col-span-3">
        <CardHeader>
          <CardTitle className="text-base">Call recording</CardTitle>
          <CardDescription>Both sides of every answered call, from the moment it is joined. Owners, admins and anyone with call tracking play them in Reports → Call log.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border/70">
          <div className="flex items-center justify-between gap-4 pb-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">Record calls</p>
              <p className="text-xs text-muted-foreground">{m.recordCalls ? `On · ${m.recordings30d} recording${m.recordings30d === 1 ? '' : 's'} in the last 30 days` : 'Off · nothing is recorded'}</p>
            </div>
            <Switch checked={m.recordCalls} disabled={save.isPending} onCheckedChange={(v) => save.mutate({ record_calls: v })} aria-label="Record calls" />
          </div>
          <div className="flex flex-col gap-2 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium">Keep recordings for</p>
              <p className="text-xs text-muted-foreground">Older recordings are deleted for good every night.</p>
            </div>
            <Select value={String(m.recordKeepDays)} disabled={save.isPending} onValueChange={(v) => save.mutate({ record_keep_days: Number(v) })}>
              <SelectTrigger className="w-full sm:w-40" aria-label="Keep recordings for"><SelectValue /></SelectTrigger>
              <SelectContent>{KEEP_DAYS.map((d) => <SelectItem key={d} value={String(d)}>{d} days</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {m.recordCalls && !m.notice && (
            <p className="mt-3 flex items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
              Callers are not told the call is recorded. Add a recording notice below.
            </p>
          )}
        </CardContent>
      </Card>

      <AudioCard kind="notice" media={m} icon={<Mic />} title="Recording notice"
        description="Plays to both sides when a recorded call is joined, and is in the recording. For example: “This call may be recorded.” Up to 30 seconds." />
      <AudioCard kind="tune" media={m} icon={<Music />} title="Caller tune" className="xl:col-span-2"
        description="Incoming callers hear it, on repeat, while your agents' phones ring. The call is answered when the tune starts, so the caller's own call time starts then. Up to 5 minutes." />
    </div>
  )
}

function AudioCard({ kind, media, icon, title, description, className }: {
  kind: AudioKind; media: MediaSettings; icon: React.ReactNode; title: string; description: string; className?: string
}) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<(PhoneAudio & { name: string; url: string }) | null>(null)
  const [converting, setConverting] = useState(false)
  const [savedUrl, setSavedUrl] = useState<string | null>(null)
  const file = media[kind]
  const uploadPath = kind === 'tune' ? media.tuneUploadPath : media.noticeUploadPath

  useEffect(() => () => { if (draft) URL.revokeObjectURL(draft.url) }, [draft])
  useEffect(() => { setSavedUrl(null) }, [file?.updatedAt])

  const done = (r: Partial<MediaSettings>) => {
    queryClient.setQueryData<MediaSettings>(['vd-media'], (old) => (old ? { ...old, ...r } as MediaSettings : old))
  }
  const upload = useMutation({
    mutationFn: () => pbx.saveAudio(kind, uploadPath, draft!.wav),
    onSuccess: (r) => { done(r); setDraft(null); toast.success(`${title} saved`) },
    onError: (e) => toast.error((e as Error).message),
  })
  const remove = useMutation({
    mutationFn: () => pbx.removeAudio(kind, file!.path),
    onSuccess: (r) => { done(r); toast.success(`${title} removed`) },
    onError: (e) => toast.error((e as Error).message),
  })
  const listen = useMutation({
    mutationFn: () => pbx.audioLink(file!.path),
    onSuccess: setSavedUrl,
    onError: (e) => toast.error((e as Error).message),
  })

  async function choose(f: File | undefined) {
    if (!f) return
    setConverting(true)
    try {
      const audio = await toPhoneWav(f, LIMIT[kind])
      setDraft({ ...audio, name: f.name, url: URL.createObjectURL(audio.wav) })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setConverting(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><span className="text-muted-foreground [&_svg]:size-4">{icon}</span>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <input ref={input} type="file" accept="audio/*" className="hidden" onChange={(e) => void choose(e.target.files?.[0])} />
        {draft ? (
          <div className="space-y-2 rounded-md border border-border/70 p-3">
            <p className="truncate text-sm font-medium">{draft.name}</p>
            <p className="text-xs text-muted-foreground">
              {Math.round(draft.seconds)} seconds, made ready for phone calls (8 kHz mono){draft.trimmed ? ` · only the first ${LIMIT[kind] >= 60 ? `${LIMIT[kind] / 60} minutes` : `${LIMIT[kind]} seconds`} are used` : ''}
            </p>
            <audio controls src={draft.url} className="h-9 w-full" />
            <div className="flex gap-2">
              <Button size="sm" disabled={upload.isPending} onClick={() => upload.mutate()}>{upload.isPending ? <Spinner /> : <Upload />} Save</Button>
              <Button size="sm" variant="ghost" disabled={upload.isPending} onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </div>
        ) : file ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">Saved <span className="text-muted-foreground">· {timeAgo(file.updatedAt)}</span></p>
              <div className="flex gap-1">
                {!savedUrl && <Button size="sm" variant="outline" disabled={listen.isPending} onClick={() => listen.mutate()}>{listen.isPending ? <Spinner /> : <Play />} Listen</Button>}
                <Button size="sm" variant="outline" disabled={converting} onClick={() => input.current?.click()}>{converting ? <Spinner /> : <Upload />} Replace</Button>
                <Button size="sm" variant="ghost" aria-label={`Remove ${title.toLowerCase()}`} disabled={remove.isPending} onClick={() => remove.mutate()}><Trash2 /></Button>
              </div>
            </div>
            {savedUrl && <audio controls autoPlay src={savedUrl} className="h-9 w-full" />}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">None yet</p>
            <Button size="sm" variant="outline" disabled={converting} onClick={() => input.current?.click()}>{converting ? <Spinner /> : <Upload />} Choose a file</Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">MP3, M4A or WAV. Made ready for phone calls in your browser before it is saved.</p>
      </CardContent>
    </Card>
  )
}

/** Play button for one call in the call log. */
export function RecordingPlay({ callId, seconds }: { callId: string; seconds?: number | null }) {
  const [url, setUrl] = useState<string | null>(null)
  const open = useMutation({ mutationFn: () => pbx.recordingLink(callId), onSuccess: setUrl, onError: (e) => toast.error((e as Error).message) })
  if (url) return <audio controls autoPlay src={url} className="h-8 w-52 max-w-full" />
  return (
    <Button size="sm" variant="ghost" className="h-7 px-2" disabled={open.isPending} onClick={() => open.mutate()} aria-label="Play the recording">
      {open.isPending ? <Spinner /> : <Play />}{seconds ? <span className="tabular-nums">{durationLabel(Math.round(seconds))}</span> : null}
    </Button>
  )
}
