// Where the room server is, and the seats this phone holds in rooms.

import type { RoomStatus } from '@lukochuri/server/protocol';

/**
 * The room server's address. Set VITE_SERVER_URL for a deployed server; without it (local dev)
 * it is port 8787 on the same host, so a phone on the same Wi-Fi reaches the laptop's server.
 */
export function serverUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (configured) return configured.replace(/\/+$/, '');
  return `${location.protocol}//${location.hostname}:8787`;
}

export function socketUrl(code: string, name: string, token?: string): string {
  const base = serverUrl().replace(/^http/, 'ws');
  const q = new URLSearchParams({ name });
  if (token) q.set('token', token);
  return `${base}/ws/${code}?${q.toString()}`;
}

export async function createRoom(): Promise<string> {
  const res = await fetch(`${serverUrl()}/api/rooms`, { method: 'POST' });
  if (!res.ok) throw new Error(`create ${res.status}`);
  return ((await res.json()) as { code: string }).code;
}

export async function roomStatus(code: string): Promise<RoomStatus> {
  const res = await fetch(`${serverUrl()}/api/rooms/${encodeURIComponent(code)}`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  return (await res.json()) as RoomStatus;
}

/** The link that opens Join with the code filled in. */
export function joinLink(code: string): string {
  return `${location.origin}/join/${code}`;
}

// --- Seats: the reconnect token for each room this phone joined (kept a day). ---

export interface Seat {
  token: string;
  playerId: string;
  at: number;
}

const SEATS_KEY = 'lukochuri:seats';
const SEAT_DAYS_MS = 24 * 60 * 60 * 1000;

function readSeats(): Record<string, Seat> {
  try {
    const all = JSON.parse(localStorage.getItem(SEATS_KEY) ?? '{}') as Record<string, Seat>;
    const now = Date.now();
    return Object.fromEntries(Object.entries(all).filter(([, s]) => now - s.at < SEAT_DAYS_MS));
  } catch {
    return {};
  }
}

export function seatFor(code: string): Seat | undefined {
  return readSeats()[code];
}

export function saveSeat(code: string, seat: Omit<Seat, 'at'>): void {
  const all = readSeats();
  all[code] = { ...seat, at: Date.now() };
  localStorage.setItem(SEATS_KEY, JSON.stringify(all));
}

export function forgetSeat(code: string): void {
  const all = readSeats();
  delete all[code];
  localStorage.setItem(SEATS_KEY, JSON.stringify(all));
}
