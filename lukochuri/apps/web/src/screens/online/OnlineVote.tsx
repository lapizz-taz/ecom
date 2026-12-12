import type { PlayerView } from '@lukochuri/engine';
import { motion } from 'framer-motion';
import { useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Mascot } from '../../components/Mascot';
import { Button } from '../../components/ui';
import { feedback } from '../../lib/feedback';
import { useT } from '../../lib/i18n';
import { seated, voteOptions } from '../../lib/onePhone';
import { useTable } from '../../lib/table';
import { GameFrame, playerOf } from '../game/shared';
import { Choices, Heading } from '../game/Vote';

/** Online: everyone votes on their own phone; votes stay hidden until the result. */
export function OnlineVote({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act } = useTable();
  const [chosen, setChosen] = useState<string | null>(null);
  const me = view.me;
  const round = view.round;
  if (!me || !round) return null;

  const left = seated(view).length - round.votedIds.length;
  const waiting = (
    <p className="tabular py-3 text-center text-sm text-fog" role="status">
      {t('vote.waiting', { count: n(left) })}
    </p>
  );
  const voting = round.order.includes(me.id) && !me.spectator;

  if (!voting || me.hasVoted) {
    const target = playerOf(view, me.myVote);
    return (
      <GameFrame view={view} footer={waiting}>
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex flex-1 flex-col items-center justify-center text-center"
        >
          {target ? (
            <>
              <Avatar avatar={target.avatar} size={96} ring />
              <p className="mt-5 text-sm text-fog">{t('vote.cast')}</p>
              <h1
                className="mt-1 max-w-[18ch] text-[1.75rem] leading-tight font-extrabold text-balance"
                data-testid="my-vote"
              >
                {t('vote.yourVote', { name: target.name })}
              </h1>
            </>
          ) : (
            <>
              <Mascot size={112} mood="peek" />
              <p className="mt-6 max-w-[26ch] text-lg text-balance text-mist">
                {t('vote.notVoting')}
              </p>
            </>
          )}
        </motion.div>
      </GameFrame>
    );
  }

  const target = playerOf(view, chosen);
  return (
    <GameFrame
      view={view}
      footer={
        <Button
          variant="primary"
          icon="check"
          className="w-full"
          disabled={!target}
          data-testid="cast-vote"
          onClick={() => {
            if (!target) return;
            feedback('vote', 'confirm');
            act({ type: 'castVote', voterId: me.id, targetId: target.id });
          }}
        >
          {target ? t('vote.confirm', { name: target.name }) : t('vote.prompt')}
        </Button>
      }
    >
      <div className="flex flex-1 flex-col justify-center">
        <Heading view={view} />
        <Choices view={view} ids={voteOptions(view, me.id)} chosen={chosen} onChoose={setChosen} />
      </div>
    </GameFrame>
  );
}
