import { describe, expect, it } from 'vitest'
import { forgetDeviceData } from './device-data'

describe('forgetDeviceData', () => {
  it('removes recent order searches and AI test chats, and keeps everything else', () => {
    const data = new Map([
      ['fullfilio.order-search.recent', '["01711000000"]'],
      ['ai-test-chat:m1:u1', '{}'],
      ['ai-test-chat:m1:u1:3', '{}'],
      ['fullfilio-theme', 'light'],
    ])
    const storage = {
      get length() { return data.size },
      key: (i: number) => [...data.keys()][i] ?? null,
      removeItem: (k: string) => { data.delete(k) },
    }
    forgetDeviceData(storage)
    expect([...data.keys()]).toEqual(['fullfilio-theme'])
  })
})
