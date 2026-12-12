import {
  MAX_CLUE_LENGTH,
  type Card,
  type Language,
  type PlayerView,
  type PublicPlayer,
} from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button, TimerRing } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { feedback } from '../../lib/feedback';
import { useT } from '../../lib/i18n';
import { useTable } from '../../lib/table';
import { ClueList } from '../game/ClueList';
import { GameFrame, PartnerLine, playerOf, WordText } from '../game/shared';

/**
 * Online clues. Normal mode: the speaker types a clue or says it out loud; the host can move
 * things on. Ghost round: everyone types at once and the clues appear together.
 */
export function OnlineClues({ view }: { view: PlayerView }) {
  const ghost = view.mode === 'ghostRound';
  return ghost ? <GhostClues view={view} /> : <TurnClues view={view} />;
}

function TurnClues({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act, host } = useTable();
  const left = useSecondsLeft(view.phaseEndsAt);
  const round = view.round;
  const me = view.me;
  const speaker = playerOf(view, round?.currentSpeakerId);
  if (!round || !speaker || !me) return null;
  const mine = me.isMyTurn;

  return (
    <GameFrame
      view={view}
      center={false}
      footer={
        mine ? (
          <ClueInput
            onSend={(text) => act({ type: 'submitClue', playerId: me.id, text })}
            extra={
              <Button
                variant="ghost"
                className="w-full"
                data-testid="said-it"
                onClick={() => {
                  feedback('tap');
                  act({ type: 'nextClue' });
                }}
              >
                {t('clues.saidIt')}
              </Button>
            }
          />
        ) : host ? (
          <>
            <Button
              icon="forward"
              className="w-full"
              onClick={() => {
                feedback('tap');
                act({ type: 'nextClue' });
              }}
            >
              {t('clues.next')}
            </Button>
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => act({ type: 'startDiscussion' })}
            >
              {t('clues.skipToTalk')}
            </Button>
          </>
        ) : null
      }
    >
      <div className="flex flex-col items-center pt-4 text-center">
        <p className="tabular text-sm text-fog">
          {t('clues.round', { n: n(round.clueRound), total: n(round.clueRoundsTotal) })}
        </p>
        <AnimatePresence mode="wait">
          <motion.div
            key={round.clueTurn}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="mt-4 flex flex-col items-center"
          >
            {left !== null && view.settings.clueTimerSec > 0 ? (
              <TimerRing
                left={left}
                total={view.settings.clueTimerSec}
                size={104}
                label={n(left)}
              />
            ) : (
              <Avatar avatar={speaker.avatar} size={80} ring />
            )}
            <h1
              data-testid="speaker"
              aria-live="polite"
              className="mt-4 max-w-[18ch] text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance"
            >
              {mine ? t('clues.yourTurn') : t('clues.speaking', { name: speaker.name })}
            </h1>
          </motion.div>
        </AnimatePresence>
        {me.card && (
          <CardChip card={me.card} language={view.settings.language} players={view.players} />
        )}
      </div>
      <ClueList view={view} />
    </GameFrame>
  );
}

function GhostClues({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act } = useTable();
  const left = useSecondsLeft(view.phaseEndsAt);
  const round = view.round;
  const me = view.me;
  if (!round || !me) return null;
  const playing = round.order.includes(me.id);
  const sent = round.clues.filter((c) => c.round === round.clueRound).length;
  const waiting = Math.max(0, round.order.length - sent);

  return (
    <GameFrame
      view={view}
      center={false}
      footer={
        playing && !me.hasSubmittedClue ? (
          <ClueInput onSend={(text) => act({ type: 'submitClue', playerId: me.id, text })} />
        ) : (
          <p className="tabular py-3 text-center text-mist" role="status">
            {me.hasSubmittedClue
              ? t('clues.ghostSent')
              : t('clues.ghostWaiting', { count: n(waiting) })}
          </p>
        )
      }
    >
      <div className="flex flex-col items-center pt-4 text-center">
        <p className="tabular text-sm text-fog">
          {t('clues.round', { n: n(round.clueRound), total: n(round.clueRoundsTotal) })}
        </p>
        {left !== null && view.settings.clueTimerSec > 0 && (
          <div className="mt-4">
            <TimerRing left={left} total={view.settings.clueTimerSec} size={96} label={n(left)} />
          </div>
        )}
        <h1 className="mt-4 max-w-[20ch] text-[1.5rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">
          {t('clues.ghostPrompt')}
        </h1>
        {me.hasSubmittedClue && (
          <p className="tabular mt-2 text-sm text-fog">
            {t('clues.ghostWaiting', { count: n(waiting) })}
          </p>
        )}
        {me.card && (
          <CardChip card={me.card} language={view.settings.language} players={view.players} />
        )}
      </div>
      <ClueList view={view} />
    </GameFrame>
  );
}

/** The clue box with Send; `extra` goes under it. */
function ClueInput({ onSend, extra }: { onSend: (text: string) => void; extra?: React.ReactNode }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const send = () => {
    if (!text.trim()) return;
    feedback('tap');
    onSend(text.trim());
    setText('');
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="flex gap-2">
        <input
          value={text}
          maxLength={MAX_CLUE_LENGTH}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('clues.typeClue')}
          aria-label={t('clues.typeClue')}
          autoComplete="off"
          enterKeyHint="send"
          data-testid="clue-input"
          className="min-h-14 min-w-0 flex-1 rounded-2xl bg-dusk-2 px-5 text-lg font-semibold text-paper placeholder:font-normal placeholder:text-fog focus:bg-dusk-3 focus:outline-none"
        />
        <Button type="submit" variant="primary" disabled={!text.trim()} data-testid="send-clue">
          {t('clues.send')}
        </Button>
      </div>
      {extra}
    </form>
  );
}

/** Hold to glance at your own card again during the clues. */
function CardChip({
  card,
  language,
  players,
}: {
  card: Card;
  language: Language;
  players: readonly PublicPlayer[];
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (card.kind === 'spectator') return null;
  return (
    <button
      type="button"
      data-testid="peek-chip"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setOpen(true);
      }}
      onPointerUp={() => setOpen(false)}
      onPointerCancel={() => setOpen(false)}
      onLostPointerCapture={() => setOpen(false)}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && setOpen(true)}
      onKeyUp={() => setOpen(false)}
      onBlur={() => setOpen(false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`no-callout mt-5 min-h-12 min-w-44 rounded-2xl px-5 py-2 transition-colors ${
        open && card.kind === 'imposter' ? 'bg-lantern text-ember' : 'bg-dusk-2 text-mist'
      }`}
    >
      {open ? (
        card.kind === 'word' ? (
          <WordText word={card.word} language={language} size="md" />
        ) : (
          <span className="flex flex-col items-center gap-0.5">
            <span className="font-bold">{t('reveal.youAreImposter')}</span>
            <PartnerLine ids={card.partnerIds} players={players} compact />
          </span>
        )
      ) : (
        <span className="text-sm font-semibold">{t('online.peekCard')}</span>
      )}
    </button>
  );
}
