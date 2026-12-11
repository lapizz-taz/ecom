import { useEffect, useState } from 'react';

/** Re-renders every `ms` while active and returns Date.now(). */
export function useNow(active: boolean, ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [active, ms]);
  return now;
}

/** Whole seconds left until `endsAt` (ms), or null with no timer. */
export function useSecondsLeft(endsAt: number | null): number | null {
  const now = useNow(endsAt !== null);
  return endsAt === null ? null : Math.max(0, Math.ceil((endsAt - now) / 1000));
}
