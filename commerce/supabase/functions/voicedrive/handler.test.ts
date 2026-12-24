import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { purgeStoreRecordings, withMedia } from './handler.ts'

const M = '11111111-1111-4111-8111-111111111111'

function fake(answers: Record<string, unknown[]>, opts: { removeError?: string } = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
  const removed: string[][] = []
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      const next = answers[fn]?.shift()
      if (next instanceof Error) return { data: null, error: { message: next.message } }
      return { data: next ?? null, error: null }
    },
    storage: { from: () => ({ remove: async (paths: string[]) => { removed.push(paths); return { data: [], error: opts.removeError ? { message: opts.removeError } : null } } }) },
  }
  return { client: client as unknown as SupabaseClient, calls, removed }
}

describe('call media on an allowed start', () => {
  it('adds record and the tune and notice versions, never the paths', async () => {
    const { client } = fake({ pbx_gw_call_media: [{ businessId: 'b', code: 7, record: true, tune: { path: `${M}/tunes/b/tune.wav`, version: 1700 }, notice: null }] })
    const res = await withMedia(client, { allow: true, callId: 'c1', trunk: 'vdtrunk-7' })
    expect(res).toEqual({ allow: true, callId: 'c1', trunk: 'vdtrunk-7', media: { code: 7, record: true, tune: 1700, notice: null } })
    expect(JSON.stringify(res)).not.toContain('tune.wav')
  })

  it('leaves a refused call alone and lets a call through without media when the database cannot say', async () => {
    const { client, calls } = fake({ pbx_gw_call_media: [new Error('function does not exist')] })
    expect(await withMedia(client, { allow: false, reason: 'CHANNEL_LIMIT' })).toEqual({ allow: false, reason: 'CHANNEL_LIMIT' })
    expect(calls).toEqual([])
    expect(await withMedia(client, { allow: true, callId: 'c2' })).toEqual({ allow: true, callId: 'c2' })
  })
})

describe('deleting old recordings', () => {
  it('deletes the files in the store\'s own folder first, then marks those rows', async () => {
    const rows = [{ id: 'a', path: `${M}/recordings/2026-12/a.mp3` }, { id: 'b', path: `${M}/recordings/2026-12/b.mp3` }]
    const { client, calls, removed } = fake({ pbx_recordings_expired: [rows], pbx_recordings_mark_deleted: [2] })
    expect(await purgeStoreRecordings(client, M)).toEqual({ deleted: 2 })
    expect(removed).toEqual([[rows[0].path, rows[1].path]])
    expect(calls.at(-1)).toEqual({ fn: 'pbx_recordings_mark_deleted', args: { p_ids: ['a', 'b'] } })
  })

  it('never touches another store\'s path and marks nothing when Storage refuses', async () => {
    const other = { id: 'x', path: '22222222-2222-4222-8222-222222222222/recordings/2026-12/x.mp3' }
    const one = fake({ pbx_recordings_expired: [[other]] })
    expect(await purgeStoreRecordings(one.client, M)).toEqual({ deleted: 0 })
    expect(one.removed).toEqual([])

    const two = fake({ pbx_recordings_expired: [[{ id: 'a', path: `${M}/recordings/2026-12/a.mp3` }]] }, { removeError: 'down' })
    await expect(purgeStoreRecordings(two.client, M)).rejects.toThrow(/refused the delete/)
    expect(two.calls.some((c) => c.fn === 'pbx_recordings_mark_deleted')).toBe(false)
  })
})
