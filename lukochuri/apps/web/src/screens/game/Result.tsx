import type { PlayerView } from '@lukochuri/engine';
import { motion, useReducedMotion } from 'framer-motion';
import { useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Mascot } from '../../components/Mascot';
import { Button } from '../../components/ui';
import { useT, wordIn } from '../../lib/i18n';
import { buzz, play } from '../../lib/feedback';
import { useTable } from '../../lib/table';
import { GameFrame, namesOf, playerOf, WaitForHost, WordText } from './shared';

export function Result({ view }: { view: PlayerView }) {
  const { t } = useT();
  const { act, host } = useTable();
  const out = view.round?.outcome;
  const out_eliminated = playerOf(view, out?.eliminatedId);
  const [flipped, setFlipped] = useState(!out_eliminated);
  const reduced = useReducedMotion();
  if (!out) return null;

  const caught = out.eliminatedWasImposter;
  const imposters = namesOf(view, out.imposterIds);
  const votes = Object.entries(out.votes);

  return (
    <GameFrame
      view={view}
      center={false}
      footer={
        host ? (
          <Button
            variant="primary"
            className="w-full"
            disabled={!flipped}
            onClick={() => act({ type: 'advance' })}
          >
            {out.lastGaspPending ? t('result.toLastGasp') : t('result.toScores')}
          </Button>
        ) : (
          <WaitForHost />
        )
      }
    >
      <div className="flex flex-col items-center pt-4 text-center">
        <h1 className="text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">
          {out_eliminated ? t('result.voted', { name: out_eliminated.name }) : t('result.nobody')}
        </h1>

        {/* The card shrinks on short phones so the word and the footer both fit. */}
        {out_eliminated && (
          <div className="mt-6 w-[clamp(13rem,calc((100svh-470px)*0.8),17rem)] [perspective:1200px]">
            <motion.button
              type="button"
              data-testid="result-card"
              aria-label={t('result.tapToFlip')}
              aria-pressed={flipped}
              disabled={flipped}
              onClick={() => {
                setFlipped(true);
                play('drum');
                window.setTimeout(
                  () => {
                    play(caught ? 'caught' : 'escaped');
                    buzz('reveal');
                  },
                  reduced ? 0 : 520,
                );
              }}
              animate={{ rotateY: flipped ? 180 : 0 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 140, damping: 18, mass: 1.1 }
              }
              className="relative aspect-[4/5] w-full [transform-style:preserve-3d]"
            >
              {/* Back: who was voted out, before the truth. */}
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-4 rounded-[var(--radius-card)] bg-dusk-2 p-6 shadow-[0_24px_48px_-16px_rgb(0_0_0/0.7)] [backface-visibility:hidden]">
                <Avatar avatar={out_eliminated.avatar} size={72} />
                <span className="max-w-full truncate text-2xl font-bold">
                  {out_eliminated.name}
                </span>
                <span className="text-sm font-semibold text-glow">{t('result.tapToFlip')}</span>
              </span>
              {/* Face: the role. */}
              <span
                className={`absolute inset-0 flex [transform:rotateY(180deg)] flex-col items-center justify-center gap-4 rounded-[var(--radius-card)] p-6 shadow-[0_24px_48px_-16px_rgb(0_0_0/0.7)] [backface-visibility:hidden] ${
                  caught
                    ? 'bg-lantern text-ember'
                    : 'bg-dusk text-paper shadow-[inset_0_0_0_1.5px_var(--color-line)]'
                }`}
              >
                <Mascot
                  size={96}
                  mood={caught ? 'caught' : 'sly'}
                  tone={caught ? 'light' : 'dark'}
                />
                <span
                  data-testid="result-role"
                  className="text-2xl leading-tight font-extrabold text-balance"
                >
                  {caught ? t('result.wasImposter') : t('result.wasCivilian')}
                </span>
              </span>
            </motion.button>
          </div>
        )}

        {flipped && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              delay: out_eliminated && !reduced ? 0.45 : 0,
              duration: 0.4,
              ease: [0.16, 1, 0.3, 1],
            }}
            className="mt-8 w-full space-y-6"
          >
            <p className="text-lg text-balance text-mist">
              {out.imposterIds.length > 1
                ? t('result.impostersWere', { names: imposters })
                : t('result.imposterWas', { names: imposters })}
            </p>
            {out.word && (
              <div>
                <p className="text-mist">{t('result.word')}</p>
                <div className="mt-1" data-testid="result-word">
                  <WordText word={out.word} language={view.settings.language} size="md" />
                </div>
                {out.closeWord && (
                  <p className="mt-2 text-sm text-mist">
                    {t('result.closeWord')}:{' '}
                    <strong className="text-paper">
                      {wordIn(out.closeWord, view.settings.language)}
                    </strong>
                  </p>
                )}
              </div>
            )}
            {votes.length > 0 && (
              <div className="text-left">
                <h2 className="font-semibold text-mist">{t('result.votes')}</h2>
                <ul className="mt-2 divide-y divide-line rounded-2xl bg-dusk">
                  {votes.map(([voter, target]) => (
                    <li
                      key={voter}
                      className="flex items-center gap-2 px-4 py-2.5 text-[0.9375rem]"
                    >
                      <span className="min-w-0 flex-1 truncate text-mist">
                        {playerOf(view, voter)?.name}
                      </span>
                      <span aria-hidden="true" className="text-fog">
                        →
                      </span>
                      <span className="min-w-0 flex-1 truncate text-right font-semibold">
                        {playerOf(view, target)?.name}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </motion.div>
        )}
      </div>
    </GameFrame>
  );
}
