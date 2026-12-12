import type { PlayerView } from '@lukochuri/engine';
import { useEffect, useRef } from 'react';
import { buzz, play } from './feedback';

/** A sound when the game moves on. Not on the first render, so a reload stays quiet. */
export function usePhaseSounds(view: PlayerView | null): void {
  const phase = view?.phase;
  const outcome = view?.round?.outcome;
  const prev = useRef(phase);
  useEffect(() => {
    if (!phase || prev.current === phase) return;
    prev.current = phase;
    if (phase === 'discussion' || phase === 'vote') play('chime');
    if (phase === 'revote') play('drum');
    if (phase === 'reveal') play('pass');
    if (phase === 'scoreboard' && outcome && outcome.lastGaspCorrect !== null) {
      play(outcome.lastGaspCorrect ? 'right' : 'wrong');
      buzz(outcome.lastGaspCorrect ? 'confirm' : 'reveal');
    }
    if (phase === 'gameOver') {
      play('fanfare');
      buzz('win');
    }
  }, [phase, outcome]);
}
