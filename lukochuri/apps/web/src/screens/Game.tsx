import type { Phase, PlayerView } from '@lukochuri/engine';
import { useEffect } from 'react';
import { useApp, useTableView } from '../store/app';
import { Clues } from './game/Clues';
import { Discussion } from './game/Discussion';
import { GameOver } from './game/GameOver';
import { LastGasp } from './game/LastGasp';
import { Result } from './game/Result';
import { Reveal } from './game/Reveal';
import { Scores } from './game/Scores';
import { Vote } from './game/Vote';

const SCREENS: Partial<Record<Phase, (props: { view: PlayerView }) => React.ReactNode>> = {
  reveal: Reveal,
  clues: Clues,
  discussion: Discussion,
  vote: Vote,
  revote: Vote,
  result: Result,
  lastGasp: LastGasp,
  scoreboard: Scores,
  gameOver: GameOver,
};

/** The one-phone game: the shared table view picks the screen; the phone's clock runs timers. */
export function Game() {
  const view = useTableView();
  const dispatch = useApp((s) => s.dispatch);
  const go = useApp((s) => s.go);
  const endsAt = view?.phaseEndsAt ?? null;

  // The engine owns the timers (phaseEndsAt); the phone only tells it when one has run out.
  useEffect(() => {
    if (endsAt === null) return;
    const id = setTimeout(
      () => dispatch({ type: 'timeUp' }),
      Math.max(0, endsAt - Date.now()) + 30,
    );
    return () => clearTimeout(id);
  }, [endsAt, dispatch]);

  useEffect(() => {
    if (!view || view.phase === 'lobby') go('home');
  }, [view, go]);

  if (!view) return null;
  const Screen = SCREENS[view.phase];
  // Keyed by phase and round so local state (who holds the phone) resets between them.
  return Screen ? <Screen key={`${view.round?.number ?? 0}-${view.phase}`} view={view} /> : null;
}
