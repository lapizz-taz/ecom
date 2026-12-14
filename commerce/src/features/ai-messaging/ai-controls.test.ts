import { describe, expect, it } from 'vitest'
import type { AiSettingsView } from '@/services/ai-assistant'
import type { CommentSettingsView } from '@/services/comment-replies'
import { aiStatus, carouselTip } from './ai-controls'

const view = (enabled: boolean, channels: Array<{ on: boolean; live: boolean }>, ready = true) => ({
  settings: { enabled, channel_ids: [] }, platform: { ready, enabled: ready, has_key: ready, model: 'x' },
  channels: channels.map((c, i) => ({ id: String(i), platform: 'FACEBOOK', name: `Page ${i}`, username: null, status: 'OK', block: null, ...c })),
}) as unknown as AiSettingsView
const comments = (pub: boolean, priv: boolean) => ({ settings: { public: { on: pub }, private: { on: priv }, removal: { on: true } } }) as unknown as CommentSettingsView

describe('what Fullfilio AI is doing now (the line beside its switches)', () => {
  it('chats and comments, chats only, comments only, off', () => {
    expect(aiStatus(view(true, [{ on: true, live: true }, { on: true, live: true }]), comments(true, false))).toEqual({ on: true, text: 'Answering chats on 2 channels, and comments' })
    expect(aiStatus(view(true, [{ on: true, live: true }]), comments(false, false))).toEqual({ on: true, text: 'Answering chats on 1 channel' })
    expect(aiStatus(view(false, [{ on: false, live: false }]), comments(false, true))).toEqual({ on: true, text: 'Answering comments only' })
    expect(aiStatus(view(false, []), null)).toEqual({ on: false, text: 'Off: your team answers everything' })
  })

  it('on with no channel chosen is said plainly, and so is an AI that Fullfilio has not switched on yet', () => {
    expect(aiStatus(view(true, [{ on: false, live: false }]), null)).toEqual({ on: false, text: 'On, but no channel is chosen' })
    expect(aiStatus(view(true, [{ on: true, live: true }], false), comments(true, true))).toEqual({ on: false, text: 'Not available yet' })
  })
})

describe('the two switches at the top of AI Controls (11 Dec 2026)', () => {
  it('AI replies: off, on and answering, on with no channel, on while the AI is not available', async () => {
    const { topSwitches } = await import('./ai-controls')
    expect(topSwitches(view(false, []), null).chats).toEqual({ on: false, working: false, text: 'Off: your team answers every chat' })
    expect(topSwitches(view(true, [{ on: true, live: true }, { on: true, live: true }]), null).chats).toEqual({ on: true, working: true, text: 'On: answering chats on 2 channels' })
    expect(topSwitches(view(true, [{ on: false, live: false }]), null).chats).toEqual({ on: true, working: false, text: 'On, but no channel is chosen below' })
    expect(topSwitches(view(true, [{ on: true, live: true }], false), null).chats).toEqual({ on: true, working: false, text: 'On, but the AI is not available yet' })
  })

  it('AI comment replies: one switch for both kinds, and it says which of them go', async () => {
    const { topSwitches } = await import('./ai-controls')
    const of = (pub: boolean, priv: boolean) => topSwitches(view(false, []), comments(pub, priv)).comments
    expect(of(true, true)).toMatchObject({ on: true, text: 'On: replies under the comment and in their inbox' })
    expect(of(true, false)).toMatchObject({ on: true, text: 'On: replies under the comment' })
    expect(of(false, true)).toMatchObject({ on: true, text: 'On: replies in their inbox' })
    expect(of(false, false)).toMatchObject({ on: false, text: 'Off: your team answers comments' })
    expect(topSwitches(view(false, []), null).comments).toMatchObject({ on: false, available: false })
  })
})

describe('after a hold, Carousel is offered to stores that send more messages (14 Dec 2026)', () => {
  it('one by one and Smart get the tip with the message counts; Carousel gets none', () => {
    expect(carouselTip('ONE_BY_ONE')).toMatch(/about 2 messages per product.*Carousel sends up to 10 in one message/)
    expect(carouselTip('SMART')).toMatch(/about 7 messages/)
    expect(carouselTip('CAROUSEL_LIMIT')).toBeNull()
    expect(carouselTip('CAROUSEL')).toBeNull()
  })
})
