import type { PlayerView } from '@lukochuri/engine';
import { Mascot } from '../../components/Mascot';
import { Button, TimerRing } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { useApp } from '../../store/app';
import { GameFrame } from './shared';

export function Discussion({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const left = useSecondsLeft(view.phaseEndsAt);
  const total = view.settings.discussionSec;
  const clock =
    left === null ? '' : `${n(Math.floor(left / 60))}:${n(left % 60).padStart(2, n(0))}`;

  return (
    <GameFrame
      view={view}
      footer={
        <Button
          variant="primary"
          icon="ballot"
          className="w-full"
          onClick={() => dispatch({ type: 'endDiscussion' })}
        >
          {t('discussion.vote')}
        </Button>
      }
    >
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <h1 className="text-[2.25rem] font-extrabold tracking-[-0.03em]">
          {t('discussion.title')}
        </h1>
        <p className="mt-2 text-lg text-balance text-mist">{t('discussion.prompt')}</p>
        <div className="mt-10">
          {left !== null && total > 0 ? (
            <TimerRing left={left} total={total} size={220} label={clock} />
          ) : (
            <div className="flex flex-col items-center gap-4">
              <Mascot size={140} mood="sly" />
              <p className="text-mist">{t('discussion.noTimer')}</p>
            </div>
          )}
        </div>
      </div>
    </GameFrame>
  );
}
