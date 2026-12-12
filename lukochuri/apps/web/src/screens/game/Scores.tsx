import type { PlayerView } from '@lukochuri/engine';
import { animate, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/ui';
import { useT, wordIn } from '../../lib/i18n';
import { isFinalRound } from '../../lib/onePhone';
import { useTable } from '../../lib/table';
import { GameFrame, namesOf, WaitForHost } from './shared';

/** A number that counts from `from` to `to` once. */
function CountUp({ from, to }: { from: number; to: number }) {
  const { n } = useT();
  const reduced = useReducedMotion();
  const [value, setValue] = useState(reduced ? to : from);
  useEffect(() => {
    if (reduced) return setValue(to);
    const c = animate(from, to, {
      duration: 0.9,
      delay: 0.5,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => setValue(Math.round(v)),
    });
    return () => c.stop();
  }, [from, to, reduced]);
  return <>{n(value)}</>;
}

export function Scores({ view }: { view: PlayerView }) {
  const { t, tc, n } = useT();
  const { act, host } = useTable();
  const out = view.round?.outcome;
  const deltas = out?.deltas ?? {};
  const ranked = view.players
    .filter((p) => !p.spectator || p.score > 0)
    .slice()
    .sort((a, b) => b.score - a.score);
  const final = isFinalRound(view);

  return (
    <GameFrame
      view={view}
      center={false}
      footer={
        !host ? (
          <WaitForHost />
        ) : (
          <>
            <Button
              variant="primary"
              icon={final ? 'trophy' : 'forward'}
              className="w-full"
              onClick={() => act({ type: 'nextRound' })}
            >
              {final ? t('scores.finalRound') : t('scores.nextRound')}
            </Button>
            {!final && (
              <Button variant="ghost" className="w-full" onClick={() => act({ type: 'endGame' })}>
                {t('scores.endGame')}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="pt-4">
        <h1 className="text-[2rem] leading-tight font-extrabold tracking-[-0.03em]">
          {t('scores.title')}
        </h1>
        <p className="text-mist">
          {t('scores.round', { n: n(view.round?.number ?? view.roundsPlayed) })}
        </p>

        {out && out.word && (
          <div className="mt-5 rounded-2xl bg-dusk px-4 py-3 text-[0.9375rem]">
            <p>
              <span className="text-fog">{t('result.word')}: </span>
              <strong>{wordIn(out.word, view.settings.language)}</strong>
            </p>
            <p className="mt-0.5">
              <span className="text-fog">
                {out.imposterIds.length > 1
                  ? t('scores.impostersLabel')
                  : t('scores.imposterLabel')}
                :{' '}
              </span>
              <strong>{namesOf(view, out.imposterIds)}</strong>
            </p>
            {out.lastGaspGuess !== null && (
              <p className="mt-0.5">
                <span className="text-fog">{t('scores.guessLabel')}: </span>
                <strong>{out.lastGaspGuess || '—'}</strong>
                <span className={out.lastGaspCorrect ? 'text-glow' : 'text-mist'}>
                  {' · '}
                  {out.lastGaspCorrect ? t('lastGasp.right') : t('lastGasp.wrong')}
                </span>
              </p>
            )}
            {out.lastGaspGuess === null && out.lastGaspCorrect === false && (
              <p className="mt-0.5 text-mist">{t('lastGasp.timeout')}</p>
            )}
          </div>
        )}
        {view.round?.voided && <p className="mt-5 text-mist">{t('scores.voided')}</p>}

        <ol className="mt-6 space-y-2" data-testid="scores">
          {ranked.map((p, i) => {
            const d = deltas[p.id] ?? 0;
            return (
              <motion.li
                key={p.id}
                layout
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className={`flex min-h-16 items-center gap-3 rounded-2xl px-4 ${i === 0 && p.score > 0 ? 'bg-dusk-3' : 'bg-dusk-2'}`}
              >
                <span className="tabular w-5 text-center font-semibold text-fog">{n(i + 1)}</span>
                <Avatar avatar={p.avatar} size={36} ring={i === 0 && p.score > 0} />
                <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                {d > 0 && (
                  <motion.span
                    initial={{ opacity: 0, y: 8, scale: 0.8 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{
                      delay: 0.3 + i * 0.05,
                      type: 'spring',
                      stiffness: 500,
                      damping: 24,
                    }}
                    className="tabular rounded-lg bg-glow/15 px-2 py-0.5 text-sm font-bold text-glow"
                  >
                    +{n(d)}
                  </motion.span>
                )}
                <span
                  className="tabular w-10 text-right text-xl font-extrabold"
                  aria-label={tc('scores.points', p.score)}
                >
                  <CountUp from={p.score - d} to={p.score} />
                </span>
              </motion.li>
            );
          })}
        </ol>
      </div>
    </GameFrame>
  );
}
