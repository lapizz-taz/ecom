import type { PlayerView } from '@lukochuri/engine';
import { motion } from 'framer-motion';
import { Avatar } from '../../components/Avatar';
import { Button, TimerRing } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { feedback } from '../../lib/feedback';
import { useApp } from '../../store/app';
import { GameFrame, playerOf } from './shared';

/**
 * One screen for all the clues: the speaking order, and one tap once everyone has spoken.
 * Clues are said out loud, so the phone does not need a tap per speaker. With a clue timer the
 * engine moves the turn on by itself and the current speaker is marked.
 */
export function Clues({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const left = useSecondsLeft(view.phaseEndsAt);
  const round = view.round;
  if (!round) return null;

  const timed = view.settings.clueTimerSec > 0 && left !== null;
  const perRound = Math.max(1, round.order.length);
  const turnInRound = round.clueTurn % perRound;
  const speaker = playerOf(view, round.currentSpeakerId);

  return (
    <GameFrame
      view={view}
      footer={
        <Button
          variant="primary"
          icon="forward"
          className="w-full"
          onClick={() => {
            feedback('tap');
            dispatch({ type: 'startDiscussion' });
          }}
        >
          {t('clues.allDone')}
        </Button>
      }
    >
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-1 flex-col justify-center"
      >
        <div className="text-center">
          <h1 className="text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em]">
            {t('clues.title')}
          </h1>
          <p className="mt-2 text-balance text-mist">
            {t('clues.eachSays')}
            {round.clueRoundsTotal > 1 && (
              <> {t('clues.timesRound', { n: n(round.clueRoundsTotal) })}</>
            )}
          </p>
          {timed && speaker && (
            <div className="mt-5 flex justify-center">
              <TimerRing left={left} total={view.settings.clueTimerSec} size={88} label={n(left)} />
            </div>
          )}
          {speaker && (
            <p className="sr-only" aria-live="polite" data-testid="speaker-now">
              {t('clues.speaking', { name: speaker.name })}
            </p>
          )}
        </div>

        <h2 className="sr-only">{t('clues.order')}</h2>
        <ol data-testid="speaker" className="mt-6 space-y-2">
          {round.order.map((id, i) => {
            const p = playerOf(view, id);
            if (!p) return null;
            const now = timed && i === turnInRound;
            return (
              <li
                key={id}
                aria-current={now ? 'step' : undefined}
                className={`flex min-h-14 items-center gap-3 rounded-2xl px-4 ${
                  now ? 'bg-dusk-3 shadow-[inset_0_0_0_1.5px_var(--color-glow)]' : 'bg-dusk-2'
                }`}
              >
                <span className="tabular w-6 text-center font-bold text-fog">{n(i + 1)}</span>
                <Avatar avatar={p.avatar} size={32} ring={now} />
                <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
              </li>
            );
          })}
        </ol>
      </motion.div>
    </GameFrame>
  );
}
