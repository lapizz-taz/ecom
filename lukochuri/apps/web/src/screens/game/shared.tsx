import type { PlayerView, PublicPlayer } from '@lukochuri/engine';
import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { Avatar } from '../../components/Avatar';
import { Frame } from '../../components/Frame';
import { Mascot } from '../../components/Mascot';
import { useT } from '../../lib/i18n';
import { useTable } from '../../lib/table';

export function playerOf(
  view: PlayerView,
  id: string | null | undefined,
): PublicPlayer | undefined {
  return id ? view.players.find((p) => p.id === id) : undefined;
}

export function namesOf(view: PlayerView, ids: string[], join = ', '): string {
  return ids.map((id) => playerOf(view, id)?.name ?? '?').join(join);
}

/** "Give the phone to NAME": the screen everyone may see between private moments. */
export function PassPhone({
  player,
  lead,
  children,
}: {
  player: PublicPlayer;
  lead: string;
  children?: ReactNode;
}) {
  return (
    <motion.div
      key={player.id}
      initial={{ opacity: 0, x: 40 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -40 }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="flex flex-1 flex-col items-center justify-center text-center"
    >
      <Mascot size={96} mood="peek" />
      <p className="mt-6 text-lg text-mist">{lead}</p>
      <div className="mt-3 flex items-center gap-3">
        <Avatar avatar={player.avatar} size={48} ring />
        <h1
          data-testid="pass-name"
          className="max-w-[14ch] truncate text-[2.5rem] leading-tight font-extrabold tracking-[-0.03em]"
        >
          {player.name}
        </h1>
      </div>
      {children}
    </motion.div>
  );
}

/** The word on a card: Bangla large and English under it when the game shows both. */
export function WordText({
  word,
  language,
  size = 'lg',
}: {
  word: { en: string; bn: string };
  language: 'en' | 'bn' | 'both';
  size?: 'lg' | 'md';
}) {
  const big = size === 'lg' ? 'text-[2.5rem]' : 'text-[1.75rem]';
  if (language === 'both' && word.en !== word.bn) {
    return (
      <span className="block">
        <span lang="bn" className={`block font-bangla ${big} leading-tight font-bold`}>
          {word.bn}
        </span>
        <span lang="en" className="mt-1 block text-lg font-semibold opacity-75">
          {word.en}
        </span>
      </span>
    );
  }
  const value = language === 'bn' ? word.bn : word.en;
  return (
    <span
      lang={language === 'bn' ? 'bn' : 'en'}
      className={`block ${language === 'bn' ? 'font-bangla' : ''} ${big} leading-tight font-bold tracking-[-0.02em]`}
    >
      {value}
    </span>
  );
}

/** Under a host-only button: what everyone else sees instead. */
export function WaitForHost() {
  const { t } = useT();
  return (
    <p className="py-3 text-center text-mist" role="status">
      {t('online.waitingHost')}
    </p>
  );
}

export function useRoundTitle(view: PlayerView): string {
  const { t, n } = useT();
  const num = view.round?.number ?? view.roundsPlayed;
  return view.settings.rounds === 'endless'
    ? t('game.roundEndless', { n: n(num) })
    : t('game.round', { n: n(num), total: n(view.settings.rounds) });
}

/** The frame of every in-game screen: leave on the left, the round in the middle. */
export function GameFrame({
  view,
  children,
  footer,
  center = true,
}: {
  view: PlayerView;
  children: ReactNode;
  footer?: ReactNode;
  center?: boolean;
}) {
  const { t } = useT();
  const { leave } = useTable();
  const title = useRoundTitle(view);
  return (
    <Frame
      title={view.phase === 'gameOver' ? t('over.title') : title}
      lead="close"
      leadLabel={t('leave.title')}
      onLead={leave}
      footer={footer}
      center={center}
    >
      {children}
    </Frame>
  );
}
