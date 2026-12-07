import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { useState } from 'react'
import { Spinner } from '@/components/common/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { toUserMessage } from '@/lib/errors'
import { formatNumber, timeAgo } from '@/lib/format'
import { toast } from '@/lib/toast'
import { webchatSave, webchatSettings } from '@/services/webchat'
import { PlatformIcon } from './ui'

/**
 * Messaging → Channels → Website chat: a chat bubble on the store's own website. Its chats come to Unified Inbox
 * (channel Website) and the AI assistant answers them when it is turned on for the website.
 */
export function WebchatCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['webchat-settings'], queryFn: webchatSettings })
  const [title, setTitle] = useState<string | null>(null)
  const [greeting, setGreeting] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: webchatSave,
    onSuccess: (v) => {
      qc.setQueryData(['webchat-settings'], v)
      void qc.invalidateQueries({ queryKey: ['inbox-overview'] })
      setTitle(null)
      setGreeting(null)
      toast.success(v.enabled ? 'Website chat is on' : 'Website chat is off')
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const w = q.data
  if (!w) return null
  const t = title ?? w.title ?? ''
  const g = greeting ?? w.greeting
  const dirty = title !== null || greeting !== null

  return (
    <Card data-testid="webchat-card">
      <CardContent className="flex flex-col gap-4 p-4 md:flex-row md:items-start">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <PlatformIcon platform="WEB" className="size-9" />
          <div className="min-w-0 space-y-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              Website chat
              <Badge variant={w.enabled ? 'success' : 'neutral'}>{w.enabled ? 'On' : 'Off'}</Badge>
            </p>
            <p className="text-xs text-muted-foreground">
              A chat bubble on your website. Visitors write to you there; the chats come to Unified Inbox and the AI assistant can answer them
              (turn it on for Website in AI assistant → Settings).
            </p>
            {w.enabled && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatNumber(w.chats_7d)} {w.chats_7d === 1 ? 'chat' : 'chats'} in 7 days{w.last_message_at ? ` · last ${timeAgo(w.last_message_at)}` : ''}
              </p>
            )}
            {!w.website_on && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Your Fullfilio website is closed (customers buy on your Shopify or WooCommerce store), so the bubble shows nowhere yet. <Link to="/admin/channels" className="underline">Where do customers buy?</Link>
              </p>
            )}
          </div>
        </div>
        <div className="grid w-full gap-3 md:w-[380px]">
          <label className="flex items-center justify-between gap-3 text-sm">
            Show the chat bubble
            <Switch checked={w.enabled} disabled={!w.can_manage || save.isPending} onCheckedChange={(on) => save.mutate({ enabled: on, title: t || null, greeting: g })} />
          </label>
          <div className="space-y-1.5">
            <Label htmlFor="wc-title" className="text-xs">Title</Label>
            <Input id="wc-title" value={t} maxLength={60} disabled={!w.can_manage} placeholder={w.store_name ?? 'Your store'} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wc-greeting" className="text-xs">Greeting</Label>
            <Textarea id="wc-greeting" rows={2} value={g} maxLength={300} disabled={!w.can_manage} onChange={(e) => setGreeting(e.target.value)} />
          </div>
          {w.can_manage && dirty && (
            <Button size="sm" className="justify-self-end" disabled={save.isPending} onClick={() => save.mutate({ enabled: w.enabled, title: t || null, greeting: g })}>
              {save.isPending && <Spinner />} Save
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
