import { LAST_GASP_SEC, MAX_CLUE_LENGTH, type PlayerView } from '@lukochuri/engine';
import { useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button, TimerRing } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { useTable } from '../../lib/table';
import { GameFrame, playerOf } from '../game/shared';

/** Online: only the caught imposter's phone gets the guess box; everyone else waits. */
export function OnlineLastGasp({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act } = useTable();
  const left = useSecondsLeft(view.phaseEndsAt);
  const caught = playerOf(view, view.round?.outcome?.eliminatedId);
  const [guess, setGuess] = useState('');
  if (!caught) return null;
  const timer =
    left !== null ? (
      <TimerRing left={left} total={LAST_GASP_SEC} size={96} label={n(left)} />
    ) : null;

  if (!view.me?.canGuess) {
    return (
      <GameFrame view={view}>
        <div className="flex flex-1 flex-col items-center justify-center text-center" role="status">
          {timer ?? <Avatar avatar={caught.avatar} size={96} ring />}
          <h1 className="mt-6 text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em]">
            {t('lastGasp.title')}
          </h1>
          <p className="mt-2 max-w-[26ch] text-balance text-mist">
            {t('lastGasp.wait', { name: caught.name })}
          </p>
        </div>
      </GameFrame>
    );
  }

  const submit = () => act({ type: 'submitLastGasp', guess: guess.trim(), playerId: caught.id });
  return (
    <GameFrame
      view={view}
      footer={
        <Button
          variant="primary"
          className="w-full"
          disabled={!guess.trim()}
          onClick={submit}
          data-testid="send-guess"
        >
          {t('lastGasp.submit')}
        </Button>
      }
    >
      <form
        className="flex flex-1 flex-col items-center justify-center text-center"
        onSubmit={(e) => {
          e.preventDefault();
          if (guess.trim()) submit();
        }}
      >
        {timer}
        <h1 className="mt-6 text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em]">
          {t('lastGasp.title')}
        </h1>
        <p className="mt-2 max-w-[28ch] text-balance text-mist">
          {t('lastGasp.prompt', { name: caught.name })}
        </p>
        <input
          autoFocus
          value={guess}
          maxLength={MAX_CLUE_LENGTH}
          onChange={(e) => setGuess(e.target.value)}
          placeholder={t('lastGasp.placeholder')}
          aria-label={t('lastGasp.placeholder')}
          autoComplete="off"
          autoCapitalize="off"
          enterKeyHint="send"
          data-testid="guess-input"
          className="mt-8 min-h-14 w-full rounded-2xl bg-dusk-2 px-5 text-center text-xl font-semibold text-paper placeholder:font-normal placeholder:text-fog focus:bg-dusk-3 focus:outline-none"
        />
      </form>
    </GameFrame>
  );
}
