import type { PlayerView } from '@lukochuri/engine';
import { useState } from 'react';
import { Mascot } from '../../components/Mascot';
import { Button } from '../../components/ui';
import { feedback } from '../../lib/feedback';
import { useT } from '../../lib/i18n';
import { seated } from '../../lib/onePhone';
import { useTable } from '../../lib/table';
import { PeekCard } from '../game/Reveal';
import { GameFrame } from '../game/shared';

/** Online: everyone looks at their own card on their own phone, then taps "Seen it". */
export function OnlineReveal({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act } = useTable();
  const [peeked, setPeeked] = useState(false);
  const me = view.me;
  const round = view.round;
  if (!me || !round) return null;

  const left = seated(view).length - round.revealedIds.length;
  const waiting = (
    <p className="tabular text-center text-sm text-fog">
      {t('reveal.waiting', { count: n(left) })}
    </p>
  );

  if (me.spectator || !me.card || me.card.kind === 'spectator') {
    return (
      <GameFrame view={view} footer={waiting}>
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <Mascot size={112} mood="peek" />
          <p className="mt-6 max-w-[26ch] text-lg text-balance text-mist">
            {t('reveal.spectator')}
          </p>
        </div>
      </GameFrame>
    );
  }

  return (
    <GameFrame
      view={view}
      footer={
        me.hasRevealed ? (
          <div role="status" className="py-3">
            {waiting}
          </div>
        ) : (
          <Button
            variant="primary"
            icon="check"
            className="w-full"
            disabled={!peeked}
            data-testid="seen-it"
            onClick={() => {
              feedback('pass');
              act({ type: 'revealDone', playerId: me.id });
            }}
          >
            {t('reveal.seen')}
          </Button>
        )
      }
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-6">
        <PeekCard
          card={me.card}
          language={view.settings.language}
          players={view.players}
          onPeek={() => setPeeked(true)}
        />
        <p className="text-center text-sm text-fog">{t('reveal.releaseToHide')}</p>
      </div>
    </GameFrame>
  );
}
