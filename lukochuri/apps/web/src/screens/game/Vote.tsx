import type { PlayerView } from '@lukochuri/engine';
import { motion } from 'framer-motion';
import { useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Icon } from '../../components/Icon';
import { Button } from '../../components/ui';
import { useSecondsLeft } from '../../lib/clock';
import { useT } from '../../lib/i18n';
import { seated, voteOptions } from '../../lib/onePhone';
import { feedback } from '../../lib/feedback';
import { useApp } from '../../store/app';
import { GameFrame, NameGrid, namesOf, playerOf } from './shared';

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

/** The vote on the phone: everyone's name; tap yours, pick, confirm, and the names come back. */
function SecretBallot({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const [holder, setHolder] = useState<string | null>(null);
  if (!view.round) return null;
  const ids = seated(view);
  const doneIds = view.round.votedIds;
  if (holder && !doneIds.includes(holder) && playerOf(view, holder)) {
    return <Ballot key={holder} view={view} voterId={holder} onClose={() => setHolder(null)} />;
  }
  return (
    <GameFrame view={view}>
      <div className="flex flex-1 flex-col justify-center">
        <div className="mb-6 text-center">
          <Heading view={view} />
          <p className="mt-3 font-semibold text-mist">{t('vote.tapYourName')}</p>
          <p className="tabular mt-1 text-sm text-fog" aria-live="polite">
            {t('vote.progress', { done: n(doneIds.length), total: n(ids.length) })}
          </p>
        </div>
        <NameGrid
          view={view}
          ids={ids}
          doneIds={doneIds}
          doneLabel={t('vote.voted')}
          onPick={(id) => {
            feedback('tap');
            setHolder(id);
          }}
        />
      </div>
    </GameFrame>
  );
}

/** One voter's private moment: the choices and one confirm, then back to the names. */
function Ballot({
  view,
  voterId,
  onClose,
}: {
  view: PlayerView;
  voterId: string;
  onClose: () => void;
}) {
  const { t } = useT();
  const dispatch = useApp((s) => s.dispatch);
  const [chosen, setChosen] = useState<string | null>(null);
  const voter = playerOf(view, voterId)!;
  const target = playerOf(view, chosen);
  return (
    <GameFrame
      view={view}
      footer={
        <>
          <Button
            variant="primary"
            icon="check"
            className="w-full"
            disabled={!target}
            onClick={() => {
              if (!target) return;
              feedback('vote', 'confirm');
              onClose();
              dispatch({ type: 'castVote', voterId: voter.id, targetId: target.id });
            }}
          >
            {target ? t('vote.confirm', { name: target.name }) : t('vote.prompt')}
          </Button>
          <Button variant="ghost" className="w-full" onClick={onClose}>
            {t('reveal.notMe')}
          </Button>
        </>
      }
    >
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-1 flex-col justify-center"
      >
        <p
          data-testid="pass-name"
          className="mb-4 truncate text-center text-[2rem] leading-tight font-extrabold tracking-[-0.03em]"
        >
          {voter.name}
        </p>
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
