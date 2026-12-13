import type { Phase, PlayerView } from '@lukochuri/engine';
import { useEffect, useMemo } from 'react';
import { useWakeLock } from '../lib/device';
import { usePhaseSounds } from '../lib/phaseSounds';
import { TableProvider, type Table } from '../lib/table';
import { useApp, useTableView } from '../store/app';
import { Clues } from './game/Clues';
import { Discussion } from './game/Discussion';
import { GameOver } from './game/GameOver';
import { LastGasp } from './game/LastGasp';
import { Result } from './game/Result';
import { Reveal } from './game/Reveal';
import { Scores } from './game/Scores';
import { TalkAnswer, TalkRound } from './game/Talk';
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

/** Talk it out: after the cards, one screen to talk and point, then the answer. */
const TALK_SCREENS: Partial<Record<Phase, (props: { view: PlayerView }) => React.ReactNode>> = {
  ...SCREENS,
  clues: TalkRound,
  discussion: TalkRound,
  vote: TalkRound,
  revote: TalkRound,
  result: TalkAnswer,
};

/** The one-phone game: the shared table view picks the screen; the phone's clock runs timers. */
export function Game() {
  const view = useTableView();
  const dispatch = useApp((s) => s.dispatch);
  const askLeave = useApp((s) => s.askLeave);
  const rematch = useApp((s) => s.rematch);
  const leaveGame = useApp((s) => s.leaveGame);
  const go = useApp((s) => s.go);
  const talk = useApp((s) => s.voteStyle) === 'quick';
  const endsAt = view?.phaseEndsAt ?? null;

  const table = useMemo<Table>(
    () => ({
      online: false,
      act: (action) => void dispatch(action),
      host: true,
      meId: null,
      offset: 0,
      leave: () => askLeave(true),
      playAgain: () => void rematch(),
      exit: leaveGame,
    }),
    [dispatch, askLeave, rematch, leaveGame],
  );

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

  // Keep the screen on while the phone is being passed around.
  useWakeLock(!!view && view.phase !== 'gameOver');
  usePhaseSounds(view);

  if (!view) return null;
  const Screen = (talk ? TALK_SCREENS : SCREENS)[view.phase];
  // Keyed by phase and round so local state (who holds the phone) resets between them.
  return (
    <TableProvider value={table}>
      {Screen ? (
        <Screen
          // The talk screen stays put across the clue, discussion and vote phases.
          key={`${view.round?.number ?? 0}-${talk && Screen === TalkRound ? 'talk' : view.phase}`}
          view={view}
        />
      ) : null}
    </TableProvider>
  );
}
