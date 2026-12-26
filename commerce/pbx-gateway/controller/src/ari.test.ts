import { createServer, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { AriClient } from './ari.ts'

// Found on the live gateway (26 Dec 2026): Asterisk and the controller start together, the controller's first
// event-socket handshake reached Asterisk while it was still starting, got no answer and waited for ever, so no
// call could have reached the controller. A handshake with no answer is now dropped and tried again.
describe('ARI event socket', () => {
  const sockets: Socket[] = []
  let close: (() => void) | null = null
  afterEach(() => { for (const s of sockets) s.destroy(); close?.() })

  it('tries again when a handshake gets no answer', async () => {
    let connections = 0
    // A server that accepts the connection and never answers, like Asterisk while it starts.
    const server = createServer((s) => { connections++; sockets.push(s) }).listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    close = () => server.close()
    const port = (server.address() as { port: number }).port
    const ari = new AriClient(`http://127.0.0.1:${port}/ari`, 'voicedrive', 'x'.repeat(24))
    ari.listen('voicedrive', () => {}, undefined, 200)
    await new Promise((r) => setTimeout(r, 1_800))
    expect(connections).toBeGreaterThanOrEqual(2)
    expect(ari.listening).toBe(false)
  })
})
