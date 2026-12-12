// The Room Durable Object: one per room code. A thin shell around RoomCore that uses the
// WebSocket Hibernation API, so an idle room costs nothing while its sockets stay open.

import { DurableObject } from 'cloudflare:workers';
import { catalogFor, DEFAULT_PACK_IDS } from '@lukochuri/content';
import { RoomCore, type Attachment, type RoomIO, type RoomRecord } from './core';
import type { ServerMessage } from './protocol';
import { randomHex } from './random';
import type { Env } from './env';

const KEY = 'room';
// Every built-in pack, the 18+ one included: each phone only offers it when switched on there.
const CATALOG = catalogFor({ adult: true });

export class Room extends DurableObject<Env> {
  private readonly core: RoomCore<WebSocket>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const storage = ctx.storage;
    const io: RoomIO<WebSocket> = {
      now: () => Date.now(),
      randomHex,
      load: async () => (await storage.get<RoomRecord>(KEY)) ?? null,
      save: (record) => storage.put(KEY, record),
      wipe: () => storage.deleteAll(),
      setAlarm: async (at) => {
        if (at === null) await storage.deleteAlarm();
        else await storage.setAlarm(at);
      },
      sockets: () => ctx.getWebSockets(),
      attachment: (ws) => (ws.deserializeAttachment() as Attachment | null) ?? null,
      attach: (ws, a) => ws.serializeAttachment(a),
      send: (ws, message: ServerMessage) => {
        try {
          ws.send(JSON.stringify(message));
        } catch {
          // The socket is already closing; its close event tidies up.
        }
      },
      close: (ws, code, reason) => {
        try {
          ws.close(code, reason);
        } catch {
          // Already closed.
        }
      },
    };
    this.core = new RoomCore(io, CATALOG, { packIds: [...DEFAULT_PACK_IDS] });
    // Answer the plain ping without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const code = request.headers.get('x-room-code') ?? '';
    switch (url.pathname) {
      case '/init':
        return (await this.core.create(code))
          ? new Response(null, { status: 201 })
          : new Response(null, { status: 409 });
      case '/status':
        return Response.json(await this.core.status());
      case '/ws': {
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
        this.ctx.acceptWebSocket(server);
        await this.core.onConnect(server, {
          name: url.searchParams.get('name') ?? '',
          token: url.searchParams.get('token'),
        });
        return new Response(null, { status: 101, webSocket: client });
      }
      default:
        return new Response('Not found', { status: 404 });
    }
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.core.onMessage(ws, message);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.core.onClose(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.core.onClose(ws);
  }

  override async alarm(): Promise<void> {
    await this.core.onAlarm();
  }
}
