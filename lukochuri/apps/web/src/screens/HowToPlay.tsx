import { AnimatePresence, motion, type PanInfo } from 'framer-motion';
import { useState, type ReactNode } from 'react';
import { Avatar } from '../components/Avatar';
import { Frame } from '../components/Frame';
import { Icon } from '../components/Icon';
import { Mascot } from '../components/Mascot';
import { Button } from '../components/ui';
import { feedback } from '../lib/feedback';
import { useT } from '../lib/i18n';
import { useApp } from '../store/app';

/** Four cards: swipe, use the arrows, or the dots. */
export function HowToPlay() {
  const { t, n } = useT();
  const go = useApp((s) => s.go);
  const [[index, dir], setPage] = useState<[number, number]>([0, 0]);
  const cards = CARDS;
  const last = index === cards.length - 1;

  const move = (to: number) => {
    if (to < 0 || to >= cards.length || to === index) return;
    feedback('tap');
    setPage([to, to > index ? 1 : -1]);
  };
  const onDragEnd = (_: unknown, info: PanInfo) => {
    const swipe = info.offset.x + info.velocity.x * 0.2;
    if (swipe < -60) move(index + 1);
    else if (swipe > 60) move(index - 1);
  };
  const step = (cards[index] as (typeof cards)[number]).key;

  return (
    <Frame
      title={t('how.title')}
      lead="back"
      leadLabel={t('common.back')}
      onLead={() => go('home')}
      footer={
        last ? (
          <Button variant="primary" icon="play" className="w-full" onClick={() => go('setup')}>
            {t('how.start')}
          </Button>
        ) : (
          <Button
            variant="primary"
            icon="forward"
            className="w-full"
            onClick={() => move(index + 1)}
          >
            {t('common.next')}
          </Button>
        )
      }
    >
      <div className="flex flex-1 flex-col">
        <div className="relative flex-1 overflow-hidden" aria-live="polite">
          <AnimatePresence initial={false} custom={dir} mode="popLayout">
            <motion.article
              key={index}
              custom={dir}
              variants={{
                enter: (d: number) => ({ x: d * 260, opacity: 0 }),
                center: { x: 0, opacity: 1 },
                exit: (d: number) => ({ x: d * -260, opacity: 0 }),
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.4}
              onDragEnd={onDragEnd}
              className="flex h-full cursor-grab touch-pan-y flex-col items-center justify-center text-center active:cursor-grabbing"
            >
              <div className="grid h-52 w-full place-items-center">{cards[index]!.art}</div>
              <p className="tabular mt-4 text-sm text-fog">
                {n(index + 1)} / {n(cards.length)}
              </p>
              <h1 className="mt-2 text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">
                {t(`how.${step}.title`)}
              </h1>
              <p className="mt-3 max-w-[30ch] text-lg text-pretty text-mist">
                {t(`how.${step}.body`)}
              </p>
            </motion.article>
          </AnimatePresence>
        </div>
        <div className="mt-6 flex items-center justify-between">
          <button
            type="button"
            aria-label={t('common.back')}
            disabled={index === 0}
            onClick={() => move(index - 1)}
            className="grid size-12 place-items-center rounded-2xl text-mist hover:bg-dusk-2 disabled:opacity-0"
          >
            <Icon name="back" />
          </button>
          <div className="flex gap-1">
            {cards.map((c, i) => (
              <button
                key={c.key}
                type="button"
                aria-label={`${n(i + 1)} / ${n(cards.length)}`}
                aria-current={i === index ? 'step' : undefined}
                onClick={() => move(i)}
                className="grid size-8 place-items-center"
              >
                <span
                  className={`h-2 rounded-full transition-[width,background-color] duration-300 ${
                    i === index ? 'w-6 bg-glow' : 'w-2 bg-dusk-3'
                  }`}
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label={t('common.next')}
            disabled={last}
            onClick={() => move(index + 1)}
            className="grid size-12 place-items-center rounded-2xl text-mist hover:bg-dusk-2 disabled:opacity-0"
          >
            <Icon name="forward" />
          </button>
        </div>
      </div>
    </Frame>
  );
}

function Word({ k }: { k: 'how.example.word' | 'how.example.guess' }) {
  const { t, lang } = useT();
  return <span className={lang === 'bn' ? 'font-bangla' : ''}>{t(k)}</span>;
}

function Clue({
  k,
  className,
}: {
  k: 'how.example.clue1' | 'how.example.clue2' | 'how.example.clue3';
  className?: string;
}) {
  const { t } = useT();
  return <Bubble className={className}>{t(k)}</Bubble>;
}

function MiniCard({
  children,
  tilt,
  accent = false,
}: {
  children: ReactNode;
  tilt: number;
  accent?: boolean;
}) {
  return (
    <div
      className={`absolute grid h-36 w-24 place-items-center rounded-2xl shadow-[0_12px_28px_-10px_rgb(0_0_0/0.6)] ${
        accent ? 'bg-lantern text-ember' : 'bg-dusk-2 text-paper'
      }`}
      style={{ transform: `rotate(${tilt}deg) translateX(${tilt * 6}px)` }}
    >
      {children}
    </div>
  );
}

const Bubble = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <span className={`rounded-2xl bg-dusk-2 px-3 py-1.5 text-sm font-semibold ${className}`}>
    {children}
  </span>
);

const CARDS: { key: 1 | 2 | 3 | 4; art: ReactNode }[] = [
  {
    key: 1,
    art: (
      <div className="relative grid h-40 w-72 place-items-center">
        <MiniCard tilt={-14}>
          <span className="text-lg font-bold">
            <Word k="how.example.word" />
          </span>
        </MiniCard>
        <MiniCard tilt={0}>
          <span className="text-lg font-bold">
            <Word k="how.example.word" />
          </span>
        </MiniCard>
        <MiniCard tilt={14} accent>
          <Mascot size={56} mood="sly" tone="light" />
        </MiniCard>
      </div>
    ),
  },
  {
    key: 2,
    art: (
      <div className="flex flex-col items-center gap-3">
        <div className="flex items-end gap-6">
          <div className="flex flex-col items-center gap-2">
            <Clue k="how.example.clue1" />
            <Avatar avatar="kite" size={44} />
          </div>
          <div className="flex flex-col items-center gap-2">
            <Clue k="how.example.clue2" className="!bg-dusk-3" />
            <Avatar avatar="moon" size={52} ring />
          </div>
          <div className="flex flex-col items-center gap-2">
            <Clue k="how.example.clue3" />
            <Avatar avatar="fish" size={44} />
          </div>
        </div>
      </div>
    ),
  },
  {
    key: 3,
    art: (
      <div className="flex items-center gap-5">
        <Avatar avatar="leaf" size={48} />
        <div className="relative">
          <Avatar avatar="fish" size={72} ring />
          <span className="absolute -top-3 -right-4 rounded-full bg-lantern px-2 py-0.5 text-sm font-extrabold text-ember">
            3
          </span>
        </div>
        <Avatar avatar="star" size={48} />
      </div>
    ),
  },
  {
    key: 4,
    art: (
      <div className="flex items-center gap-4">
        <Mascot size={120} mood="caught" />
        <span className="rounded-2xl bg-dusk-2 px-4 py-3 text-2xl font-extrabold">
          <Word k="how.example.guess" />
        </span>
      </div>
    ),
  },
];
