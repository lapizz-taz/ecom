import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPhotoCache, commentAction, fetchPost, InboxGraph, photoSource, privateReplyError, sendablePhoto, sendCards, sendCardsAsText, sendCardsBatch, sendMessage, startPool } from './meta.ts'
beforeEach(() => clearPhotoCache())
import { insideReplyWindow, messengerReferral, parseWebhook, toIso, validSignature, whatsappReferral } from './parse.ts'

describe('inbox webhooks: Messenger and Instagram', () => {
  it('reads a customer message with text, a photo and a reply', () => {
    const events = parseWebhook({
      object: 'page',
      entry: [{ id: 'PAGE1', time: 1, messaging: [{
        sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, timestamp: 1760000000000,
        message: { mid: 'm.1', text: 'price?', reply_to: { mid: 'm.0' }, attachments: [{ type: 'image', payload: { url: 'https://cdn/x.jpg' } }] },
      }] }],
    })
    expect(events).toEqual([expect.objectContaining({
      platform: 'FACEBOOK', account_id: 'PAGE1', type: 'message', kind: 'MESSAGE', thread_key: 'PSID1',
      message: expect.objectContaining({ external_id: 'm.1', direction: 'IN', body: 'price?', reply_to_external_id: 'm.0',
        attachments: [{ type: 'image', url: 'https://cdn/x.jpg', name: undefined }] }),
    })])
  })

  it('an echo (sent by the Page) belongs to the customer it was sent to', () => {
    const [e] = parseWebhook({ object: 'instagram', entry: [{ id: 'IG1', messaging: [{
      sender: { id: 'IG1' }, recipient: { id: 'IGSID9' }, timestamp: 1760000000,
      message: { mid: 'm.2', text: 'Thanks!', is_echo: true },
    }] }] })
    expect(e).toMatchObject({ platform: 'INSTAGRAM', thread_key: 'IGSID9', message: { direction: 'OUT', body: 'Thanks!' } })
  })

  it('delivery and read receipts', () => {
    const events = parseWebhook({ object: 'page', entry: [{ id: 'P', messaging: [
      { sender: { id: 'U' }, recipient: { id: 'P' }, delivery: { mids: ['a', 'b'] } },
      { sender: { id: 'U' }, recipient: { id: 'P' }, read: { watermark: 1760000000000 } },
    ] }] })
    expect(events.filter((e) => e.type === 'status').map((e) => e.status?.external_id)).toEqual(['a', 'b'])
    expect(events.find((e) => e.type === 'read')).toMatchObject({ thread_key: 'U', read_until: '2025-10-09T08:53:20.000Z' })
  })

  it('Page comments and replies thread under the top comment; the Page own reply is outgoing', () => {
    const feed = (value: Record<string, unknown>) => ({ object: 'page', entry: [{ id: 'PAGE', changes: [{ field: 'feed', value }] }] })
    const [top] = parseWebhook(feed({ item: 'comment', verb: 'add', comment_id: 'P_1_c1', post_id: 'P_1', parent_id: 'P_1', message: 'price?', from: { id: 'U1', name: 'Rina' }, created_time: 1760000000 }))
    const [reply] = parseWebhook(feed({ item: 'comment', verb: 'add', comment_id: 'P_1_c2', post_id: 'P_1', parent_id: 'P_1_c1', message: '৳580', from: { id: 'PAGE', name: 'Shop' } }))
    const [ignored] = parseWebhook(feed({ item: 'comment', verb: 'remove', comment_id: 'x', post_id: 'P_1' }))
    expect(top).toMatchObject({ kind: 'COMMENT', thread_key: 'P_1_c1', customer: { external_id: 'U1', name: 'Rina' }, message: { direction: 'IN' } })
    expect(reply).toMatchObject({ thread_key: 'P_1_c1', customer: undefined, message: { direction: 'OUT', reply_to_external_id: 'P_1_c1' } })
    expect(ignored).toBeUndefined()
  })

  it('Instagram comments on a Reel', () => {
    const [c] = parseWebhook({ object: 'instagram', entry: [{ id: 'IG1', changes: [{ field: 'comments',
      value: { id: 'c9', text: 'link?', from: { id: 'U5', username: 'sara' }, media: { id: 'M1', media_product_type: 'REELS' } } }] }] })
    expect(c).toMatchObject({ platform: 'INSTAGRAM', kind: 'COMMENT', thread_key: 'c9', post: { id: 'M1', type: 'REELS' }, customer: { name: 'sara' } })
  })
})

describe('inbox webhooks: WhatsApp', () => {
  it('reads text, voice notes and statuses with the customer name', () => {
    const events = parseWebhook({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: '109', display_phone_number: '880170' },
      contacts: [{ wa_id: '8801711', profile: { name: 'Karim' } }],
      messages: [
        { from: '8801711', id: 'wamid.1', timestamp: '1760000000', type: 'text', text: { body: 'hi' } },
        { from: '8801711', id: 'wamid.2', timestamp: '1760000001', type: 'audio', audio: { id: '555', mime_type: 'audio/ogg' }, context: { id: 'wamid.0' } },
      ],
      statuses: [{ id: 'wamid.out', status: 'failed', errors: [{ code: 131047, title: 'Re-engagement message', error_data: { details: 'More than 24 hours' } }] }],
    } }] }] })
    expect(events[0]).toMatchObject({ platform: 'WHATSAPP', account_id: '109', thread_key: '8801711', customer: { name: 'Karim', phone: '8801711' }, message: { body: 'hi' } })
    expect(events[1].message).toMatchObject({ attachments: [{ type: 'audio', media_id: '555', mime: 'audio/ogg' }], reply_to_external_id: 'wamid.0' })
    expect(events[2]).toMatchObject({ type: 'status', status: { external_id: 'wamid.out', status: 'FAILED', error: 'More than 24 hours' } })
  })

  it('keeps the payload of a tapped quick-reply button (Confirm / Cancel under the order confirmation)', () => {
    const [e] = parseWebhook({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: '109' },
      messages: [{ from: '8801711', id: 'wamid.9', timestamp: '1760000000', type: 'button', context: { id: 'wamid.order' },
        button: { text: 'Confirm order', payload: `ffo:confirm:${'a'.repeat(40)}` } }],
    } }] }] })
    expect(e.message).toMatchObject({ body: 'Confirm order', button_payload: `ffo:confirm:${'a'.repeat(40)}`, reply_to_external_id: 'wamid.order' })
  })

  it('ignores what it does not know', () => {
    expect(parseWebhook({ object: 'user', entry: [{}] })).toEqual([])
    expect(parseWebhook(null)).toEqual([])
  })
})

describe('inbox webhooks: the ad or post a chat came from', () => {
  it('Messenger: a message sent from a click-to-Messenger ad carries the ad (title, photo, post, ad id)', () => {
    const [e] = parseWebhook({ object: 'page', entry: [{ id: 'PAGE1', messaging: [{
      sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, timestamp: 1760000000000,
      message: { mid: 'm.ad', text: 'Can I get more info on this?', referral: {
        source: 'ADS', type: 'OPEN_THREAD', ad_id: '6123', ref: 'moon',
        ads_context_data: { ad_title: 'Moon pendant ৳1250', photo_url: 'https://scontent.xx.fbcdn.net/ad.jpg', post_id: 'PAGE1_777', flow_id: 'f1' },
      } },
    }] }] })
    expect(e.message?.referral).toEqual({ source: 'AD', ad_id: '6123', ref: 'moon', title: 'Moon pendant ৳1250',
      photo_url: 'https://scontent.xx.fbcdn.net/ad.jpg', post_id: 'PAGE1_777' })
  })

  it('Messenger and Instagram: opening the chat from an ad or a Get Started postback, before writing, is its own event', () => {
    const events = parseWebhook({ object: 'instagram', entry: [{ id: 'IG1', messaging: [
      { sender: { id: 'IGSID1' }, recipient: { id: 'IG1' }, timestamp: 1760000000, referral: { source: 'ADS', type: 'OPEN_THREAD', ad_id: '99', ads_context_data: { ad_title: 'Silver ring' } } },
      { sender: { id: 'IGSID2' }, recipient: { id: 'IG1' }, timestamp: 1760000001, postback: { title: 'Get Started', payload: 'GET_STARTED', referral: { ref: 'eid-sale', source: 'SHORTLINK', type: 'OPEN_THREAD' } } },
      { sender: { id: 'IGSID3' }, recipient: { id: 'IG1' }, timestamp: 1760000002, postback: { title: 'Menu', payload: 'MENU' } },
    ] }] })
    expect(events).toEqual([
      { platform: 'INSTAGRAM', account_id: 'IG1', type: 'referral', thread_key: 'IGSID1', customer: { external_id: 'IGSID1' }, referral: { source: 'AD', ad_id: '99', title: 'Silver ring' } },
      { platform: 'INSTAGRAM', account_id: 'IG1', type: 'referral', thread_key: 'IGSID2', customer: { external_id: 'IGSID2' }, referral: { source: 'LINK', ref: 'eid-sale' } },
    ])
  })

  it('a Shops product, an echo and an empty referral', () => {
    expect(messengerReferral({ product: { id: '1234' } })).toEqual({ source: 'PRODUCT', product_id: '1234' })
    expect(messengerReferral({})).toBeUndefined()
    // No id, no title and a link that is not http(s): nothing worth keeping.
    expect(messengerReferral({ source: 'ADS', ads_context_data: { photo_url: 'javascript:alert(1)' } })).toBeUndefined()
    const [echo] = parseWebhook({ object: 'page', entry: [{ id: 'P', messaging: [{ sender: { id: 'P' }, recipient: { id: 'U' }, timestamp: 1,
      message: { mid: 'm.e', is_echo: true, text: 'hi', referral: { source: 'ADS', ad_id: '1' } } }] }] })
    expect(echo.message?.referral).toBeUndefined()
  })

  it('WhatsApp: a click-to-WhatsApp ad or post, and the partial referral that has only the link', () => {
    const [ad, post, partial] = parseWebhook({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: '109' },
      messages: [
        { from: '8801711', id: 'wamid.a', timestamp: '1760000000', type: 'text', text: { body: 'Price?' }, referral: {
          source_url: 'https://fb.me/3abc', source_id: '120208', source_type: 'ad', headline: 'Eid collection', body: 'Gold plated, free delivery',
          media_type: 'image', image_url: 'https://scontent.whatsapp.net/ad.jpg', ctwa_clid: 'ARAkLk' } },
        { from: '8801712', id: 'wamid.b', timestamp: '1760000001', type: 'text', text: { body: 'details' }, referral: { source_url: 'https://fb.me/post', source_id: '555', source_type: 'post', headline: 'New in' } },
        { from: '8801713', id: 'wamid.c', timestamp: '1760000002', type: 'text', text: { body: 'hello' }, referral: { source_url: 'https://fb.me/3abc' } },
      ],
    } }] }] })
    expect(ad.message?.referral).toEqual({ source: 'AD', ad_id: '120208', title: 'Eid collection', body: 'Gold plated, free delivery',
      photo_url: 'https://scontent.whatsapp.net/ad.jpg', source_url: 'https://fb.me/3abc', click_id: 'ARAkLk' })
    expect(post.message?.referral).toEqual({ source: 'POST', post_id: '555', title: 'New in', source_url: 'https://fb.me/post' })
    expect(partial.message?.referral).toEqual({ source: 'OTHER', source_url: 'https://fb.me/3abc' })
    expect(whatsappReferral({ source_type: 'ad', image_url: 'ftp://x' })).toBeUndefined()
  })
})

describe('inbox: signature and reply window', () => {
  it('accepts only bodies signed with the app secret', async () => {
    const body = '{"object":"page"}'
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('s3cret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const sig = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))), (b) => b.toString(16).padStart(2, '0')).join('')
    expect(await validSignature(body, `sha256=${sig}`, 's3cret')).toBe(true)
    expect(await validSignature(body + ' ', `sha256=${sig}`, 's3cret')).toBe(false)
    expect(await validSignature(body, `sha256=${sig}`, 'other')).toBe(false)
    expect(await validSignature(body, null, 's3cret')).toBe(false)
  })

  it('24-hour window and timestamps', () => {
    const now = Date.parse('2026-10-16T12:00:00Z')
    expect(insideReplyWindow('2026-10-16T00:00:00Z', now)).toBe(true)
    expect(insideReplyWindow('2026-10-15T11:00:00Z', now)).toBe(false)
    expect(insideReplyWindow(null, now)).toBe(false)
    expect(toIso(1760000000)).toBe(toIso(1760000000000))
  })
})

describe('inbox: sending', () => {
  const graph = (reply: Record<string, unknown> = {}) => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(reply), { status: 200 }))
    return { g: new InboxGraph('TOKEN', '', fetchFn as unknown as typeof fetch), fetchFn }
  }
  const call = (fetchFn: ReturnType<typeof graph>['fetchFn'], i = 0) => ({
    url: String(fetchFn.mock.calls[i][0]), body: JSON.parse(String(fetchFn.mock.calls[i][1]?.body ?? '{}')),
    auth: (fetchFn.mock.calls[i][1]?.headers as Record<string, string>).Authorization,
  })

  it('Messenger reply inside 24 hours; tagged as a human agent after', async () => {
    const { g, fetchFn } = graph({ message_id: 'm.out' })
    const r = await sendMessage(g, { platform: 'FACEBOOK', account_id: 'PAGE', kind: 'MESSAGE', to: 'PSID', inside_window: true }, { text: 'hello' })
    expect(r.external_id).toBe('m.out')
    expect(call(fetchFn)).toMatchObject({ body: { recipient: { id: 'PSID' }, messaging_type: 'RESPONSE', message: { text: 'hello' } }, auth: 'Bearer TOKEN' })
    expect(call(fetchFn).url).toContain('/PAGE/messages')
    expect(call(fetchFn).url).not.toContain('TOKEN')
    await sendMessage(g, { platform: 'FACEBOOK', account_id: 'PAGE', kind: 'MESSAGE', to: 'PSID', inside_window: false }, { text: 'late' })
    expect(call(fetchFn, 1).body).toMatchObject({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' })
  })

  it('Instagram is sent through its Page; comments are answered under the comment or privately', async () => {
    const { g, fetchFn } = graph({ id: 'c.out', message_id: 'm.x' })
    await sendMessage(g, { platform: 'INSTAGRAM', account_id: 'IG', page_id: 'PAGE', kind: 'MESSAGE', to: 'IGSID', inside_window: true }, { text: 'hi' })
    expect(call(fetchFn).url).toContain('/PAGE/messages')
    await sendMessage(g, { platform: 'INSTAGRAM', account_id: 'IG', page_id: 'PAGE', kind: 'COMMENT', to: 'c9', inside_window: false }, { text: 'DM sent' })
    expect(call(fetchFn, 1).url).toContain('/c9/replies')
    await sendMessage(g, { platform: 'FACEBOOK', account_id: 'PAGE', kind: 'COMMENT', to: 'P_1_c1', inside_window: false }, { text: 'check inbox' })
    expect(call(fetchFn, 2).url).toContain('/P_1_c1/comments')
    await sendMessage(g, { platform: 'FACEBOOK', account_id: 'PAGE', kind: 'COMMENT', to: 'P_1_c1', inside_window: false }, { text: 'price ৳580', private_reply: true })
    expect(call(fetchFn, 3).body).toMatchObject({ recipient: { comment_id: 'P_1_c1' }, messaging_type: 'RESPONSE' })
  })

  it('WhatsApp text replies quote the message; a product photo that cannot be had goes by link', async () => {
    const { g, fetchFn } = graph({ messages: [{ id: 'wamid.out' }] })
    const r = await sendMessage(g, { platform: 'WHATSAPP', account_id: '109', kind: 'MESSAGE', to: '8801711', inside_window: true },
      { text: 'ok', reply_to_external_id: 'wamid.1' })
    expect(r.external_id).toBe('wamid.out')
    expect(call(fetchFn).body).toMatchObject({ messaging_product: 'whatsapp', to: '8801711', type: 'text', context: { message_id: 'wamid.1' } })
    await sendMessage(g, { platform: 'WHATSAPP', account_id: '109', kind: 'MESSAGE', to: '8801711', inside_window: true },
      { text: 'Ring ৳299', image_url: 'https://shop/ring.jpg' })
    // The photo is fetched first (no token goes to the shop's server); it is not an image here, so the link is sent.
    expect(String(fetchFn.mock.calls[1][0])).toBe('https://shop/ring.jpg')
    expect((fetchFn.mock.calls[1][1]?.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(call(fetchFn, 2).body).toMatchObject({ type: 'image', image: { link: 'https://shop/ring.jpg', caption: 'Ring ৳299' } })
  })
})

describe('inbox: product photos reach the customer (8 Dec 2026: Meta refused Shopify photos sent by link)', () => {
  /** A JPEG whose bytes carry the link it came from, so an upload tells which photo it was. */
  const jpegOf = (url: string) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(url)])
  /**
   * A fake Meta and image server: photos (cdn.shopify.com, or a shop's own http link) come back as JPEG (or as
   * `photoType`) after `photoMs`; an upload's id names the photo it carried (att-black for …/black.png); a sent message
   * moves the clock on by `sendMs` (Date.now is the world's clock when `clock` is given).
   */
  const world = (opts: { photoType?: string; photoMs?: number; refuse?: (url: string, body: string) => boolean; clock?: { now: number }; sendMs?: number } = {}) => {
    let inFlight = 0
    const seen = { maxPhotosAtOnce: 0, photos: [] as string[] }
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('https://cdn.shopify.com/') || url.startsWith('http://shop.example/')) {
        seen.photos.push(url)
        seen.maxPhotosAtOnce = Math.max(seen.maxPhotosAtOnce, ++inFlight)
        if (opts.photoMs) await new Promise((r) => setTimeout(r, opts.photoMs))
        inFlight--
        return new Response(jpegOf(url), { status: 200, headers: { 'content-type': opts.photoType ?? 'image/jpeg' } })
      }
      const body = typeof init?.body === 'string' ? init.body : ''
      if (opts.refuse?.(url, body)) return new Response(JSON.stringify({ error: { code: 100, message: 'Upload attachment failure.' } }), { status: 400 })
      if (url.includes('/message_attachments') || url.includes('/media')) {
        const form = init?.body as FormData
        const file = (form.get('filedata') ?? form.get('file')) as Blob
        const from = new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()).slice(4))
        const id = `att-${from.split('/').pop()!.split(/[.?]/)[0]}`
        return new Response(JSON.stringify(url.includes('/media') ? { id } : { attachment_id: id }), { status: 200 })
      }
      if (opts.clock) opts.clock.now += opts.sendMs ?? 0
      // A photo sent by its link with is_reusable: Meta answers with the id it keeps the photo under.
      let linked: string | undefined
      try {
        const u = (JSON.parse(body) as { message?: { attachment?: { payload?: { url?: string; is_reusable?: boolean } } } }).message?.attachment?.payload
        if (u?.url && u.is_reusable) linked = `att-${u.url.split('/').pop()!.split(/[.?]/)[0]}`
      } catch { /* not JSON */ }
      return new Response(JSON.stringify({ message_id: `m.${fetchFn.mock.calls.length}`, messages: [{ id: `wamid.${fetchFn.mock.calls.length}` }], ...(linked ? { attachment_id: linked } : {}) }), { status: 200 })
    })
    return { g: new InboxGraph('TOKEN', '', fetchFn as unknown as typeof fetch), fetchFn, seen }
  }
  const calls = (fetchFn: ReturnType<typeof world>['fetchFn']) => fetchFn.mock.calls.map(([u, init]) => ({
    url: String(u), auth: (init?.headers as Record<string, string> | undefined)?.Authorization, body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body instanceof FormData ? 'form' : null,
  }))
  const messenger = { platform: 'FACEBOOK' as const, account_id: 'PAGE', kind: 'MESSAGE' as const, to: 'PSID', inside_window: true }
  const whatsapp = { platform: 'WHATSAPP' as const, account_id: '109', kind: 'MESSAGE' as const, to: '8801711', inside_window: true }

  it('a Shopify photo goes as a JPEG at most 1080 px wide; a drawn placeholder or a plain http link does not go at all', () => {
    expect(sendablePhoto('https://cdn.shopify.com/s/files/1/clover.png?v=1700000000')).toBe('https://cdn.shopify.com/s/files/1/clover.png?v=1700000000&width=1080&format=jpg')
    expect(sendablePhoto('https://sonar.example/cdn/shop/files/clover.png?width=600')).toBe('https://sonar.example/cdn/shop/files/clover.png?width=600&format=jpg')
    expect(sendablePhoto('https://img.example.com/ring.jpg')).toBe('https://img.example.com/ring.jpg')
    expect(sendablePhoto("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E")).toBeNull()
    expect(sendablePhoto('http://img.example.com/ring.jpg')).toBeNull()
    expect(sendablePhoto(null)).toBeNull()
    // Fetched by us to upload: a shop's plain-http photo too (Meta gets the bytes, never that link); a drawing never.
    expect(photoSource('http://shop.example/wp-content/uploads/ring.jpg')).toBe('http://shop.example/wp-content/uploads/ring.jpg')
    expect(photoSource('https://cdn.shopify.com/s/files/1/clover.png')).toBe('https://cdn.shopify.com/s/files/1/clover.png?width=1080&format=jpg')
    expect(photoSource("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E")).toBeNull()
  })

  it('Messenger: the photo is fetched without the token and uploaded as a file, then its words follow', async () => {
    const { g, fetchFn } = world()
    const r = await sendMessage(g, messenger, { image_url: 'https://cdn.shopify.com/s/files/1/clover.png?v=1', text: 'Four Leaf Clover Bracelet\nDam ৳409' })
    const c = calls(fetchFn)
    expect(c[0]).toMatchObject({ url: 'https://cdn.shopify.com/s/files/1/clover.png?v=1&width=1080&format=jpg', auth: undefined })
    expect(c[1]).toMatchObject({ body: 'form', auth: 'Bearer TOKEN' })
    expect(c[1].url).toContain('/PAGE/message_attachments')
    expect(c[2].body).toMatchObject({ recipient: { id: 'PSID' }, message: { attachment: { type: 'image', payload: { attachment_id: 'att-clover' } } } })
    expect(c[3].body).toMatchObject({ message: { text: 'Four Leaf Clover Bracelet\nDam ৳409' } })
    // The inbox keeps the photo's own link.
    expect(r.attachments).toEqual([{ type: 'image', url: 'https://cdn.shopify.com/s/files/1/clover.png?v=1' }])
  })

  it('a photo the shop serves as WebP is not uploaded (Messenger and WhatsApp do not take it): the link is tried instead', async () => {
    const { g, fetchFn } = world({ photoType: 'image/webp' })
    await sendMessage(g, messenger, { image_url: 'https://cdn.shopify.com/s/files/1/clover.png', text: 'Clover' })
    const c = calls(fetchFn)
    expect(c.some((x) => x.url.includes('message_attachments'))).toBe(false)
    expect(c[1].body).toMatchObject({ message: { attachment: { type: 'image', payload: { url: 'https://cdn.shopify.com/s/files/1/clover.png?width=1080&format=jpg' } } } })
  })

  it('WhatsApp: the photo is uploaded as media and sent with its name and price as the caption', async () => {
    const { g, fetchFn } = world()
    await sendMessage(g, whatsapp, { image_url: 'https://cdn.shopify.com/s/files/1/clover.png', text: 'Clover\nDam ৳409' })
    const c = calls(fetchFn)
    expect(c[1].url).toContain('/109/media')
    expect(c[2].body).toMatchObject({ type: 'image', image: { id: 'att-clover', caption: 'Clover\nDam ৳409' } })
  })

  const cards = [
    { title: 'Four Leaf Clover Bracelet Black', subtitle: 'Dam ৳409', image_url: 'https://cdn.shopify.com/s/files/1/black.png', url: 'https://sonar.example/products/black' },
    { title: 'Four Leaf Clover Bracelet Silver', subtitle: 'Dam ৳339', image_url: 'https://cdn.shopify.com/s/files/1/silver.png', url: null },
  ]
  const cardsText = ['Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black', 'Four Leaf Clover Bracelet Silver\nDam ৳339']

  /** What reached the customer, in order: each photo by its id (or "link:<name>" when sent by its link), each text by its words. */
  const delivered = (fetchFn: ReturnType<typeof world>['fetchFn']) => calls(fetchFn).filter((x) => /\/messages$/.test(x.url)).map((x) =>
    x.body.message?.attachment?.payload?.attachment_id ?? x.body.image?.id
      ?? (x.body.message?.attachment?.type === 'image' && x.body.message.attachment.payload?.url ? `link:${String(x.body.message.attachment.payload.url).split('/').pop()!.split(/[.?]/)[0]}` : undefined)
      ?? x.body.message?.attachment?.type ?? x.body.message?.text ?? x.body.text?.body ?? x.body.image?.link)

  it('products go one by one: each photo with its name, price and link (the owner\'s way)', async () => {
    const { g, fetchFn, seen } = world()
    const sent = await sendCards(g, messenger, cards, 'Dekhun')
    expect(delivered(fetchFn)).toEqual(['link:black', 'Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black', 'link:silver', 'Four Leaf Clover Bracelet Silver\nDam ৳339'])
    // Messenger fetches the photo from its link: the server downloads and uploads nothing (14 Dec 2026).
    expect(seen.photos).toEqual([])
    expect(calls(fetchFn).some((x) => x.url.includes('message_attachments'))).toBe(false)
    // The inbox records each message the customer got (the photo, then its words), so a reply to either is understood;
    // the photo keeps the product's own picture.
    expect(sent.map((s) => s.body)).toEqual(['', 'Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black', '', 'Four Leaf Clover Bracelet Silver\nDam ৳339'])
    expect(sent[0].attachments).toEqual([{ type: 'image', url: 'https://cdn.shopify.com/s/files/1/black.png' }])
    // Each record carries its own Meta message id (the photo's, then its words').
    expect(new Set(sent.map((s) => s.external_id)).size).toBe(4)
  })

  it('each photo\'s record says which product it shows, and its main feature goes with the name and price', async () => {
    const { g, fetchFn } = world()
    const sent = await sendCards(g, messenger, [{ ...cards[1], product_id: 'p-silver', feature: 'Gold plated stainless steel · Tarnish free' }], 'Dekhun')
    expect(sent[0].attachments).toEqual([{ type: 'image', url: 'https://cdn.shopify.com/s/files/1/silver.png', product_id: 'p-silver', name: 'Four Leaf Clover Bracelet Silver' }])
    expect(delivered(fetchFn)).toEqual(['link:silver', 'Four Leaf Clover Bracelet Silver\nDam ৳339\nGold plated stainless steel · Tarnish free'])
    // WhatsApp: one message, the photo with its words as the caption.
    const wa = world()
    const one = await sendCards(wa.g, whatsapp, [{ ...cards[1], product_id: 'p-silver' }], 'View')
    expect(one).toHaveLength(1)
    expect(one[0]).toMatchObject({ body: 'Four Leaf Clover Bracelet Silver\nDam ৳339', attachments: [{ type: 'image', product_id: 'p-silver' }] })
  })

  it('WhatsApp: the photos are fetched and uploaded side by side, four at a time, and still reach the customer in order', async () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => ({ title: `Ring ${k}`, subtitle: 'Dam ৳500', image_url: `https://cdn.shopify.com/s/files/1/${k}.png`, url: null }))
    const { g, fetchFn, seen } = world({ photoMs: 30 })
    const started = Date.now()
    await sendCards(g, whatsapp, many, 'View')
    expect(seen.maxPhotosAtOnce).toBe(4)
    expect(Date.now() - started).toBeLessThan(6 * 30)
    expect(delivered(fetchFn)).toEqual(many.map((c) => `att-${c.title.slice(-1)}`))
  })

  it('out of time: the products not sent yet go as one text message with every name and price, so the answer ends in time', async () => {
    const clock = { now: 1_000 }
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock.now)
    try {
      const three = [...cards, { title: 'Moon Ring', subtitle: 'Dam ৳1,250', image_url: 'https://cdn.shopify.com/s/files/1/moon.png', url: null }]
      // Each message takes a second; the deadline falls after the second product.
      const { g, fetchFn } = world({ clock, sendMs: 1_000 })
      const sent = await sendCards(g, messenger, three, 'Dekhun', { deadline: 3_500 })
      expect(delivered(fetchFn)).toEqual(['link:black', 'Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black',
        'link:silver', 'Four Leaf Clover Bracelet Silver\nDam ৳339', 'Moon Ring\nDam ৳1,250'])
      // The photo and its words for the first two, then one text message.
      expect(sent).toHaveLength(5)

      // Already late: no photo is fetched at all, every product in one message.
      const late = world({ clock })
      await sendCards(late.g, messenger, three, 'Dekhun', { deadline: clock.now - 1 })
      expect(late.seen.photos).toEqual([])
      expect(delivered(late.fetchFn)).toEqual(['Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black\n\nFour Leaf Clover Bracelet Silver\nDam ৳339\n\nMoon Ring\nDam ৳1,250'])
    } finally {
      spy.mockRestore()
    }
  })

  // One server call may only run so long and make so many requests: a few products go now, the rest in the next call.
  it('a batch: at most so many go now, only their photos are fetched, and the ones left come back for the next call', async () => {
    const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => ({ product_id: `p-${k}`, title: `Ring ${k}`, subtitle: 'Dam ৳500', image_url: `https://cdn.shopify.com/s/files/1/${k}.png`, url: null }))
    const { g, fetchFn, seen } = world()
    const recorded: string[] = []
    const first = await sendCardsBatch(g, messenger, seven, 'Dekhun', { max: 3, onSent: async (r) => { await new Promise((x) => setTimeout(x, 5)); recorded.push(r.body || r.external_id!) } })
    expect(seen.photos).toEqual([])
    expect(delivered(fetchFn)).toEqual(['link:a', 'Ring a\nDam ৳500', 'link:b', 'Ring b\nDam ৳500', 'link:c', 'Ring c\nDam ৳500'])
    expect(first.rest.map((c) => c.title)).toEqual(['Ring d', 'Ring e', 'Ring f', 'Ring g'])
    // Each message was handed over as it went, in order (the photo, then its words), and all before the call ended.
    expect(first.sent).toHaveLength(6)
    expect(recorded).toEqual(first.sent.map((r) => r.body || r.external_id))
    // The next call takes the rest; nothing left after it.
    const next = await sendCardsBatch(g, messenger, first.rest, 'Dekhun', { max: 5 })
    expect(next.rest).toEqual([])
    expect(delivered(fetchFn).filter((x) => String(x).startsWith('link:'))).toHaveLength(7)
    // No room at all in a call: nothing is fetched or sent, everything comes back.
    const none = world()
    const zero = await sendCardsBatch(none.g, messenger, seven, 'Dekhun', { max: 0 })
    expect(none.fetchFn).not.toHaveBeenCalled()
    expect(zero).toEqual({ sent: [], rest: seven })
    // Asked after each product whether the next may go: "no" (the customer wrote again) stops the batch there.
    clearPhotoCache()
    const asked = world()
    let goes = 0
    const cutOff = await sendCardsBatch(asked.g, messenger, seven, 'Dekhun', { max: 5, next: async () => ++goes < 2 })
    expect(goes).toBe(2)
    expect(delivered(asked.fetchFn)).toEqual(['link:a', 'Ring a\nDam ৳500', 'link:b', 'Ring b\nDam ৳500'])
    expect(cutOff.stopped).toBe(true)
    expect(cutOff.rest.map((c) => c.title)).toEqual(['Ring c', 'Ring d', 'Ring e', 'Ring f', 'Ring g'])
    // "Yes" every time: the whole batch goes, asked once per product, and nothing says it was stopped.
    const through = world()
    let ticks = 0
    const whole = await sendCardsBatch(through.g, messenger, seven.slice(0, 2), 'Dekhun', { next: async () => { ticks++; return true } })
    expect(ticks).toBe(2)
    expect(whole.rest).toEqual([])
    expect(whole.stopped).toBeUndefined()
    // Where no later call can take them, they go as one text.
    const text = world()
    await sendCardsAsText(text.g, messenger, seven.slice(0, 2))
    expect(delivered(text.fetchFn)).toEqual(['Ring a\nDam ৳500\n\nRing b\nDam ৳500'])
    expect(await sendCardsAsText(text.g, messenger, [])).toEqual([])
  })

  it('WhatsApp: a photo that hangs is not waited for past the deadline', async () => {
    const { g, fetchFn } = world({ photoMs: 400 })
    const started = Date.now()
    await sendCards(g, whatsapp, [cards[1]], 'View', { deadline: Date.now() + 60 })
    expect(Date.now() - started).toBeLessThan(350)
    expect(delivered(fetchFn)).toEqual(['Four Leaf Clover Bracelet Silver\nDam ৳339'])
  })

  it('startPool gives each item its own result as soon as it is ready, at most so many at a time; none started past the deadline', async () => {
    let running = 0
    let most = 0
    const order: number[] = []
    // (The slowest takes long enough that a busy machine cannot let it overtake the others.)
    const pool = startPool([150, 5, 20, 1], 2, async (n) => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, n))
      running--
      if (n === 5) throw new Error('refused')
      return n * 10
    })
    pool.forEach((p, i) => void p.then(() => order.push(i)))
    expect(await Promise.all(pool)).toEqual([1500, null, 200, 10])
    expect(most).toBe(2)
    // The second and fourth were ready before the first: nobody waits for the slowest.
    expect(order.indexOf(1)).toBeLessThan(order.indexOf(0))
    expect(order.indexOf(3)).toBeLessThan(order.indexOf(0))
    const fn = vi.fn(async (n: number) => n)
    expect(await Promise.all(startPool([1, 2], 1, fn, Date.now() - 1))).toEqual([null, null])
    expect(fn).not.toHaveBeenCalled()
  })

  it('WhatsApp: each product goes as soon as its own photo is uploaded: the first is sent while the others still upload', async () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((k) => ({ title: `Ring ${k}`, subtitle: 'Dam ৳500', image_url: `https://cdn.shopify.com/s/files/1/${k}.png`, url: null }))
    const { g, fetchFn } = world({ photoMs: 40 })
    const events: string[] = []
    const real = fetchFn.getMockImplementation()!
    fetchFn.mockImplementation(async (input, init) => {
      const r = await real(input, init)
      const url = String(input)
      if (url.startsWith('https://cdn.shopify.com/')) events.push(`photo ${url.split('/').pop()!.split('.')[0]} fetched`)
      if (/\/messages$/.test(url) && typeof init?.body === 'string' && init.body.includes('"image"')) events.push(`photo ${JSON.parse(init.body).image.id.slice(4)} sent`)
      return r
    })
    await sendCards(g, whatsapp, five, 'View')
    expect(delivered(fetchFn)).toEqual(five.map((c) => `att-${c.title.slice(-1)}`))
    // The fifth photo is fetched only after one of the first four (four at a time); the first product did not wait for it.
    expect(events.indexOf('photo a sent')).toBeLessThan(events.indexOf('photo e fetched'))
  })

  it('a shop\'s plain-http photo (WooCommerce) is uploaded as a file; Meta never gets that link, not even on a card', async () => {
    const http = { title: 'Silk Scarf', subtitle: 'Dam ৳650', image_url: 'http://shop.example/wp-content/uploads/scarf.jpg', url: null }
    const ok = world()
    await sendCards(ok.g, messenger, [http], 'Dekhun')
    expect(delivered(ok.fetchFn)).toEqual(['att-scarf', 'Silk Scarf\nDam ৳650'])
    const refused = world({ refuse: (url) => url.includes('message_attachments') })
    await sendCards(refused.g, messenger, [http], 'Dekhun')
    const template = calls(refused.fetchFn).find((x) => x.body?.message?.attachment?.type === 'template')
    expect(template?.body.message.attachment.payload.elements[0].image_url).toBeUndefined()
  })

  it('WhatsApp: each photo uploaded, then sent by its id with the name and price under it; refused, the link goes once, not fetched again', async () => {
    const ok = world()
    await sendCards(ok.g, whatsapp, cards, 'View')
    expect(delivered(ok.fetchFn)).toEqual(['att-black', 'att-silver'])
    expect(calls(ok.fetchFn).filter((x) => /\/messages$/.test(x.url)).map((x) => x.body.image.caption)).toEqual([cardsText[0], cardsText[1]])
    const refused = world({ refuse: (url) => url.includes('/media') })
    await sendCards(refused.g, whatsapp, [cards[1]], 'View')
    expect(refused.seen.photos).toHaveLength(1)
    expect(calls(refused.fetchFn).at(-1)?.body).toMatchObject({ type: 'image', image: { link: 'https://cdn.shopify.com/s/files/1/silver.png?width=1080&format=jpg', caption: cardsText[1] } })
  })

  it('a photo that cannot be uploaded at all: Messenger gets a card with the photo\'s link; refused too, the words go as text', async () => {
    const card = world({ refuse: (url, body) => url.includes('message_attachments') || (url.endsWith('/messages') && body.includes('"type":"image"')) })
    await sendCards(card.g, messenger, [cards[0]], 'Dekhun')
    const template = calls(card.fetchFn).find((x) => x.body && typeof x.body === 'object' && x.body.message?.attachment?.type === 'template')
    expect(template?.body.message.attachment.payload.elements).toEqual([{ title: 'Four Leaf Clover Bracelet Black', subtitle: 'Dam ৳409',
      image_url: 'https://cdn.shopify.com/s/files/1/black.png?width=1080&format=jpg', default_action: { type: 'web_url', url: 'https://sonar.example/products/black' },
      buttons: [{ type: 'web_url', url: 'https://sonar.example/products/black', title: 'Dekhun' }] }])

    const text = world({ refuse: (url, body) => url.includes('message_attachments') || (url.endsWith('/messages') && /"type":"(image|template)"/.test(body)) })
    const sent = await sendCards(text.g, messenger, [cards[0]], 'Dekhun')
    expect(sent).toHaveLength(1)
    expect(calls(text.fetchFn).at(-1)?.body).toMatchObject({ message: { text: 'Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black' } })
  })

  it('the owner\'s live chat, 14 Dec 2026: the product\'s own photo goes by its JPEG link, then its words, never a card, and nothing is uploaded', async () => {
    const { g, fetchFn } = world({ refuse: (url) => url.includes('message_attachments') })
    const sent = await sendCards(g, messenger, [{ ...cards[0], product_id: 'p-black' }], 'Dekhun')
    const out = calls(fetchFn).filter((x) => /\/messages$/.test(x.url)).map((x) => x.body.message)
    expect(out).toEqual([
      { attachment: { type: 'image', payload: { url: 'https://cdn.shopify.com/s/files/1/black.png?width=1080&format=jpg', is_reusable: true } } },
      { text: 'Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black' },
    ])
    expect(calls(fetchFn).some((x) => x.body && typeof x.body === 'object' && x.body.message?.attachment?.type === 'template')).toBe(false)
    expect(sent.map((s) => s.body)).toEqual(['', 'Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black'])
    expect(sent[0].attachments[0]).toMatchObject({ type: 'image', product_id: 'p-black' })
    expect(calls(fetchFn).some((x) => x.url.includes('message_attachments'))).toBe(false)
  })

  it('a photo Meta keeps for the Page (its id from the first send) goes by that id to the next customer; another Page sends its own link', async () => {
    const { g, fetchFn, seen } = world()
    await sendCards(g, messenger, [cards[0]], 'Dekhun')
    await sendCards(g, { ...messenger, to: 'PSID-2' }, [cards[0]], 'Dekhun')
    const photos = () => delivered(fetchFn).filter((x) => x === 'link:black' || x === 'att-black')
    expect(photos()).toEqual(['link:black', 'att-black'])
    await sendCards(g, { ...messenger, account_id: 'PAGE-2' }, [cards[0]], 'Dekhun')
    expect(photos()).toEqual(['link:black', 'att-black', 'link:black'])
    expect(seen.photos).toEqual([])
  })

  it('Meta refuses a photo by its link: it is uploaded and sent by its id, the reason is reported, and that Page uploads the next ones directly', async () => {
    const { g, fetchFn, seen } = world({ refuse: (url, body) => url.endsWith('/messages') && body.includes('"url"') })
    const issues: string[] = []
    const out = await sendCardsBatch(g, messenger, cards, 'Dekhun', { onIssue: (why) => { issues.push(why) } })
    // The refused try by link, then the uploaded photo and its words, then the second product uploaded directly.
    expect(delivered(fetchFn)).toEqual(['link:black', 'att-black', 'Four Leaf Clover Bracelet Black\nDam ৳409\nhttps://sonar.example/products/black', 'att-silver', 'Four Leaf Clover Bracelet Silver\nDam ৳339'])
    // One refused link only: the second product did not try its link again.
    expect(calls(fetchFn).filter((x) => /\/messages$/.test(x.url) && JSON.stringify(x.body).includes('"url"'))).toHaveLength(1)
    expect(seen.photos).toHaveLength(2)
    expect(out.sent).toHaveLength(4)
    expect(issues).toEqual(['Four Leaf Clover Bracelet Black: sending the photo by its link: code 100, HTTP 400, Upload attachment failure.'])
  })

  it('every way a photo can fail is reported with its cause: the photo server, the upload, the card', async () => {
    const issues: string[] = []
    // The link refused, the photo server answering 403, the card refused too: the words go, and each step says why.
    const { g } = world({ photoType: 'text/html', refuse: (url, body) => url.endsWith('/messages') && /"url"|"template"/.test(body) })
    await sendCardsBatch(g, messenger, [cards[0]], 'Dekhun', { onIssue: (why) => { issues.push(why) } })
    expect(issues).toEqual([
      'Four Leaf Clover Bracelet Black: sending the photo by its link: code 100, HTTP 400, Upload attachment failure.',
      'Four Leaf Clover Bracelet Black: the photo server sent text/html',
      'Four Leaf Clover Bracelet Black: the card was refused too: code 100, HTTP 400, Upload attachment failure.',
      'Four Leaf Clover Bracelet Black: sent as words only',
    ])
    // A Page Meta has stopped (on hold): nothing else is tried, the refusal goes up to the caller.
    const held = new InboxGraph('T', '', vi.fn(async () => new Response(JSON.stringify({ error: { code: 10, error_subcode: 1893063, message: 'You are temporarily restricted' } }), { status: 400 })) as unknown as typeof fetch)
    await expect(sendCardsBatch(held, messenger, [cards[0]], 'Dekhun')).rejects.toThrow()
  })

  it('Meta errors come back in plain words', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ error: { code: 10, error_subcode: 2018278, message: 'outside window' } }), { status: 400 }))
    const g = new InboxGraph('T', '', fetchFn as unknown as typeof fetch)
    await expect(sendMessage(g, { platform: 'FACEBOOK', account_id: 'P', kind: 'MESSAGE', to: 'U', inside_window: true }, { text: 'x' }))
      .rejects.toThrow(/24 hours/)
  })
})

describe('inbox: comment actions and posts', () => {
  const graph = (reply: Record<string, unknown> = { success: true }) => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(reply), { status: 200 }))
    return { g: new InboxGraph('TOKEN', '', fetchFn as unknown as typeof fetch), fetchFn }
  }
  const call = (fetchFn: ReturnType<typeof graph>['fetchFn'], i = 0) => ({
    url: String(fetchFn.mock.calls[i][0]), method: fetchFn.mock.calls[i][1]?.method ?? 'GET',
    body: JSON.parse(String(fetchFn.mock.calls[i][1]?.body ?? '{}')),
  })

  it('likes, hides and deletes Facebook comments; hides Instagram ones but cannot like them', async () => {
    const { g, fetchFn } = graph()
    await commentAction(g, 'FACEBOOK', 'P_1_c1', 'like')
    expect(call(fetchFn)).toMatchObject({ method: 'POST' })
    expect(call(fetchFn).url).toContain('/P_1_c1/likes')
    await commentAction(g, 'FACEBOOK', 'P_1_c1', 'hide')
    expect(call(fetchFn, 1)).toMatchObject({ method: 'POST', body: { is_hidden: true } })
    await commentAction(g, 'FACEBOOK', 'P_1_c1', 'delete')
    expect(call(fetchFn, 2).method).toBe('DELETE')
    await commentAction(g, 'INSTAGRAM', '1789', 'unhide')
    expect(call(fetchFn, 3).url).toContain('/1789?hide=false')
    await expect(commentAction(g, 'INSTAGRAM', '1789', 'like')).rejects.toThrow(/Instagram does not let apps like/)
  })

  it('reads a Facebook post and an Instagram Reel', async () => {
    const fb = graph({ message: 'Magnetic earrings', full_picture: 'https://x/a.jpg', permalink_url: 'https://fb/p', created_time: '2026-09-24T10:00:00+0000',
      shares: { count: 95 }, reactions: { summary: { total_count: 492 } }, comments: { summary: { total_count: 47 } } })
    expect(await fetchPost(fb.g, 'FACEBOOK', 'P_1')).toMatchObject({ caption: 'Magnetic earrings', likes: 492, shares: 95, comments: 47, image_url: 'https://x/a.jpg' })
    expect(call(fb.fetchFn).url).toContain('reactions.summary')
    const ig = graph({ caption: 'Gothic drop', media_type: 'VIDEO', thumbnail_url: 'https://x/t.jpg', media_url: 'https://x/v.mp4', media_product_type: 'REELS', like_count: 12 })
    expect(await fetchPost(ig.g, 'INSTAGRAM', '1790')).toMatchObject({ image_url: 'https://x/t.jpg', media_type: 'REELS', likes: 12 })
  })
})

describe('inbox: private messages to a comment', () => {
  it('explains Meta\'s one-private-message rule instead of its own wording', () => {
    const once = privateReplyError(new Error('Meta: (#-1) The comment you are trying to reply to, already has a reply.'))
    expect((once as Error).message).toMatch(/one private message per comment/)
    const old = privateReplyError(new Error('Meta: (#10) This message is sent outside of allowed window.'))
    expect((old as Error).message).toMatch(/within 7 days/)
    const other = new Error('Meta: (#100) something else')
    expect(privateReplyError(other)).toBe(other)
  })
})
