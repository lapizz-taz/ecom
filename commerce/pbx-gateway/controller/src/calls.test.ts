import { describe, expect, it, vi } from 'vitest'
import type { Ended, VoiceDriveApi } from './api.ts'
import type { Ari, AriChannel } from './ari.ts'
import { CallManager, endpointOf } from './calls.ts'

const chan = (id: string, name: string, state = 'Ring', number = ''): AriChannel => ({ id, name, state, caller: { number, name: '' } })

function setup(api: Partial<VoiceDriveApi>, opts: { now?: () => number; bridgeMs?: number } = {}) {
  const calls: Array<{ method: string; path: string; query?: Record<string, unknown>; body?: unknown }> = []
  const ari: Ari = {
    request: async (method, path, query, body) => {
      calls.push({ method, path, query, body })
      // Bridging takes time on a real gateway.
      if (opts.bridgeMs && method === 'POST' && path === '/bridges') await new Promise((r) => setTimeout(r, opts.bridgeMs))
      if (path.endsWith('/variable')) return { value: '11111111-2222-3333-4444-555555555555' } as never
      return null as never
    },
  }
  const ended: Ended[] = []
  const answered: Array<[string, string | null | undefined]> = []
  let t = 0
  const full: VoiceDriveApi = {
    ping: async () => ({}), trunks: async () => [],
    outboundStart: async () => ({ allow: false }), inboundStart: async () => ({ allow: false }),
    answered: async (id, sip) => { answered.push([id, sip]) },
    ended: async (e) => { ended.push(e) },
    ...api,
  }
  const m = new CallManager(ari, full, opts.now ?? (() => t))
  return { m, calls, ended, answered, tick: (ms: number) => { t += ms } }
}

describe('endpointOf', () => {
  it('reads the PJSIP endpoint from a channel name', () => {
    expect(endpointOf('PJSIP/vd1x101-0000000a')).toBe('vd1x101')
    expect(endpointOf('Local/foo')).toBeNull()
  })
})

describe('outgoing calls', () => {
  it('asks the app first; a refused call is hung up and nothing is billed', async () => {
    const outboundStart = vi.fn(async () => ({ allow: false, reason: 'INSUFFICIENT_BALANCE' }))
    const { m, calls, ended } = setup({ outboundStart })
    await m.onEvent({ type: 'StasisStart', args: ['outbound', '01711000111'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
    expect(outboundStart).toHaveBeenCalledWith('vd1x101', '01711000111', '11111111-2222-3333-4444-555555555555', 'a1')
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/channels/a1', query: { reason: 'rejected' } })
    expect(ended).toEqual([])
  })

  it('dials through the trunk with the caller ID, bridges on answer, and reports seconds from answer to hang-up', async () => {
    const { m, calls, ended, answered, tick } = setup({
      outboundStart: async () => ({ allow: true, callId: 'c1', trunk: 'vdtrunk-1', dial: '01711000111', callerId: '09639123456', maxSeconds: 900 }),
    })
    await m.onEvent({ type: 'StasisStart', args: ['outbound', '01711000111'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
    const create = calls.find((c) => c.path === '/channels/create')!
    expect(create.query).toMatchObject({ endpoint: 'PJSIP/01711000111@vdtrunk-1', app: 'voicedrive', originator: 'a1' })
    expect(create.body).toEqual({ variables: { 'CALLERID(num)': '09639123456', 'CALLERID(name)': '09639123456' } })
    const dialedId = create.query!.channelId as string
    expect(calls.some((c) => c.path === `/channels/${dialedId}/dial`)).toBe(true)

    tick(5_000) // ringing is free
    await m.onEvent({ type: 'ChannelStateChange', channel: chan(dialedId, 'PJSIP/vdtrunk-1-00000002', 'Up') })
    expect(answered).toEqual([['c1', undefined]])
    expect(calls.some((c) => c.path === '/bridges/vdb-c1/addChannel' && (c.query as Record<string, string>).channel === `a1,${dialedId}`)).toBe(true)

    tick(61_200)
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan('a1', 'PJSIP/vd1x101-00000001'), cause: 16, cause_txt: 'Normal Clearing' })
    expect(ended).toEqual([{ callId: 'c1', status: 'COMPLETED', billsec: 61.2, hangupCause: 'Normal Clearing', answered: true }])
    // The other side going away later doesn't report twice.
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan(dialedId, 'x'), cause: 16 })
    expect(ended).toHaveLength(1)
    expect(m.activeCalls).toBe(0)
  })

  it('StasisEnd without a cause waits for ChannelDestroyed, which knows the customer was busy', async () => {
    vi.useFakeTimers()
    try {
      const { m, calls, ended } = setup({ outboundStart: async () => ({ allow: true, callId: 'c9', trunk: 'vdtrunk-1', dial: '018', maxSeconds: 60 }) })
      await m.onEvent({ type: 'StasisStart', args: ['outbound', '018'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
      const dialedId = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
      await m.onEvent({ type: 'StasisEnd', channel: chan(dialedId, 'x') })
      await m.onEvent({ type: 'ChannelDestroyed', channel: chan(dialedId, 'x'), cause: 17, cause_txt: 'User busy' })
      await vi.advanceTimersByTimeAsync(2_000)
      expect(ended).toHaveLength(1)
      expect(ended[0]).toMatchObject({ callId: 'c9', status: 'BUSY', answered: false })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a busy customer ends the call as BUSY with no seconds', async () => {
    const { m, calls, ended } = setup({ outboundStart: async () => ({ allow: true, callId: 'c2', trunk: 'vdtrunk-1', dial: '017', maxSeconds: 60 }) })
    await m.onEvent({ type: 'StasisStart', args: ['outbound', '017'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
    const dialedId = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
    await m.onEvent({ type: 'Dial', peer: chan(dialedId, 'x'), dialstatus: 'BUSY' })
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan('a1', 'x'), cause: 17 })
    expect(ended[0]).toMatchObject({ callId: 'c2', status: 'BUSY', billsec: 0, answered: false })
  })

  it('cuts the call at the allowed seconds', async () => {
    vi.useFakeTimers()
    try {
      const { m, calls, ended } = setup({ outboundStart: async () => ({ allow: true, callId: 'c3', trunk: 'vdtrunk-1', dial: '017', maxSeconds: 30 }) })
      await m.onEvent({ type: 'StasisStart', args: ['outbound', '017'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
      const dialedId = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
      await m.onEvent({ type: 'ChannelStateChange', channel: chan(dialedId, 'x', 'Up') })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(ended[0]).toMatchObject({ callId: 'c3', status: 'COMPLETED', hangupCause: 'max_seconds' })
      expect(calls.filter((c) => c.method === 'DELETE' && c.path.startsWith('/channels/')).length).toBeGreaterThanOrEqual(2)
    } finally {
      vi.useRealTimers()
    }
  })

  // Found by the end-to-end test: with 0.095 tk (12 s) the call ran 12.3 s, was billed 13 s and overdrew the balance.
  it('times the limit from the answer, not from the bridge, and never reports more than the allowed seconds', async () => {
    vi.useFakeTimers()
    try {
      const { m, calls, ended } = setup({ outboundStart: async () => ({ allow: true, callId: 'c4', trunk: 'vdtrunk-1', dial: '019', maxSeconds: 12 }) },
        { now: () => Date.now(), bridgeMs: 300 })
      await m.onEvent({ type: 'StasisStart', args: ['outbound', '019'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
      const dialedId = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
      const answering = m.onEvent({ type: 'ChannelStateChange', channel: chan(dialedId, 'x', 'Up') })
      await vi.advanceTimersByTimeAsync(300)
      await answering
      await vi.advanceTimersByTimeAsync(11_600) // 11.9 s since the answer
      expect(ended).toEqual([])
      await vi.advanceTimersByTimeAsync(200) // 12.1 s since the answer
      expect(ended[0]).toMatchObject({ callId: 'c4', status: 'COMPLETED', hangupCause: 'max_seconds' })
      expect(ended[0].billsec).toBeLessThanOrEqual(12)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports at most the allowed seconds even when the hang-up comes late', async () => {
    const { m, calls, ended, tick } = setup({ outboundStart: async () => ({ allow: true, callId: 'c5', trunk: 'vdtrunk-1', dial: '019', maxSeconds: 12 }) })
    await m.onEvent({ type: 'StasisStart', args: ['outbound', '019'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
    const dialedId = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
    await m.onEvent({ type: 'ChannelStateChange', channel: chan(dialedId, 'x', 'Up') })
    tick(12_400)
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan(dialedId, 'x', 'Up'), cause: 16, cause_txt: 'Normal Clearing' })
    expect(ended[0]).toMatchObject({ callId: 'c5', status: 'COMPLETED', billsec: 12 })
  })
})

describe('incoming calls', () => {
  const inbound = (targets: string[], strategy: 'RING_ALL' | 'LONGEST_IDLE' = 'RING_ALL') => async () => ({
    allow: true, callId: 'in1', strategy, ringSeconds: 20, maxSeconds: 600,
    targets: targets.map((s, i) => ({ agentId: `ag${i}`, sipUsername: s, extension: String(101 + i) })),
  })

  it('rings every available agent with the call id header; the first to answer gets the caller', async () => {
    const { m, calls, ended, answered, tick } = setup({ inboundStart: inbound(['vd1x101', 'vd1x102']) })
    await m.onEvent({ type: 'StasisStart', args: ['inbound', '09639123456', '1'], channel: chan('c1', 'PJSIP/vdtrunk-1-1', 'Ring', '01722000444') })
    const legs = calls.filter((c) => c.path === '/channels/create')
    expect(legs.map((l) => l.query!.endpoint)).toEqual(['PJSIP/vd1x101', 'PJSIP/vd1x102'])
    expect(legs[0].body).toMatchObject({ variables: { 'PJSIP_HEADER(add,X-VD-Call-Id)': 'in1', 'CALLERID(num)': '01722000444' } })
    const [l1, l2] = legs.map((l) => l.query!.channelId as string)
    await m.onEvent({ type: 'ChannelStateChange', channel: chan(l2, 'PJSIP/vd1x102-2', 'Up') })
    expect(answered).toEqual([['in1', 'vd1x102']])
    expect(calls.some((c) => c.method === 'DELETE' && c.path === `/channels/${l1}`)).toBe(true)
    expect(calls.some((c) => c.path === '/channels/c1/answer')).toBe(true)
    tick(42_000)
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan('c1', 'x'), cause: 16 })
    expect(ended[0]).toMatchObject({ callId: 'in1', status: 'COMPLETED', billsec: 42, answered: true })
  })

  it('no agent answers: a missed call', async () => {
    const { m, calls, ended } = setup({ inboundStart: inbound(['vd1x101']) })
    await m.onEvent({ type: 'StasisStart', args: ['inbound', '09639123456', '1'], channel: chan('c1', 'x', 'Ring', '019') })
    const leg = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan(leg, 'x'), cause: 19 })
    expect(ended[0]).toMatchObject({ callId: 'in1', status: 'NO_ANSWER', answered: false })
  })

  it('longest idle rings one agent at a time', async () => {
    const { m, calls } = setup({ inboundStart: inbound(['vd1x101', 'vd1x102'], 'LONGEST_IDLE') })
    await m.onEvent({ type: 'StasisStart', args: ['inbound', '09639123456', '1'], channel: chan('c1', 'x', 'Ring', '019') })
    let legs = calls.filter((c) => c.path === '/channels/create')
    expect(legs).toHaveLength(1)
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan(legs[0].query!.channelId as string, 'x'), cause: 19 })
    legs = calls.filter((c) => c.path === '/channels/create')
    expect(legs.map((l) => l.query!.endpoint)).toEqual(['PJSIP/vd1x101', 'PJSIP/vd1x102'])
  })

  it('a caller who hangs up while ringing is a missed call and the agents stop ringing', async () => {
    const { m, calls, ended } = setup({ inboundStart: inbound(['vd1x101']) })
    await m.onEvent({ type: 'StasisStart', args: ['inbound', '09639123456', '1'], channel: chan('c1', 'x', 'Ring', '019') })
    const leg = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan('c1', 'x'), cause: 16 })
    expect(ended[0]).toMatchObject({ status: 'NO_ANSWER' })
    expect(calls.some((c) => c.method === 'DELETE' && c.path === `/channels/${leg}`)).toBe(true)
  })

  it('refused calls (channel limit) get congestion', async () => {
    const { m, calls } = setup({ inboundStart: async () => ({ allow: false, reason: 'CHANNEL_LIMIT' }) })
    await m.onEvent({ type: 'StasisStart', args: ['inbound', '09639123456', '1'], channel: chan('c1', 'x', 'Ring', '019') })
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/channels/c1', query: { reason: 'congestion' } })
  })
})

describe('caller tune and recording', () => {
  const media = { code: 7, record: true, tune: 1700, notice: 1701 }
  function withExtras(api: Partial<VoiceDriveApi>, prepared: Record<string, string | null> = { tune: 'sound:/s/tune-7-1700', notice: 'sound:/s/notice-7-1701' }) {
    const done: string[] = []
    const asked: string[] = []
    const base = setup(api)
    const m = new CallManager(
      { request: async (method, path, query, body) => { base.calls.push({ method, path, query, body }); return null as never } },
      { ping: async () => ({}), trunks: async () => [], outboundStart: async () => ({ allow: false }), inboundStart: async () => ({ allow: false }),
        answered: async () => undefined, ended: async (e) => { base.ended.push(e) },
        media: async () => ({ url: null }), recordingTarget: async () => ({ upload: null }), recordingDone: async () => undefined, ...api },
      () => 0,
      { media: { prepare: async (_c, _m, kind) => { asked.push(kind); return prepared[kind] ?? null } }, recorder: { done: (id) => done.push(id) } },
    )
    return { ...base, m, done, asked }
  }
  const flush = () => new Promise((r) => setTimeout(r, 0))

  it('an incoming caller is answered and hears the tune while agents ring; it loops and stops when an agent answers', async () => {
    const { m, calls, asked } = withExtras({ inboundStart: async () => ({ allow: true, callId: 'in7', ringSeconds: 20, maxSeconds: 600, media: { ...media, record: false },
      targets: [{ agentId: 'a', sipUsername: 'vd1x101', extension: '101' }] }) })
    await m.onEvent({ type: 'StasisStart', args: ['inbound', '09639123456', '7'], channel: chan('c1', 'PJSIP/vdtrunk-7-1', 'Ring', '019') })
    await flush(); await flush()
    expect(asked).toEqual(['tune'])   // no notice without recording
    expect(calls.some((c) => c.path === '/channels/c1/answer')).toBe(true)
    const play = calls.find((c) => c.path === '/channels/c1/play')!
    expect(play.query).toMatchObject({ media: 'sound:/s/tune-7-1700', playbackId: 'vdp-in7-1' })
    await m.onEvent({ type: 'PlaybackFinished', playback: { id: 'vdp-in7-1' } })
    expect(calls.filter((c) => c.path === '/channels/c1/play').map((c) => c.query!.playbackId)).toEqual(['vdp-in7-1', 'vdp-in7-2'])

    const leg = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
    await m.onEvent({ type: 'ChannelStateChange', channel: chan(leg, 'PJSIP/vd1x101-2', 'Up') })
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/playbacks/vdp-in7-2')).toBe(true)
    expect(calls.some((c) => c.path === '/bridges/vdb-in7/addChannel')).toBe(true)
    // Not recorded: no record request.
    expect(calls.some((c) => c.path.endsWith('/record'))).toBe(false)
    // A late finished event does not start it again.
    const plays = calls.filter((c) => c.path === '/channels/c1/play').length
    await m.onEvent({ type: 'PlaybackFinished', playback: { id: 'vdp-in7-2' } })
    expect(calls.filter((c) => c.path === '/channels/c1/play').length).toBe(plays)
  })

  it('no tune on the line: the caller hears ringing, unanswered, as before', async () => {
    const { m, calls, asked } = withExtras({ inboundStart: async () => ({ allow: true, callId: 'in8', ringSeconds: 20, maxSeconds: 600,
      media: { code: 7, record: false, tune: null, notice: null }, targets: [{ agentId: 'a', sipUsername: 'vd1x101', extension: '101' }] }) })
    await m.onEvent({ type: 'StasisStart', args: ['inbound', '09639123456', '7'], channel: chan('c1', 'x', 'Ring', '019') })
    await flush()
    expect(asked).toEqual([])
    expect(calls.some((c) => c.path === '/channels/c1/ring')).toBe(true)
    expect(calls.some((c) => c.path === '/channels/c1/answer' || c.path === '/channels/c1/play')).toBe(false)
  })

  it('a recorded outgoing call records the bridge, plays the notice into it, and hands the file to the uploader at the end', async () => {
    const { m, calls, ended, done } = withExtras({ outboundStart: async () => ({ allow: true, callId: 'o7', trunk: 'vdtrunk-7', dial: '017', maxSeconds: 900, media }) })
    await m.onEvent({ type: 'StasisStart', args: ['outbound', '017'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
    await flush()
    const dialedId = calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
    await m.onEvent({ type: 'ChannelStateChange', channel: chan(dialedId, 'x', 'Up') })
    const rec = calls.find((c) => c.path === '/bridges/vdb-o7/record')!
    expect(rec.query).toMatchObject({ name: 'vdrec-o7', format: 'wav', terminateOn: 'none', maxDurationSeconds: 960 })
    const notice = calls.find((c) => c.path === '/bridges/vdb-o7/play')!
    expect(notice.query).toMatchObject({ media: 'sound:/s/notice-7-1701' })
    expect(calls.indexOf(rec)).toBeLessThan(calls.indexOf(notice))   // the notice is in the recording
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan('a1', 'x'), cause: 16 })
    expect(ended[0]).toMatchObject({ callId: 'o7', status: 'COMPLETED' })
    expect(done).toEqual(['o7'])
  })

  it('an unanswered call is never handed to the uploader; a failed record request still connects the call', async () => {
    const one = withExtras({ outboundStart: async () => ({ allow: true, callId: 'o8', trunk: 'vdtrunk-7', dial: '017', maxSeconds: 60, media }) })
    await one.m.onEvent({ type: 'StasisStart', args: ['outbound', '017'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
    const d1 = one.calls.find((c) => c.path === '/channels/create')!.query!.channelId as string
    await one.m.onEvent({ type: 'Dial', peer: chan(d1, 'x'), dialstatus: 'BUSY' })
    await one.m.onEvent({ type: 'ChannelDestroyed', channel: chan('a1', 'x'), cause: 17 })
    expect(one.done).toEqual([])

    const calls: Array<{ path: string }> = []
    const ended: Ended[] = []
    const m = new CallManager(
      { request: async (_m, path) => { calls.push({ path }); if (path.endsWith('/record')) throw new Error('ARI 500'); return null as never } },
      { ping: async () => ({}), trunks: async () => [], inboundStart: async () => ({ allow: false }), answered: async () => undefined,
        outboundStart: async () => ({ allow: true, callId: 'o9', trunk: 'vdtrunk-7', dial: '017', maxSeconds: 60, media }),
        ended: async (e) => { ended.push(e) }, media: async () => ({ url: null }), recordingTarget: async () => ({ upload: null }), recordingDone: async () => undefined },
      () => 0, { recorder: { done: () => { throw new Error('must not be called') } } },
    )
    await m.onEvent({ type: 'StasisStart', args: ['outbound', '017'], channel: chan('a1', 'PJSIP/vd1x101-00000001') })
    const create = calls.find((c) => c.path === '/channels/create')
    expect(create).toBeTruthy()
    const dialed = calls.find((c) => /^\/channels\/vd-.*\/dial$/.test(c.path))!.path.split('/')[2]
    await m.onEvent({ type: 'ChannelStateChange', channel: chan(dialed, 'x', 'Up') })
    expect(calls.some((c) => c.path === '/bridges/vdb-o9/addChannel')).toBe(true)
    await m.onEvent({ type: 'ChannelDestroyed', channel: chan('a1', 'x'), cause: 16 })
    expect(ended[0]).toMatchObject({ callId: 'o9', status: 'COMPLETED' })
  })
})
