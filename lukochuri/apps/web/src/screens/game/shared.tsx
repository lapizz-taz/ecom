import {
  textIn,
  type Language,
  type PlayerView,
  type PublicPlayer,
  type Text,
} from '@lukochuri/engine';
import type { ReactNode } from 'react';
import { Avatar } from '../../components/Avatar';
import { Frame } from '../../components/Frame';
import { Icon } from '../../components/Icon';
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

/**
 * Everyone's name, for passing one phone around in any order: tap your name, do your private
 * thing, come back here. Names already done are marked and cannot be tapped again.
 */
export function NameGrid({
  view,
  ids,
  doneIds,
  doneLabel,
  onPick,
}: {
  view: PlayerView;
  ids: string[];
  doneIds: readonly string[];
  doneLabel: string;
  onPick: (id: string) => void;
}) {
  const done = new Set(doneIds);
  return (
    <ul data-testid="name-grid" className="grid w-full grid-cols-2 gap-2">
      {ids.map((id) => {
        const p = playerOf(view, id);
        if (!p) return null;
        const finished = done.has(id);
        return (
          <li key={id}>
            <button
              type="button"
              disabled={finished}
              aria-label={finished ? `${p.name}, ${doneLabel}` : p.name}
              onClick={() => onPick(id)}
              className={`flex min-h-16 w-full items-center gap-3 rounded-2xl px-3 text-left transition-[background-color,transform] duration-150 active:scale-[0.97] ${
                finished ? 'bg-dusk text-fog' : 'bg-dusk-2 hover:bg-dusk-3'
              }`}
            >
              <Avatar avatar={p.avatar} size={36} dim={finished} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{p.name}</span>
                {finished && (
                  <span className="flex items-center gap-1 text-xs text-glow">
                    <Icon name="check" size={12} />
                    {doneLabel}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The script a word is written in, for its lang attribute and font. */
export function scriptOf(value: string): Language {
  if (/[\u0980-\u09FF]/u.test(value)) return 'bn';
  if (/[\u0900-\u097F]/u.test(value)) return 'hi';
  return 'en';
}

const SCRIPT_FONT: Record<Language, string> = { en: '', bn: 'font-bangla', hi: 'font-hindi' };

/** The word on a card, in the game's card language: one word, never two languages. */
export function WordText({
  word,
  language,
  size = 'lg',
}: {
  word: Text;
  language: Language;
  size?: 'xl' | 'lg' | 'md';
}) {
  const big =
    size === 'xl'
      ? 'text-[clamp(2.5rem,11vw,4.25rem)] text-balance break-words'
      : size === 'lg'
        ? 'text-[2.5rem]'
        : 'text-[1.75rem]';
  const value = textIn(word, language);
  const script = scriptOf(value);
  return (
    <span
      lang={script}
      className={`block ${SCRIPT_FONT[script]} ${big} leading-tight font-bold ${script === 'en' ? 'tracking-[-0.02em]' : ''}`}
    >
      {value}
    </span>
  );
}

/**
 * On an imposter's card when imposters know each other: who the other imposter is. Only ever
 * rendered from the imposter's own card (the engine puts partnerIds on no one else's view).
 */
export function PartnerLine({
  ids,
  players,
  compact = false,
}: {
  ids: readonly string[];
  players: readonly PublicPlayer[];
  compact?: boolean;
}) {
  const { t } = useT();
  const partners = ids
    .map((id) => players.find((p) => p.id === id))
    .filter((p): p is PublicPlayer => !!p);
  if (partners.length === 0) return null;
  return (
    <span
      data-testid="card-partner"
      className={`flex flex-wrap items-center justify-center gap-x-2 gap-y-1 ${compact ? 'text-sm' : 'mt-1 rounded-xl bg-ember/10 px-3 py-2'}`}
    >
      <span className="text-sm opacity-80">{t('reveal.partner')}:</span>
      {partners.map((p) => (
        <span key={p.id} className="inline-flex items-center gap-1.5 font-bold">
          {!compact && <Avatar avatar={p.avatar} size={24} />}
          {p.name}
        </span>
      ))}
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
