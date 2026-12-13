import type { Card, Language, PlayerView, PublicPlayer } from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { Mascot } from '../../components/Mascot';
import { Button } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { afterReveal, nextToReveal, seated } from '../../lib/onePhone';
import { feedback } from '../../lib/feedback';
import { useApp, usePrivateView } from '../../store/app';
import { GameFrame, PartnerLine, playerOf, WordText } from './shared';

export function Reveal({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const nextId = nextToReveal(view);
  // Who has looked at the card on screen now; the key below resets it for the next player.
  const [peeked, setPeeked] = useState<string | null>(null);
  const mine = usePrivateView(nextId ?? null);
  const player = playerOf(view, nextId);
  if (!player || !view.round || !mine?.me?.card) return null;

  const total = seated(view).length;
  const done = view.round.revealedIds.length;
  const notices = done === 0 ? view.round.notices : [];
  const reshuffled = done === 0 && view.round.deckReshuffled;
  const after = playerOf(view, afterReveal(view)) ?? null;

  // One screen per player: whose turn it is, and their covered card. Hold to see, then pass on.
  return (
    <GameFrame
      view={view}
      footer={
        <Button
          variant="primary"
          className="w-full"
          disabled={peeked !== player.id}
          onClick={() => {
            feedback('pass');
            dispatch({ type: 'revealDone', playerId: player.id });
          }}
        >
          {t('reveal.next')}
        </Button>
      }
    >
      {/* No exit animation: the next player's card must be the one on screen at once. */}
      <motion.div
        key={player.id}
        initial={{ opacity: 0, x: 40 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-1 flex-col items-center justify-center gap-5 text-center"
      >
        <div>
          <p className="text-mist">{t('reveal.giveTo')}</p>
          <h1
            data-testid="pass-name"
            className="mt-1 max-w-[14ch] truncate text-[2.25rem] leading-tight font-extrabold tracking-[-0.03em]"
          >
            {player.name}
          </h1>
          <p data-testid="pass-after" className="mt-1 max-w-[24ch] truncate text-sm text-fog">
            {after ? t('pass.next', { name: after.name }) : t('pass.last')}
          </p>
        </div>
        <PeekCard
          card={mine.me.card}
          language={view.settings.language}
          players={view.players}
          onPeek={() => setPeeked(player.id)}
        />
        <Progress done={done} total={total} />
        {(notices.length > 0 || reshuffled) && (
          <div className="space-y-1 rounded-2xl bg-dusk-2 px-4 py-3 text-sm text-lantern-soft">
            {reshuffled && <p>{t('notice.reshuffled')}</p>}
            {notices.map((code) => (
              <p key={code}>{t(`notice.${code}`)}</p>
            ))}
          </div>
        )}
        <p className="sr-only">{t('reveal.waiting', { count: n(total - done) })}</p>
      </motion.div>
    </GameFrame>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="flex gap-1.5" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`h-1.5 w-5 rounded-full transition-colors ${i < done ? 'bg-lantern' : 'bg-dusk-3'}`}
        />
      ))}
    </div>
  );
}

/** The secret card: visible only while pressed. Letting go hides it again. */
export function PeekCard({
  card,
  language,
  players,
  onPeek,
}: {
  card: Card;
  language: Language;
  /** To name a fellow imposter on the card. */
  players: readonly PublicPlayer[];
  onPeek: () => void;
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
      className={`no-callout relative aspect-[3/4] w-full max-w-[min(16rem,calc((100svh-330px)*0.75))] overflow-hidden rounded-[var(--radius-card)] shadow-[0_24px_48px_-16px_rgb(0_0_0/0.7)] transition-[background-color,transform] duration-200 active:scale-[0.985] ${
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
                  <WordText word={card.word} language={language} />
                </span>
                <span className="mt-2 text-sm text-mist">
                  {card.pack.emoji} {text(card.pack.name)}
                </span>
              </>
            )}
            {card.kind === 'imposter' && (
              <>
                <Mascot size={card.partnerIds.length > 0 ? 64 : 88} mood="sly" tone="light" />
                <span
                  data-testid="card-imposter"
                  className="text-[1.75rem] leading-tight font-extrabold text-balance"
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
            <Mascot size={104} />
            <span className="max-w-[16ch] font-semibold text-balance text-mist">
              {t('reveal.holdToPeek')}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </button>
  );
}
