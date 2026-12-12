// The online room this phone is in: one WebSocket to the room server, kept open (it reconnects
// by itself with the seat token), and the latest view the server sent for this player.
// The phone never runs the rules online: it shows the server's view and sends actions.

import type { Action, PlayerView } from '@lukochuri/engine';
import type { CustomPack } from '@lukochuri/content';
import { CLOSE, type RoomPack, type ServerMessage } from '@lukochuri/server/protocol';
import { create } from 'zustand';
import { forgetSeat, saveSeat, seatFor, socketUrl } from '../lib/server';

export type Status = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

/** Why the room is over for this phone (no reconnecting after these). */
export type ClosedReason =
  'LEFT' | 'EXPIRED' | 'REPLACED' | 'REMOVED' | 'NOT_FOUND' | 'FULL' | 'INVALID_NAME';

const FINAL: Record<number, ClosedReason> = {
  [CLOSE.LEFT]: 'LEFT',
  [CLOSE.EXPIRED]: 'EXPIRED',
  [CLOSE.REPLACED]: 'REPLACED',
  [CLOSE.REMOVED]: 'REMOVED',
  [CLOSE.NOT_FOUND]: 'NOT_FOUND',
  [CLOSE.FULL]: 'FULL',
  [CLOSE.INVALID_NAME]: 'INVALID_NAME',
};

export interface OnlineState {
  code: string | null;
  name: string;
  status: Status;
  view: PlayerView | null;
  meId: string | null;
  /** Server clock minus this phone's clock (ms), from the last view. */
  offset: number;
  closed: ClosedReason | null;
  /** Failed attempts in a row; after a few the screen says the server can't be reached. */
  failures: number;
  /** The custom packs the host shared with this room (names only). */
  packs: RoomPack[];
  /** The last refused action or room error, for a toast. */
  error: { code: string; at: number } | null;

  connect: (code: string, name: string) => void;
  act: (action: Action) => void;
  /** Host: share one of this phone's custom packs with the room. */
  sendPack: (pack: CustomPack) => void;
  /** Leave the room for good (gives the seat up). */
  leave: () => void;
  /** Close the socket and forget the room on this phone, without leaving it. */
  reset: () => void;
  clearError: () => void;
}

const PING_MS = 25_000;
const BACKOFF_MS = [400, 1000, 2000, 4000, 8000];

let socket: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let ping: ReturnType<typeof setInterval> | null = null;

function stopTimers() {
  if (retry) clearTimeout(retry);
  if (ping) clearInterval(ping);
  retry = null;
  ping = null;
}

function drop(ws: WebSocket | null) {
  if (!ws) return;
  ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
  try {
    ws.close();
  } catch {
    // already closed
  }
}

export const useOnline = create<OnlineState>()((set, get) => {
  function open() {
    const { code, name } = get();
    if (!code) return;
    drop(socket);
    const seat = seatFor(code);
    const ws = new WebSocket(socketUrl(code, name, seat?.token));
    socket = ws;

    ws.onopen = () => {
      set({ status: 'open', failures: 0 });
      if (ping) clearInterval(ping);
      ping = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"ping"}');
      }, PING_MS);
    };

    ws.onmessage = (e) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(e.data)) as ServerMessage;
      } catch {
        return;
      }
      if (msg.t === 'welcome') {
        saveSeat(msg.code, { token: msg.token, playerId: msg.playerId });
        set({ meId: msg.playerId });
      } else if (msg.t === 'view') {
        set({
          view: msg.view,
          offset: msg.serverTime - Date.now(),
          meId: msg.view.me?.id ?? null,
          packs: msg.packs ?? [],
        });
      } else if (msg.t === 'error') {
        set({ error: { code: msg.code, at: Date.now() } });
      }
    };

    ws.onclose = (e) => {
      if (socket !== ws) return;
      socket = null;
      if (ping) clearInterval(ping);
      const reason = FINAL[e.code];
      if (reason) {
        if (reason !== 'REPLACED') forgetSeat(get().code ?? '');
        set({ status: 'closed', closed: reason });
        return;
      }
      // Network gone, server restarted, phone asleep: try again, a little slower each time.
      const failures = get().failures + 1;
      set({ status: 'reconnecting', failures });
      const wait = BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)] as number;
      retry = setTimeout(open, wait);
    };
  }

  // Back online, or the phone woke up: reconnect at once instead of waiting for the backoff.
  if (typeof window !== 'undefined') {
    const nudge = () => {
      const { status } = get();
      if (status === 'reconnecting') {
        if (retry) clearTimeout(retry);
        open();
      }
    };
    window.addEventListener('online', nudge);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') nudge();
    });
  }

  return {
    code: null,
    name: '',
    status: 'idle',
    view: null,
    meId: null,
    offset: 0,
    closed: null,
    failures: 0,
    packs: [],
    error: null,

    connect: (code, name) => {
      const s = get();
      if (s.code === code && (s.status === 'open' || s.status === 'connecting')) return;
      stopTimers();
      set({
        code,
        name,
        status: 'connecting',
        view: s.code === code ? s.view : null,
        meId: seatFor(code)?.playerId ?? null,
        closed: null,
        failures: 0,
        error: null,
      });
      open();
    },

    act: (action) => {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ t: 'action', action }));
      } else {
        set({ error: { code: 'network', at: Date.now() } });
      }
    },

    sendPack: (pack) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'pack', pack }));
      else set({ error: { code: 'network', at: Date.now() } });
    },

    leave: () => {
      const { meId, code } = get();
      if (socket?.readyState === WebSocket.OPEN && meId) {
        // The server closes the socket with LEFT once it has taken the seat away.
        socket.send(
          JSON.stringify({ t: 'action', action: { type: 'removePlayer', playerId: meId } }),
        );
      }
      if (code) forgetSeat(code);
      get().reset();
    },

    reset: () => {
      stopTimers();
      const ws = socket;
      socket = null;
      // Give a leave message a moment to go out before the socket closes.
      if (ws) setTimeout(() => drop(ws), 300);
      set({
        code: null,
        status: 'idle',
        view: null,
        meId: null,
        closed: null,
        failures: 0,
        packs: [],
      });
    },

    clearError: () => set({ error: null }),
  };
});
