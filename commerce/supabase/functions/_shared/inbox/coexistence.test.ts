// WhatsApp Business app numbers kept on the app (coexistence): the webhooks Meta adds for them.
import { describe, expect, it } from 'vitest'
import { parseAccountUpdates, parseWebhook } from './parse.ts'

const BUSINESS = '8801351531188'
const PHONE_ID = '106540352242922'
const wa = (field: string, value: Record<string, unknown>) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '1470363557475165', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { display_phone_number: BUSINESS, phone_number_id: PHONE_ID }, ...value } }] }],
})

describe('smb_message_echoes', () => {
  it('stores what the team sent from the phone app as our own message in the customer\'s chat', () => {
    const events = parseWebhook(wa('smb_message_echoes', {
      message_echoes: [{ from: BUSINESS, to: '8801712345678', id: 'wamid.ECHO1', timestamp: '1700255121', type: 'text', text: { body: 'Apnar order ready' } }],
    }))
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      platform: 'WHATSAPP', account_id: PHONE_ID, type: 'message', kind: 'MESSAGE', thread_key: '8801712345678',
      customer: { external_id: '8801712345678', phone: '8801712345678' },
      message: { external_id: 'wamid.ECHO1', direction: 'OUT', body: 'Apnar order ready', sender_name: 'WhatsApp Business app' },
    })
    expect(events[0].history).toBeUndefined()
  })

  it('keeps a photo sent from the app as a WhatsApp media attachment', () => {
    const [e] = parseWebhook(wa('smb_message_echoes', {
      message_echoes: [{ from: BUSINESS, to: '8801712345678', id: 'wamid.ECHO2', timestamp: '1700255121', type: 'image',
        image: { caption: 'Moon Ring', mime_type: 'image/jpeg', id: '24230790383178626' } }],
    }))
    expect(e.message).toMatchObject({ direction: 'OUT', body: 'Moon Ring', attachments: [{ type: 'image', media_id: '24230790383178626', mime: 'image/jpeg' }] })
  })

  it('uses the customer\'s WhatsApp user id when Meta leaves the number out', () => {
    const [e] = parseWebhook(wa('smb_message_echoes', {
      message_echoes: [{ from: BUSINESS, to_user_id: 'BD.123abc', id: 'wamid.ECHO3', timestamp: '1700255121', type: 'text', text: { body: 'hi' } }],
    }))
    expect(e.thread_key).toBe('BD.123abc')
    expect(e.customer).toEqual({ external_id: 'BD.123abc' })
  })
})

describe('history', () => {
  const body = wa('history', {
    history: [{
      metadata: { phase: 0, chunk_order: 1, progress: 55 },
      threads: [
        { id: '8801712345678', messages: [
          { from: BUSINESS, id: 'wamid.H1', timestamp: '1739230955', type: 'text', text: { body: 'Ji, ache' }, history_context: { status: 'read' } },
          { from: BUSINESS, id: 'wamid.H2', timestamp: '1739230970', type: 'media_placeholder', history_context: { status: 'played' } },
          { from: '8801712345678', id: 'wamid.H3', timestamp: '1739230980', type: 'text', text: { body: 'Thanks!' }, history_context: { status: 'read' } },
        ] },
        { id: '8801812345678', messages: [{ from: BUSINESS, id: 'wamid.H4', timestamp: '1739230990', type: 'text', text: { body: 'Order confirm' } }] },
      ],
    }],
  })

  it('stores both sides of each chat, marked as history so nothing answers it', () => {
    const events = parseWebhook(body)
    expect(events.map((e) => [e.thread_key, e.message?.direction, e.message?.external_id])).toEqual([
      ['8801712345678', 'OUT', 'wamid.H1'],
      ['8801712345678', 'OUT', 'wamid.H2'],
      ['8801712345678', 'IN', 'wamid.H3'],
      ['8801812345678', 'OUT', 'wamid.H4'],
    ])
    expect(events.every((e) => e.history === true)).toBe(true)
    expect(events[2].message?.created_at).toBe(new Date(1739230980 * 1000).toISOString())
  })

  it('says a photo from the app history was there, without inventing its contents', () => {
    const e = parseWebhook(body)[1]
    expect(e.message).toMatchObject({ body: 'Photo or file sent on the WhatsApp Business app', attachments: [] })
  })

  it('fills in a photo that arrives later in the history with the same id', () => {
    const [e] = parseWebhook(wa('history', {
      message_echoes: [{ from: BUSINESS, to: '8801712345678', id: 'wamid.H2', timestamp: '1738796547', type: 'image',
        image: { caption: 'Black Prince', mime_type: 'image/jpeg', id: '24230790383178626' } }],
    }))
    expect(e).toMatchObject({ history: true, thread_key: '8801712345678', message: { external_id: 'wamid.H2', direction: 'OUT', attachments: [{ media_id: '24230790383178626' }] } })
  })

  it('reads nothing from a history the business declined to share', () => {
    expect(parseWebhook(wa('history', { history: [{ errors: [{ code: 2593109, title: 'History sync is turned off by the business from the WhatsApp Business App' }] }] }))).toEqual([])
  })
})

describe('smb_app_state_sync', () => {
  it('gives each contact\'s name, and ignores removed ones', () => {
    const events = parseWebhook(wa('smb_app_state_sync', {
      state_sync: [
        { type: 'contact', contact: { full_name: 'Rima Akter', first_name: 'Rima', phone_number: '8801712345678' }, action: 'add', metadata: { timestamp: '1738346006' } },
        { type: 'contact', contact: { phone_number: '8801812345678' }, action: 'remove', metadata: { timestamp: '1738346006' } },
      ],
    }))
    expect(events).toEqual([{ platform: 'WHATSAPP', account_id: PHONE_ID, type: 'contact', thread_key: '8801712345678',
      customer: { external_id: '8801712345678', phone: '8801712345678', name: 'Rima Akter' } }])
  })
})

describe('account_update', () => {
  it('names the account and the change (a number disconnected from Fullfilio)', () => {
    const body = { object: 'whatsapp_business_account', entry: [{ id: '1470363557475165', changes: [{ field: 'account_update',
      value: { event: 'PARTNER_REMOVED', disconnection_info: { reason: 'Disconnected in the WhatsApp Business app' } } }] }] }
    expect(parseAccountUpdates(body)).toEqual([{ waba_id: '1470363557475165', event: 'PARTNER_REMOVED', detail: 'Disconnected in the WhatsApp Business app' }])
    expect(parseWebhook(body)).toEqual([])
  })

  it('still reads ordinary customer messages as before', () => {
    const events = parseWebhook(wa('messages', {
      contacts: [{ profile: { name: 'Rima' }, wa_id: '8801712345678' }],
      messages: [{ from: '8801712345678', id: 'wamid.IN1', timestamp: '1700255121', type: 'text', text: { body: 'price koto?' } }],
    }))
    expect(events[0]).toMatchObject({ thread_key: '8801712345678', message: { direction: 'IN', body: 'price koto?' } })
    expect(events[0].history).toBeUndefined()
  })
})
