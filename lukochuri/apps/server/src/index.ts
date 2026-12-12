// The Worker: the HTTP and WebSocket front door. It checks the room code and forwards to that
// code's Room Durable Object.
//   POST /api/rooms           -> { code }               create a room
//   GET  /api/rooms/:code     -> RoomStatus             exists / full / started
//   GET  /ws/:code?name&token -> WebSocket              join, or take a seat back with the token

import { isRoomCode, normalizeCode } from './protocol';
import { randomCode } from './random';
import type { Env } from './env';

export { Room } from './room';

const CREATE_ATTEMPTS = 6;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    if (!originAllowed(origin, env)) return json({ error: 'ORIGIN_NOT_ALLOWED' }, 403, origin);
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: cors(origin) });

    const path = url.pathname.replace(/\/+$/, '');
    if (path === '/api/rooms' && request.method === 'POST') {
      for (let i = 0; i < CREATE_ATTEMPTS; i++) {
        const code = randomCode();
        const res = await room(env, code).fetch('https://room/init', {
          method: 'POST',
          headers: { 'x-room-code': code },
        });
        if (res.status === 201) return json({ code }, 201, origin);
      }
      return json({ error: 'NO_FREE_CODE' }, 503, origin);
    }

    const status = path.match(/^\/api\/rooms\/([^/]+)$/);
    if (status && request.method === 'GET') {
      const code = normalizeCode(decodeURIComponent(status[1] as string));
      if (!isRoomCode(code)) {
        return json({ exists: false, full: false, started: false, players: 0 }, 200, origin);
      }
      const res = await room(env, code).fetch('https://room/status');
      return json(await res.json(), 200, origin);
    }

    const ws = path.match(/^\/ws\/([^/]+)$/);
    if (ws) {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'WEBSOCKET_EXPECTED' }, 426, origin);
      }
      const code = normalizeCode(decodeURIComponent(ws[1] as string));
      if (!isRoomCode(code)) return json({ error: 'ROOM_NOT_FOUND' }, 404, origin);
      const target = new URL('https://room/ws');
      target.searchParams.set('name', url.searchParams.get('name') ?? '');
      const token = url.searchParams.get('token');
      if (token) target.searchParams.set('token', token);
      return room(env, code).fetch(new Request(target, { headers: request.headers }));
    }

    if (path === '' || path === '/health') return json({ ok: true }, 200, origin);
    return json({ error: 'NOT_FOUND' }, 404, origin);
  },
} satisfies ExportedHandler<Env>;

function room(env: Env, code: string): DurableObjectStub {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
}

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** No list set (local dev): any origin. Requests without an Origin (scripts) are allowed. */
export function originAllowed(origin: string | null, env: Env): boolean {
  const list = allowedOrigins(env);
  return !origin || list.length === 0 || list.includes(origin);
}

function cors(origin: string | null): Record<string, string> {
  return {
    'access-control-allow-origin': origin ?? '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...cors(origin) },
  });
}
