import type { Card, Language, PlayerView, PublicPlayer } from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { Mascot } from '../../components/Mascot';
import { Button } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { seated } from '../../lib/onePhone';
import { feedback } from '../../lib/feedback';
import { useApp, usePrivateView } from '../../store/app';
import { GameFrame, NameGrid, PartnerLine, playerOf, WordText } from './shared';

/**
 * Seeing the cards with one phone: everyone's name on one screen. Tap your name, hold the card to
 * see it, tap Done and the names come back for the next person, in any order.
 */
export function Reveal({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const [holder, setHolder] = useState<string | null>(null);
  const [peeked, setPeeked] = useState(false);
  const mine = usePrivateView(holder);
  if (!view.round) return null;

  const ids = seated(view);
  const doneIds = view.round.revealedIds;
  const player = playerOf(view, holder);
  const card = player && !doneIds.includes(player.id) ? mine?.me?.card : undefined;

  if (player && card) {
    // The whole phone is the card: hold anywhere on it to see the word.
    return (
      <motion.div
        key={player.id}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="safe-top safe-bottom mx-auto flex h-dvh w-full max-w-md flex-col gap-3 px-3 pb-3"
      >
        <h1
          data-testid="pass-name"
          className="truncate px-2 pt-1 text-center text-[1.75rem] leading-tight font-extrabold tracking-[-0.03em]"
        >
          {player.name}
        </h1>
        <PeekCard
          fill
          card={card}
          language={view.settings.language}
          players={view.players}
          onPeek={() => setPeeked(true)}
        />
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => setHolder(null)}>
            {t('reveal.notMe')}
          </Button>
          <Button
            variant="primary"
            icon="check"
            className="flex-[2]"
            disabled={!peeked}
            onClick={() => {
              feedback('pass');
              setHolder(null);
              dispatch({ type: 'revealDone', playerId: player.id });
            }}
          >
            {t('reveal.done')}
          </Button>
        </div>
      </motion.div>
    );
  }

  const done = doneIds.length;
  const notices = done === 0 ? view.round.notices : [];
  const reshuffled = done === 0 && view.round.deckReshuffled;
  return (
    <GameFrame view={view}>
      <div className="flex flex-1 flex-col justify-center">
        <div className="mb-6 text-center">
          <div className="flex justify-center">
            <Mascot size={72} mood="peek" />
          </div>
          <h1 className="mt-3 text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">
            {t('reveal.tapYourName')}
          </h1>
          <p className="tabular mt-2 text-sm text-fog" aria-live="polite">
            {t('reveal.progress', { done: n(done), total: n(ids.length) })}
          </p>
        </div>
        <NameGrid
          view={view}
          ids={ids}
          doneIds={doneIds}
          doneLabel={t('reveal.seen')}
          onPick={(id) => {
            feedback('tap');
            setPeeked(false);
            setHolder(id);
          }}
        />
        {(notices.length > 0 || reshuffled) && (
          <div className="mt-6 space-y-1 rounded-2xl bg-dusk-2 px-4 py-3 text-sm text-lantern-soft">
            {reshuffled && <p>{t('notice.reshuffled')}</p>}
            {notices.map((code) => (
              <p key={code}>{t(`notice.${code}`)}</p>
            ))}
          </div>
        )}
      </div>
    </GameFrame>
  );
}

/** The secret card: visible only while pressed. Letting go hides it again. */
export function PeekCard({
  card,
  language,
  players,
  onPeek,
  fill = false,
}: {
  card: Card;
  language: Language;
  /** To name a fellow imposter on the card. */
  players: readonly PublicPlayer[];
  onPeek: () => void;
  /** Fill the space it is given (the whole screen on one phone) instead of a card shape. */
  fill?: boolean;
}) {
  const { t, text } = useT();
  const [open, setOpen] = useState(false);
  const show = (v: boolean) => {
    setOpen((was) => {
      if (v && !was) feedback('peek', 'peek');
      return v;
    });
    if (v) onPeek();
  };
  const imposter = card.kind === 'imposter';

  return (
    <button
      type="button"
      data-testid="peek-card"
      aria-label={t('reveal.holdToPeek')}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        show(true);
      }}
      onPointerUp={() => show(false)}
      onPointerCancel={() => show(false)}
      onLostPointerCapture={() => show(false)}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          show(true);
        }
      }}
      onKeyUp={() => show(false)}
      onBlur={() => show(false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`no-callout relative w-full overflow-hidden ${
        fill
          ? 'min-h-0 flex-1'
          : 'aspect-[3/4] max-w-[min(16rem,calc((100svh-360px)*0.75))] active:scale-[0.985]'
      } rounded-[var(--radius-card)] shadow-[0_24px_48px_-16px_rgb(0_0_0/0.7)] transition-[background-color,transform] duration-200 ${
        open && imposter ? 'bg-lantern text-ember' : 'bg-dusk-2 text-paper'
      }`}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {open ? (
          <motion.div
            key="face"
            data-testid="card-face"
            initial={{ opacity: 0, filter: 'blur(10px)', scale: 1.04 }}
            animate={{ opacity: 1, filter: 'blur(0px)', scale: 1 }}
            exit={{ opacity: 0, filter: 'blur(10px)' }}
            transition={{ duration: 0.18 }}
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"
          >
            {card.kind === 'word' && (
              <>
                <span className="sr-only">{t('reveal.yourWord')}</span>
                <span data-testid="card-word">
                  <WordText word={card.word} language={language} size={fill ? 'xl' : 'lg'} />
                </span>
                <span className="mt-2 text-sm text-mist">
                  {card.pack.emoji} {text(card.pack.name)}
                </span>
              </>
            )}
            {card.kind === 'imposter' && (
              <>
                <Mascot
                  size={(card.partnerIds.length > 0 ? 64 : 88) * (fill ? 1.4 : 1)}
                  mood="sly"
                  tone="light"
                />
                <span
                  data-testid="card-imposter"
                  className={`${fill ? 'text-[2.5rem]' : 'text-[1.75rem]'} leading-tight font-extrabold text-balance`}
                >
                  {t('reveal.youAreImposter')}
                </span>
                <span className="text-sm">
                  {t('reveal.category')}:{' '}
                  <strong>
                    {card.pack.emoji} {text(card.pack.name)}
                  </strong>
                </span>
                {card.hint && (
                  <span className="text-sm">
                    {t('reveal.hint')}: <strong>{text(card.hint)}</strong>
                  </span>
                )}
                <span className="mt-1 text-sm text-pretty opacity-80">{t('reveal.blendIn')}</span>
                <PartnerLine ids={card.partnerIds} players={players} />
              </>
            )}
            {card.kind === 'spectator' && (
              <span className="text-mist">{t('reveal.spectator')}</span>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="back"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="absolute inset-0 flex flex-col items-center justify-center gap-5 p-6 text-center"
          >
            <Mascot size={fill ? 144 : 104} />
            <span
              className={`max-w-[16ch] font-semibold text-balance text-mist ${fill ? 'text-xl' : ''}`}
            >
              {t('reveal.holdToPeek')}
            </span>
            {fill && <span className="text-sm text-fog">{t('reveal.releaseToHide')}</span>}
          </motion.div>
        )}
      </AnimatePresence>
    </button>
  );
}
