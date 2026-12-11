import type { InboxMessage } from '@/services/inbox'

/**
 * What a message was a reply to, for the small quote above it: the words of that message, or for a photo what it
 * shows. A product the shop sends goes as its photo and then its name and price, so a photo with no words of its own
 * is named by the shop's message right after it (or right before it), within half a minute.
 */
export interface Replied {
  /** The message replied to, when it is among the loaded ones (the quote then shows its photo and jumps to it). */
  message: InboxMessage | null
  from: 'IN' | 'OUT'
  /** One line: the message's words, or the product the photo shows. */
  text: string
  /** It is a photo (alone, or with words). */
  photo: boolean
}

const firstLine = (t: string | null | undefined) => (t ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? ''

export function repliedTo(m: InboxMessage, messages: InboxMessage[]): Replied | null {
  if (!m.reply_to) return null
  const i = messages.findIndex((x) => x.id === m.reply_to!.id)
  const r = i >= 0 ? messages[i] : null
  const words = firstLine(r?.body ?? m.reply_to.body)
  if (!r) return { message: null, from: m.reply_to.direction, text: words || 'An earlier message', photo: false }
  const image = r.attachments.find((a) => a.type === 'image')
  if (!image) {
    const other = r.attachments[0]
    return { message: r, from: r.direction, text: words || (other ? ({ audio: 'Voice note', video: 'Video', sticker: 'Sticker', location: 'Location' } as Record<string, string>)[other.type] ?? 'File' : 'Message'), photo: false }
  }
  if (words) return { message: r, from: r.direction, text: words, photo: true }
  // The photo's own record names the product, or the shop's words beside it do.
  let name = image.name && !/\.(jpe?g|png|gif|webp)$/i.test(image.name) ? image.name : ''
  if (!name && r.direction === 'OUT') {
    const at = Date.parse(r.created_at)
    const near = [messages[i + 1], messages[i - 1]].find((x) => !!x && x.direction === 'OUT' && !!firstLine(x.body)
      && !x.attachments.some((a) => a.type === 'image') && Math.abs(Date.parse(x.created_at) - at) <= 30_000)
    name = firstLine(near?.body)
  }
  return { message: r, from: r.direction, text: name ? `Photo: ${name}` : 'Photo', photo: true }
}
