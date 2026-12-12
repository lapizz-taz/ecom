import type { PlayerView } from '@lukochuri/engine';
import { Mascot } from '../../components/Mascot';
import { Button, TimerRing } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { useTable } from '../../lib/table';
import { ClueList } from './ClueList';
import { GameFrame, WaitForHost } from './shared';

export function Discussion({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act, host, online } = useTable();
  // Online, typed clues stay on screen while people talk.
  const clues = online && (view.round?.clues ?? []).some((c) => c.text);
  const left = useSecondsLeft(view.phaseEndsAt);
  const total = view.settings.discussionSec;
  const clock =
    left === null ? '' : `${n(Math.floor(left / 60))}:${n(left % 60).padStart(2, n(0))}`;

  return (
    <GameFrame
      view={view}
      center={!clues}
      footer={
        host ? (
          <Button
            variant="primary"
            icon="ballot"
            className="w-full"
            onClick={() => act({ type: 'endDiscussion' })}
          >
            {t('discussion.vote')}
          </Button>
        ) : (
          <WaitForHost />
        )
      }
    >
      <div
        className={`flex flex-col items-center text-center ${clues ? 'pt-4' : 'flex-1 justify-center'}`}
      >
        <h1 className="text-[2.25rem] font-extrabold tracking-[-0.03em]">
          {t('discussion.title')}
        </h1>
        <p className="mt-2 text-lg text-balance text-mist">{t('discussion.prompt')}</p>
        <div className={clues ? 'mt-6' : 'mt-10'}>
          {left !== null && total > 0 ? (
            <TimerRing left={left} total={total} size={clues ? 140 : 220} label={clock} />
          ) : (
            <div className="flex flex-col items-center gap-4">
              <Mascot size={140} mood="sly" />
              <p className="text-mist">{t('discussion.noTimer')}</p>
            </div>
          )}
        </div>
      </div>
      {clues && <ClueList view={view} />}
    </GameFrame>
  );
}
