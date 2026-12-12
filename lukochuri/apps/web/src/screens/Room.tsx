import type { Phase, PlayerView } from '@lukochuri/engine';
import type { MessageKey } from '@lukochuri/content/i18n';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Frame } from '../components/Frame';
import { Mascot } from '../components/Mascot';
import { Button, Toast } from '../components/ui';
import { useWakeLock } from '../lib/device';
import { buzz } from '../lib/feedback';
import { errorKey, useT } from '../lib/i18n';
import { usePhaseSounds } from '../lib/phaseSounds';
import { TableProvider, type Table } from '../lib/table';
import { useApp } from '../store/app';
import { useOnline, type ClosedReason } from '../store/online';
import { Discussion } from './game/Discussion';
import { GameOver } from './game/GameOver';
import { Result } from './game/Result';
import { Scores } from './game/Scores';
import { Lobby } from './online/Lobby';
import { OnlineClues } from './online/OnlineClues';
import { OnlineLastGasp } from './online/OnlineLastGasp';
import { OnlineReveal } from './online/OnlineReveal';
import { OnlineVote } from './online/OnlineVote';

const SCREENS: Record<Phase, (props: { view: PlayerView }) => React.ReactNode> = {
  lobby: Lobby,
  reveal: OnlineReveal,
  clues: OnlineClues,
  discussion: Discussion,
  vote: OnlineVote,
  revote: OnlineVote,
  result: Result,
  lastGasp: OnlineLastGasp,
  scoreboard: Scores,
  gameOver: GameOver,
};

const CLOSED: Record<ClosedReason, MessageKey> = {
  LEFT: 'online.closed.LEFT',
  EXPIRED: 'online.closed.EXPIRED',
  REPLACED: 'online.closed.REPLACED',
  REMOVED: 'online.closed.REMOVED',
  NOT_FOUND: 'online.roomNotFound',
  FULL: 'online.roomFull',
  INVALID_NAME: 'online.nameNeeded',
};

/**
 * An online room. The server runs the game; this phone connects with its seat token, shows the
 * screen for the phase in the view it gets, and sends what the player taps.
 */
export function Room() {
  const { t } = useT();
  const room = useApp((s) => s.room);
  const name = useApp((s) => s.onlineName);
  const askLeave = useApp((s) => s.askLeave);
  const exitRoom = useApp((s) => s.exitRoom);
  const go = useApp((s) => s.go);
  const status = useOnline((s) => s.status);
  const view = useOnline((s) => s.view);
  const meId = useOnline((s) => s.meId);
  const offset = useOnline((s) => s.offset);
  const closed = useOnline((s) => s.closed);
  const failures = useOnline((s) => s.failures);
  const error = useOnline((s) => s.error);
  const clearError = useOnline((s) => s.clearError);
  const connect = useOnline((s) => s.connect);
  const act = useOnline((s) => s.act);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (room) connect(room, name);
    else go('online');
  }, [room, name, connect, go]);

  const host = !!view?.me?.isHost;
  const table = useMemo<Table>(
    () => ({
      online: true,
      act,
      host,
      meId,
      offset,
      leave: () => askLeave(true),
      playAgain: () => act({ type: 'playAgain' }),
      exit: exitRoom,
    }),
    [act, host, meId, offset, askLeave, exitRoom],
  );

  // "Rafi is the host now": when the host changes after the first view.
  const hostId = view?.players.find((p) => p.isHost)?.id ?? null;
  const lastHost = useRef(hostId);
  useEffect(() => {
    if (lastHost.current && hostId && lastHost.current !== hostId) {
      const p = view?.players.find((x) => x.id === hostId);
      if (p)
        setNotice(hostId === meId ? t('online.youAreHost') : t('online.newHost', { name: p.name }));
    }
    lastHost.current = hostId;
  }, [hostId, meId, view, t]);

  // A buzz when it becomes this player's turn to give a clue.
  const myTurn = !!view?.me?.isMyTurn;
  useEffect(() => {
    if (myTurn) buzz('confirm');
  }, [myTurn]);

  const playing = !!view && view.phase !== 'lobby' && view.phase !== 'gameOver';
  useWakeLock(playing && status !== 'closed');
  usePhaseSounds(view);

  if (status === 'closed' && closed) {
    return (
      <Frame center>
        <div className="flex flex-col items-center text-center" data-testid="room-closed">
          <Mascot size={112} mood="peek" />
          <p className="mt-6 max-w-[26ch] text-xl font-semibold text-balance">
            {t(CLOSED[closed])}
          </p>
          <div className="mt-8 grid w-full gap-2">
            <Button variant="primary" className="w-full" onClick={() => exitRoom('online')}>
              {t('online.joinAnother')}
            </Button>
            <Button variant="ghost" icon="home" className="w-full" onClick={() => exitRoom()}>
              {t('over.home')}
            </Button>
          </div>
        </div>
      </Frame>
    );
  }

  if (!view) {
    const down = failures >= 3;
    return (
      <Frame lead="close" leadLabel={t('leave.title')} onLead={() => exitRoom('online')} center>
        <div className="flex flex-col items-center text-center" role="status">
          <motion.div
            animate={down ? { opacity: 1 } : { opacity: [0.55, 1, 0.55] }}
            transition={{ duration: 1.8, repeat: down ? 0 : Infinity, ease: 'easeInOut' }}
          >
            <Mascot size={112} mood="peek" />
          </motion.div>
          <p className="mt-6 max-w-[28ch] text-lg text-balance text-mist">
            {down ? t('online.serverDown') : t('online.connecting')}
          </p>
          {down && room && (
            <Button className="mt-6" onClick={() => connect(room, name)}>
              {t('common.retry')}
            </Button>
          )}
        </div>
      </Frame>
    );
  }

  const Screen = SCREENS[view.phase];
  const errorText = error ? t(errorKey(error.code)) : null;
  return (
    <TableProvider value={table}>
      <Screen key={`${view.round?.number ?? 0}-${view.phase}`} view={view} />
      <Banner
        text={
          status === 'reconnecting'
            ? t('online.reconnecting')
            : view.paused
              ? `${t('online.waitingForPlayers')}. ${t('online.waitingForPlayersHint')}`
              : null
        }
      />
      <Toast message={errorText} onDone={clearError} />
      <Toast message={notice} onDone={() => setNotice(null)} />
    </TableProvider>
  );
}

/** A slim strip under the top bar for "Reconnecting…" and "Waiting for players". */
function Banner({ text }: { text: string | null }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center safe-top">
      <AnimatePresence>
        {text && (
          <motion.p
            role="status"
            data-testid="room-banner"
            initial={{ y: -12, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -12, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="mt-16 flex max-w-[22rem] items-center gap-2 rounded-full bg-dusk-3 px-4 py-2 text-sm font-medium text-paper shadow-[0_12px_32px_-12px_rgb(0_0_0/0.7)]"
          >
            <span
              className="size-2 shrink-0 animate-pulse rounded-full bg-lantern"
              aria-hidden="true"
            />
            {text}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
