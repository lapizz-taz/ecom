import { MAX_CLUE_LENGTH, LAST_GASP_SEC, type PlayerView } from '@lukochuri/engine';
import { AnimatePresence } from 'framer-motion';
import { useState } from 'react';
import { Button, TimerRing } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { useApp } from '../../store/app';
import { GameFrame, PassPhone, playerOf } from './shared';

export function LastGasp({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const left = useSecondsLeft(view.phaseEndsAt);
  const caught = playerOf(view, view.round?.outcome?.eliminatedId);
  const [holding, setHolding] = useState(false);
  const [guess, setGuess] = useState('');
  if (!caught) return null;

  const timer =
    left !== null ? (
      <TimerRing left={left} total={LAST_GASP_SEC} size={96} label={n(left)} />
    ) : null;

  if (!holding) {
    return (
      <GameFrame
        view={view}
        footer={
          <Button variant="primary" className="w-full" onClick={() => setHolding(true)}>
            {t('reveal.imReady', { name: caught.name })}
          </Button>
        }
      >
        <AnimatePresence mode="wait">
          <PassPhone player={caught} lead={t('reveal.giveTo')}>
            <div className="mt-8">{timer}</div>
          </PassPhone>
        </AnimatePresence>
      </GameFrame>
    );
  }

  const submit = () => dispatch({ type: 'submitLastGasp', guess });
  return (
    <GameFrame
      view={view}
      footer={
        <Button variant="primary" className="w-full" disabled={!guess.trim()} onClick={submit}>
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
          className="mt-8 min-h-14 w-full rounded-2xl bg-dusk-2 px-5 text-center text-xl font-semibold text-paper placeholder:font-normal placeholder:text-fog focus:bg-dusk-3 focus:outline-none"
        />
      </form>
    </GameFrame>
  );
}
