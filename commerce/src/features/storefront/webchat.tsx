import { MessageCircle, Send, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { currentMerchantId } from '@/lib/merchant'
import { toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'
import { webchatPoll, webchatSecret, webchatSend, type WebchatMessage } from '@/services/webchat'

const OPEN_POLL_MS = 3000
const CLOSED_POLL_MS = 30_000
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/**
 * The store's chat bubble: visitors write to the shop from any page; the team (or the AI assistant) answers from
 * Unified Inbox. The chat belongs to this browser (a secret kept in it) and new answers are fetched every few seconds
 * while the window is open, now and then while it is closed (for the unread count).
 */
export function WebChat({ chat, whatsapp }: { chat: { title: string; greeting: string }; whatsapp?: string | null }) {
  const merchant = currentMerchantId()
  const secret = useRef<string | null>(null)
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<WebchatMessage[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [seen, setSeen] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  // The newest message the server sent: the next poll asks only for what came after it.
  const lastAt = useRef<string | undefined>(undefined)
  const started = messages.length > 0

  const key = () => (secret.current ??= merchant ? webchatSecret(merchant) : null)
  const merge = useCallback((incoming: WebchatMessage[]) => {
    setMessages((old) => {
      const byId = new Map(old.filter((m) => !m.id.startsWith('local-')).map((m) => [m.id, m]))
      for (const m of incoming) byId.set(m.id, m)
      const all = [...byId.values()].sort((a, b) => a.at.localeCompare(b.at))
      lastAt.current = all.at(-1)?.at
      return all
    })
    if (incoming.some((m) => m.from !== 'visitor')) setWaiting(false)
  }, [])

  // New answers: often while open, now and then while closed once a chat exists.
  useEffect(() => {
    if (!merchant || (!open && !started)) return
    let stop = false
    const tick = async () => {
      const s = key()
      if (!s || stop) return
      try {
        const r = await webchatPoll(s, lastAt.current)
        if (!stop && r.messages.length) merge(r.messages)
      } catch { /* try again next time */ }
    }
    void tick()
    const id = window.setInterval(tick, open ? OPEN_POLL_MS : CLOSED_POLL_MS)
    return () => { stop = true; window.clearInterval(id) }
  }, [open, started, merchant, merge])

  useEffect(() => { if (open) setSeen(messages.length) }, [open, messages.length])
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }) }, [messages.length, open, waiting])
  // A reply that never comes still clears the "typing" dots after a while.
  useEffect(() => {
    if (!waiting) return
    const id = window.setTimeout(() => setWaiting(false), 45_000)
    return () => window.clearTimeout(id)
  }, [waiting])

  const send = async () => {
    const body = text.trim()
    const s = key()
    if (!body || !s || sending) return
    setSending(true)
    setError(null)
    setText('')
    const local: WebchatMessage = { id: `local-${Date.now()}`, at: new Date().toISOString(), text: body, from: 'visitor', images: [] }
    setMessages((m) => [...m, local])
    try {
      const r = await webchatSend(s, body, window.location.pathname)
      merge(r.messages)
      setWaiting(true)
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== local.id))
      setText(body)
      setError(toUserMessage(e))
    } finally {
      setSending(false)
    }
  }

  if (!merchant) return null
  const unread = open ? 0 : messages.filter((m) => m.from !== 'visitor').length - messages.slice(0, seen).filter((m) => m.from !== 'visitor').length

  return (
    <>
      {open && (
        <section aria-label={chat.title} data-testid="webchat"
          className="fixed inset-x-0 bottom-0 z-50 flex h-[100dvh] flex-col bg-white text-zinc-900 shadow-2xl sm:inset-x-auto sm:right-4 sm:bottom-20 sm:h-[min(560px,calc(100dvh-7rem))] sm:w-[370px] sm:rounded-2xl sm:border dark:bg-zinc-950 dark:text-zinc-100">
          <header className="flex items-center gap-3 border-b px-4 py-3">
            <span className="flex size-8 items-center justify-center rounded-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"><MessageCircle className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{chat.title}</p>
              <p className="text-xs text-zinc-500">We usually reply in a few minutes</p>
            </div>
            {whatsapp && <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" className="text-xs text-zinc-500 underline-offset-2 hover:underline">WhatsApp</a>}
            <button type="button" aria-label="Close the chat" onClick={() => setOpen(false)} className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X className="size-4" /></button>
          </header>
          <div ref={list} className="flex-1 space-y-2 overflow-y-auto px-4 py-4">
            <Bubble mine={false} text={chat.greeting} />
            {messages.map((m) => (
              <Bubble key={m.id} mine={m.from === 'visitor'} text={m.text} images={m.images} at={m.at} pending={m.id.startsWith('local-')} />
            ))}
            {waiting && (
              <div className="flex gap-1 px-1 py-2" aria-label="Writing a reply">
                {[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-pulse rounded-full bg-zinc-400" style={{ animationDelay: `${i * 150}ms` }} />)}
              </div>
            )}
          </div>
          {error && <p className="px-4 pb-1 text-xs text-red-600">{error}</p>}
          <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); void send() }}>
            <textarea value={text} rows={1} maxLength={1000} placeholder="Write a message" aria-label="Your message"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }}
              className="max-h-28 min-h-10 flex-1 resize-none rounded-xl border bg-transparent px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-zinc-300 dark:focus:ring-zinc-700" />
            <button type="submit" aria-label="Send" disabled={!text.trim() || sending}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900">
              <Send className="size-4" />
            </button>
          </form>
        </section>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={open ? 'Close the chat' : 'Chat with us'} data-testid="webchat-bubble"
        className={cn('fixed right-4 bottom-4 z-50 flex h-12 items-center gap-2 rounded-full bg-zinc-900 px-4 text-sm font-medium text-white shadow-lg transition-transform hover:scale-105 dark:bg-zinc-100 dark:text-zinc-900',
          open && 'max-sm:hidden')}>
        {open ? <X className="size-4" /> : <MessageCircle className="size-4" />} {open ? 'Close' : 'Chat'}
        {unread > 0 && <span className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-red-600 text-[11px] tabular-nums">{unread}</span>}
      </button>
    </>
  )
}

/** Links in a message open the page (the assistant sends product links). */
function linked(text: string) {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => (i % 2
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="break-all underline">{part}</a>
    : part))
}

function Bubble({ mine, text, images = [], at, pending }: { mine: boolean; text: string | null; images?: string[]; at?: string; pending?: boolean }) {
  return (
    <div className={cn('flex flex-col gap-1', mine ? 'items-end' : 'items-start')}>
      {images.map((src) => <img key={src} src={src} alt="" className="max-h-48 max-w-[75%] rounded-xl border object-cover" loading="lazy" />)}
      {text && (
        <p className={cn('max-w-[80%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap', mine ? 'rounded-br-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : 'rounded-bl-md bg-zinc-100 dark:bg-zinc-800', pending && 'opacity-60')}>
          {linked(text)}
        </p>
      )}
      {at && <span className="px-1 text-[10px] text-zinc-400">{time(at)}</span>}
    </div>
  )
}
