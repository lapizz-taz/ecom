// "Talk it out" (one phone, the quick style): after the cards, one screen says who starts and the
// way round; the group talks and points, then someone holds "Who was it?" and the answer shows.
// The engine ends the round (showAnswer); this file only draws it.

import type { PackInfo, PlayerView, PublicPlayer } from '@lukochuri/engine';
import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Mascot } from '../../components/Mascot';
import { Button } from '../../components/ui';
import { buzz, feedback, play } from '../../lib/feedback';
import { useT, wordIn } from '../../lib/i18n';
import { useTable } from '../../lib/table';
import { GameFrame, namesOf, playerOf, WordText } from './shared';

const HOLD_MS = 900;

function PackChip({ pack }: { pack: PackInfo }) {
  const { text } = useT();
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-dusk-2 px-3 py-1 text-sm font-medium text-mist">
      <span aria-hidden="true">{pack.emoji}</span>
      {text(pack.name)}
    </span>
  );
}

/** The players round a circle in speaking order, the first one lit, an arrow to the second. */
function Circle({ players }: { players: PublicPlayer[] }) {
  const { n } = useT();
  const count = players.length;
  const small = count > 8;
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / count;
  const R = 38; // % of the box, the seats' circle
  const at = (i: number) => ({ x: 50 + R * Math.cos(angle(i)), y: 50 + R * Math.sin(angle(i)) });
  // The arrow runs along the circle from just past seat 1 to just before seat 2.
  const gap = Math.min(0.42, Math.PI / count - 0.04);
  const a0 = angle(0) + gap;
  const a1 = angle(1) - gap;
  const p0 = { x: 50 + R * Math.cos(a0), y: 50 + R * Math.sin(a0) };
  const p1 = { x: 50 + R * Math.cos(a1), y: 50 + R * Math.sin(a1) };
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const tip = a1; // direction of travel at the end: tangent, clockwise
  const tx = -Math.sin(tip);
  const ty = Math.cos(tip);
  const head = [
    `${p1.x},${p1.y}`,
    `${p1.x - 3.2 * tx + 2.2 * ty},${p1.y - 3.2 * ty - 2.2 * tx}`,
    `${p1.x - 3.2 * tx - 2.2 * ty},${p1.y - 3.2 * ty + 2.2 * tx}`,
  ].join(' ');

  return (
    <div className="relative mx-auto aspect-square w-[min(82vw,19rem,calc(100svh-400px))] min-w-[13rem]">
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden="true">
        <circle cx="50" cy="50" r={R} fill="var(--color-dusk)" />
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke="var(--color-line)"
          strokeWidth="0.6"
          strokeDasharray="1.2 2"
        />
        {count > 1 && (
          <>
            <path
              d={`M${p0.x} ${p0.y} A${R} ${R} 0 ${large} 1 ${p1.x} ${p1.y}`}
              fill="none"
              stroke="var(--color-glow)"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <polygon points={head} fill="var(--color-glow)" />
          </>
        )}
      </svg>
      <ol className="absolute inset-0">
        {players.map((p, i) => {
          const { x, y } = at(i);
          const first = i === 0;
          return (
            <motion.li
              key={p.id}
              data-testid="seat"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.05 * i, type: 'spring', stiffness: 380, damping: 24 }}
              className="absolute flex w-20 -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 text-center"
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <span className="relative">
                <Avatar avatar={p.avatar} size={small ? 34 : first ? 50 : 42} ring={first} />
                <span
                  className={`tabular absolute -top-1 -right-1.5 grid size-5 place-items-center rounded-full text-[0.6875rem] font-bold ${
                    first ? 'bg-lantern text-ember' : 'bg-dusk-3 text-mist'
                  }`}
                >
                  {n(i + 1)}
                </span>
              </span>
              <span
                className={`max-w-full truncate leading-tight ${small ? 'text-[0.6875rem]' : 'text-xs'} ${
                  first ? 'font-bold text-paper' : 'text-mist'
                }`}
              >
                {p.name}
              </span>
            </motion.li>
          );
        })}
      </ol>
    </div>
  );
}

/** Press and keep holding; the bar fills, and at the end `onDone` runs. Letting go resets it. */
function HoldButton({
  label,
  holdingLabel,
  onDone,
}: {
  label: string;
  holdingLabel: string;
  onDone: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | null>(null);
  const reduced = useReducedMotion();
  const start = () => {
    if (timer.current !== null) return;
    feedback('tap', 'peek');
    setHolding(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setHolding(false);
      onDone();
    }, HOLD_MS);
  };
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  useEffect(() => stop, []);
  return (
    <button
      type="button"
      data-testid="hold-reveal"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={stop}
      onContextMenu={(e) => e.preventDefault()}
      className="relative min-h-16 w-full touch-none overflow-hidden rounded-2xl bg-dusk-2 font-bold text-paper select-none [-webkit-touch-callout:none] active:scale-[0.99]"
    >
      <span className="relative text-[1.0625rem]">{holding ? holdingLabel : label}</span>
      {/* The fill: a lantern copy of the label, uncovered left to right, so the text always reads. */}
      <motion.span
        aria-hidden="true"
        className="absolute inset-0 grid place-items-center bg-lantern text-[1.0625rem] text-ember"
        initial={false}
        animate={{ clipPath: holding ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)' }}
        transition={
          holding ? { duration: reduced ? 0 : HOLD_MS / 1000, ease: 'linear' } : { duration: 0.2 }
        }
      >
        {holding ? holdingLabel : label}
      </motion.span>
    </button>
  );
}

/** Who starts and the way round; hold to see who it was. */
export function TalkRound({ view }: { view: PlayerView }) {
  const { t } = useT();
  const { act } = useTable();
  const order = (view.round?.order ?? [])
    .map((id) => playerOf(view, id))
    .filter((p): p is PublicPlayer => !!p);
  const first = order[0];
  if (!first) return null;
  return (
    <GameFrame
      view={view}
      center={false}
      footer={
        <HoldButton
          label={t('talk.hold')}
          holdingLabel={t('talk.keepHolding')}
          onDone={() => {
            play('drum');
            act({ type: 'showAnswer' });
          }}
        />
      }
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
        <h1
          data-testid="talk-starts"
          className="text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance"
        >
          {t('talk.starts', { name: '\u0000' })
            .split('\u0000')
            .flatMap((part, i) =>
              i === 0
                ? [part]
                : [
                    <span key="name" className="text-lantern">
                      {first.name}
                    </span>,
                    part,
                  ],
            )}
        </h1>
        <Circle players={order} />
        <p className="max-w-[30ch] text-pretty text-mist">{t('talk.howTo')}</p>
      </div>
    </GameFrame>
  );
}

/** The answer: the imposters' names and the word. Then straight into the next round. */
export function TalkAnswer({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act, exit } = useTable();
  const reduced = useReducedMotion();
  const out = view.round?.outcome;
  useEffect(() => {
    play('escaped');
    buzz('reveal');
  }, []);
  if (!out) return null;
  const imposters = out.imposterIds
    .map((id) => playerOf(view, id))
    .filter((p): p is PublicPlayer => !!p);
  const two = imposters.length > 1;
  const rise = (delay: number) => ({
    initial: { opacity: 0, y: reduced ? 0 : 18 },
    animate: { opacity: 1, y: 0 },
    transition: { delay: reduced ? 0 : delay, duration: 0.45, ease: [0.16, 1, 0.3, 1] as const },
  });

  return (
    <GameFrame
      view={view}
      center={false}
      footer={
        <>
          <Button
            variant="primary"
            icon="play"
            className="w-full"
            onClick={() => {
              feedback('pass');
              // Nobody scores in this style: past the (empty) scores and deal the next round.
              act({ type: 'advance' });
              act({ type: 'nextRound' });
            }}
          >
            {t('answer.again')}
          </Button>
          <Button variant="ghost" className="w-full" onClick={exit}>
            {t('answer.end')}
          </Button>
        </>
      }
    >
      <div className="flex flex-1 flex-col justify-center gap-4 pt-2">
        <motion.section
          {...rise(0)}
          data-testid="answer-imposters"
          aria-label={namesOf(view, out.imposterIds)}
          className="relative overflow-hidden rounded-[var(--radius-card)] bg-lantern p-6 text-ember shadow-[0_24px_48px_-20px_rgb(255_179_33/0.55)]"
        >
          <span
            aria-hidden="true"
            className="tabular pointer-events-none absolute -top-6 -right-2 text-[9rem] leading-none font-black opacity-15"
          >
            {n(imposters.length)}
          </span>
          <div className="flex items-center gap-3">
            <Mascot size={56} mood="caught" tone="light" />
            <span className="text-sm font-bold tracking-wide uppercase">
              {two ? t('answer.imposters') : t('answer.imposter')}
            </span>
          </div>
          <ul className="mt-4 space-y-1">
            {imposters.map((p, i) => (
              <motion.li
                key={p.id}
                {...rise(0.25 + i * 0.15)}
                className="truncate text-[2.25rem] leading-tight font-extrabold tracking-[-0.03em]"
              >
                {p.name}
              </motion.li>
            ))}
          </ul>
        </motion.section>

        {out.word && (
          <motion.section
            {...rise(0.45)}
            className="rounded-[var(--radius-card)] bg-dusk p-6 shadow-[inset_0_0_0_1.5px_var(--color-line)]"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-mist">{t('answer.word')}</span>
              <PackChip pack={out.pack} />
            </div>
            <div className="mt-2" data-testid="result-word">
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
          </motion.section>
        )}
      </div>
    </GameFrame>
  );
}
