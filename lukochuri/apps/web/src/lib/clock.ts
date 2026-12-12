import { useEffect, useState } from 'react';
import { useTable } from './table';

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

/**
 * Whole seconds left until `endsAt`, or null with no timer. `endsAt` is on the table's clock:
 * online that is the server's, so a phone whose clock is off still shows the right time.
 */
export function useSecondsLeft(endsAt: number | null): number | null {
  const { offset } = useTable();
  const now = useNow(endsAt !== null);
  return endsAt === null ? null : Math.max(0, Math.ceil((endsAt - offset - now) / 1000));
}
