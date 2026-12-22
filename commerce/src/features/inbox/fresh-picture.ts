import { useEffect, useState } from 'react'
import { invokeFunction } from '@/lib/functions'

/**
 * Meta's profile picture links (scontent…fbcdn.net …&oe=…) are signed and expire after some days, so a picture saved
 * when a Page was connected or a customer first wrote stops loading and the browser shows a broken image. When one
 * fails, the inbox asks Meta for a fresh link (action pictures_refresh, saved on the server too) and shows that; when
 * there is none, the caller shows its own fallback instead of a broken image.
 */
export type PictureOwner = { kind: 'channel' | 'conversation'; id: string }

type Result = { channels: Record<string, string | null>; conversations: Record<string, string | null> }

const MAX_CHANNELS = 10
const MAX_CONVERSATIONS = 12

/** One answer per picture per page load: a picture Meta has no fresh link for is not asked for again. */
const answers = new Map<string, Promise<string | null>>()
let queue: { owner: PictureOwner; resolve: (url: string | null) => void }[] = []
let timer: ReturnType<typeof setTimeout> | null = null

const keyOf = (o: PictureOwner) => `${o.kind}:${o.id}`

async function flush(send: (body: Record<string, unknown>) => Promise<Result>) {
  timer = null
  while (queue.length) {
    const channels = queue.filter((q) => q.owner.kind === 'channel').slice(0, MAX_CHANNELS)
    const chats = queue.filter((q) => q.owner.kind === 'conversation').slice(0, MAX_CONVERSATIONS)
    const batch = [...channels, ...chats]
    queue = queue.filter((q) => !batch.includes(q))
    let r: Result | null = null
    try {
      r = await send({ action: 'pictures_refresh', channel_ids: channels.map((q) => q.owner.id), conversation_ids: chats.map((q) => q.owner.id) })
    } catch {
      r = null
    }
    for (const q of batch) {
      const url = q.owner.kind === 'channel' ? r?.channels?.[q.owner.id] : r?.conversations?.[q.owner.id]
      q.resolve(typeof url === 'string' && url ? url : null)
    }
  }
}

/** A fresh link for the picture, asked for together with the others that failed at the same moment. */
export function freshPicture(owner: PictureOwner, send: (body: Record<string, unknown>) => Promise<Result> = (b) => invokeFunction<Result>('inbox', b)) {
  const key = keyOf(owner)
  let answer = answers.get(key)
  if (!answer) {
    answer = new Promise<string | null>((resolve) => {
      queue.push({ owner, resolve })
      if (!timer) timer = setTimeout(() => void flush(send), 250)
    })
    answers.set(key, answer)
  }
  return answer
}

/** For tests: forget every answer. */
export function resetFreshPictures() {
  answers.clear()
  queue = []
  if (timer) clearTimeout(timer)
  timer = null
}

/**
 * The picture to show: the saved link, then a fresh one once the saved link fails, else nothing (failed is true and
 * the caller shows its fallback). Without an owner, a failed picture goes straight to the fallback.
 */
export function useFreshPicture(src: string | null | undefined, owner?: PictureOwner | null) {
  const [shown, setShown] = useState<string | null>(src ?? null)
  const [failed, setFailed] = useState(false)
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    setShown(src ?? null)
    setFailed(false)
    setAsked(false)
  }, [src])
  const onError = () => {
    if (!owner || asked) {
      setFailed(true)
      return
    }
    setAsked(true)
    void freshPicture(owner).then((url) => {
      if (url && url !== shown) setShown(url)
      else setFailed(true)
    })
  }
  return { src: failed ? null : shown, onError }
}
