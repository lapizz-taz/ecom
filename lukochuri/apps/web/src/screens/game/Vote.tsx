import type { PlayerView } from '@lukochuri/engine';
import { motion } from 'framer-motion';
import { useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Icon } from '../../components/Icon';
import { Button } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { afterVoter, nextVoter, seated, voteOptions } from '../../lib/onePhone';
import { feedback } from '../../lib/feedback';
import { useApp } from '../../store/app';
import { GameFrame, namesOf, playerOf } from './shared';

export function Vote({ view }: { view: PlayerView }) {
  const voteStyle = useApp((s) => s.voteStyle);
  return voteStyle === 'quick' ? <QuickVote view={view} /> : <SecretBallot view={view} />;
}

export function Heading({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const left = useSecondsLeft(view.phaseEndsAt);
  const candidates = view.round?.revoteCandidates;
  return (
    <div className="text-center">
      <h1 className="text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">
        {candidates ? t('vote.revoteTitle') : t('vote.prompt')}
      </h1>
      {candidates && (
        <p className="mt-1 text-mist">
          {t('vote.revotePrompt', { names: namesOf(view, candidates) })}
        </p>
      )}
      {left !== null && view.settings.voteSec > 0 && (
        <p className="tabular mt-1 text-sm text-fog">{t('vote.timeLeft', { n: n(left) })}</p>
      )}
    </div>
  );
}

export function Choices({
  view,
  ids,
  chosen,
  onChoose,
  extra,
}: {
  view: PlayerView;
  ids: string[];
  chosen: string | null;
  onChoose: (id: string) => void;
  extra?: React.ReactNode;
}) {
  return (
    <ul role="radiogroup" className="mt-6 grid w-full grid-cols-2 gap-2">
      {ids.map((id) => {
        const p = playerOf(view, id);
        if (!p) return null;
        const on = chosen === id;
        return (
          <li key={id}>
            <button
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChoose(id)}
              className={`flex min-h-16 w-full items-center gap-3 rounded-2xl px-3 text-left transition-[background-color,box-shadow] duration-200 ${
                on
                  ? 'bg-dusk-3 shadow-[inset_0_0_0_1.5px_var(--color-glow)]'
                  : 'bg-dusk-2 hover:bg-dusk-3'
              }`}
            >
              <Avatar avatar={p.avatar} size={36} ring={on} />
              <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
            </button>
          </li>
        );
      })}
      {extra}
    </ul>
  );
}

function SecretBallot({ view }: { view: PlayerView }) {
  const voter = playerOf(view, nextVoter(view));
  if (!voter || !view.round) return null;
  // Keyed by voter so nobody sees the last person's choice.
  return <Ballot key={voter.id} view={view} voterId={voter.id} />;
}

/** One voter's turn: their name, the choices and one confirm. No separate "I'm ready" step. */
function Ballot({ view, voterId }: { view: PlayerView; voterId: string }) {
  const { t, n } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const [chosen, setChosen] = useState<string | null>(null);
  const voter = playerOf(view, voterId)!;
  const after = playerOf(view, afterVoter(view)) ?? null;
  const left = seated(view).length - (view.round?.votedIds.length ?? 0);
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
          onClick={() => {
            if (!target) return;
            feedback('vote', 'confirm');
            dispatch({ type: 'castVote', voterId: voter.id, targetId: target.id });
          }}
        >
          {target ? t('vote.confirm', { name: target.name }) : t('vote.prompt')}
        </Button>
      }
    >
      <motion.div
        initial={{ opacity: 0, x: 40 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-1 flex-col justify-center"
      >
        <div className="mb-5 text-center">
          <p className="text-mist">{t('reveal.giveTo')}</p>
          <p
            data-testid="pass-name"
            className="mt-1 truncate text-[2rem] leading-tight font-extrabold tracking-[-0.03em]"
          >
            {voter.name}
          </p>
          <p data-testid="pass-after" className="mt-1 truncate text-sm text-fog">
            {after ? t('pass.next', { name: after.name }) : t('pass.last')}
            <span className="sr-only"> · {t('vote.waiting', { count: n(left) })}</span>
          </p>
        </div>
        <Heading view={view} />
        <Choices
          view={view}
          ids={voteOptions(view, voter.id)}
          chosen={chosen}
          onChoose={setChosen}
        />
      </motion.div>
    </GameFrame>
  );
}

function QuickVote({ view }: { view: PlayerView }) {
  const { t } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const [chosen, setChosen] = useState<string | 'tie' | null>(null);
  const ids = view.round?.revoteCandidates ?? seated(view);
  const target = chosen && chosen !== 'tie' ? playerOf(view, chosen) : undefined;

  return (
    <GameFrame
      view={view}
      footer={
        <Button
          variant="primary"
          icon="check"
          className="w-full"
          disabled={chosen === null}
          onClick={() => {
            feedback('vote', 'confirm');
            dispatch({ type: 'decideVote', targetId: chosen === 'tie' ? null : chosen });
          }}
        >
          {target
            ? t('vote.confirm', { name: target.name })
            : chosen === 'tie'
              ? t('vote.quickNobody')
              : t('vote.quickTitle')}
        </Button>
      }
    >
      <div className="flex flex-1 flex-col justify-center">
        <div className="flex justify-center text-glow">
          <Icon name="hand" size={40} />
        </div>
        <h1 className="mt-3 text-center text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">
          {t('vote.quickTitle')}
        </h1>
        <Choices
          view={view}
          ids={ids}
          chosen={chosen === 'tie' ? null : chosen}
          onChoose={setChosen}
          extra={
            <li className="col-span-2">
              <button
                type="button"
                role="radio"
                aria-checked={chosen === 'tie'}
                onClick={() => setChosen('tie')}
                className={`flex min-h-14 w-full items-center justify-center rounded-2xl px-3 font-semibold transition-[background-color,box-shadow] duration-200 ${
                  chosen === 'tie'
                    ? 'bg-dusk-3 shadow-[inset_0_0_0_1.5px_var(--color-glow)]'
                    : 'bg-dusk hover:bg-dusk-2'
                }`}
              >
                {t('vote.quickNobody')}
              </button>
            </li>
          }
        />
      </div>
    </GameFrame>
  );
}
