import type { PlayerView } from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { Avatar } from '../../components/Avatar';
import { Button, TimerRing } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { feedback } from '../../lib/feedback';
import { useApp } from '../../store/app';
import { GameFrame, playerOf } from './shared';

export function Clues({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const left = useSecondsLeft(view.phaseEndsAt);
  const round = view.round;
  const speaker = playerOf(view, round?.currentSpeakerId);
  if (!round || !speaker) return null;

  const perRound = round.order.length;
  const turnInRound = round.clueTurn % Math.max(1, perRound);

  return (
    <GameFrame
      view={view}
      footer={
        <>
          <Button
            variant="primary"
            icon="forward"
            className="w-full"
            onClick={() => {
              feedback('tap');
              dispatch({ type: 'nextClue' });
            }}
          >
            {t('clues.next')}
          </Button>
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => dispatch({ type: 'startDiscussion' })}
          >
            {t('clues.skipToTalk')}
          </Button>
        </>
      }
    >
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <p className="sr-only" aria-live="polite" data-testid="speaker-now">
          {t('clues.speaking', { name: speaker.name })}
        </p>
        <AnimatePresence mode="wait">
          <motion.div
            key={`${round.clueTurn}`}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-col items-center"
          >
            {left !== null && view.settings.clueTimerSec > 0 ? (
              <TimerRing
                left={left}
                total={view.settings.clueTimerSec}
                size={136}
                label={n(left)}
              />
            ) : (
              <Avatar avatar={speaker.avatar} size={112} ring />
            )}
            <h1
              data-testid="speaker"
              className="mt-6 max-w-[14ch] truncate text-[2.5rem] leading-tight font-extrabold tracking-[-0.03em]"
            >
              {speaker.name}
            </h1>
            <p className="mt-2 text-lg text-mist" aria-hidden="true">
              {t('clues.speaking', { name: speaker.name })}
            </p>
          </motion.div>
        </AnimatePresence>

        <div className="mt-10 w-full">
          <h2 className="sr-only">{t('clues.order')}</h2>
          <p className="tabular mb-3 text-sm text-fog">
            {t('clues.round', { n: n(round.clueRound), total: n(round.clueRoundsTotal) })}
          </p>
          <ol className="no-scrollbar flex justify-center gap-2 overflow-x-auto px-1 py-1">
            {round.order.map((id, i) => {
              const p = playerOf(view, id);
              if (!p) return null;
              return (
                <li key={id} aria-current={i === turnInRound ? 'step' : undefined}>
                  <Avatar
                    avatar={p.avatar}
                    size={36}
                    ring={i === turnInRound}
                    dim={i < turnInRound}
                    label={p.name}
                  />
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </GameFrame>
  );
}
