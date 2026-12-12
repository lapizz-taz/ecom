import type { PlayerView } from '@lukochuri/engine';
import { motion } from 'framer-motion';
import { Avatar } from '../../components/Avatar';
import { Icon, type IconName } from '../../components/Icon';
import { Mascot } from '../../components/Mascot';
import { Button } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useTable } from '../../lib/table';
import { GameFrame, namesOf, playerOf } from './shared';

export function GameOver({ view }: { view: PlayerView }) {
  const { t, tc, n } = useT();
  const { host, playAgain, exit } = useTable();
  const summary = view.summary;
  if (!summary) return null;

  const winners = summary.mvpIds;
  const champ = winners.length === 1 ? playerOf(view, winners[0]) : undefined;
  const awards: { icon: IconName; title: string; hint: string; ids: string[] }[] = [
    { icon: 'trophy', title: t('over.mvp'), hint: t('over.mvpHint'), ids: summary.mvpIds },
    {
      icon: 'mask',
      title: t('over.bestLiar'),
      hint: t('over.bestLiarHint'),
      ids: summary.bestLiarIds,
    },
    {
      icon: 'eye',
      title: t('over.sharpEye'),
      hint: t('over.sharpEyeHint'),
      ids: summary.sharpEyeIds,
    },
  ];

  return (
    <GameFrame
      view={view}
      center={false}
      footer={
        <>
          {host && (
            <Button variant="primary" icon="play" className="w-full" onClick={playAgain}>
              {t('over.playAgain')}
            </Button>
          )}
          <Button
            variant={host ? 'ghost' : 'secondary'}
            icon="home"
            className="w-full"
            onClick={exit}
          >
            {t('over.home')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center pt-6 text-center">
        <motion.div
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
        >
          {champ ? (
            <Avatar avatar={champ.avatar} size={96} ring />
          ) : (
            <Mascot size={110} mood="caught" />
          )}
        </motion.div>
        <h1
          data-testid="winner"
          className="mt-5 text-[2.25rem] leading-tight font-extrabold tracking-[-0.03em] text-balance"
        >
          {champ ? t('over.winner', { name: champ.name }) : t('over.tie')}
        </h1>
      </div>

      <ul className="mt-8 grid grid-cols-3 gap-2">
        {awards.map((a) => (
          <li
            key={a.title}
            className="flex flex-col items-center rounded-2xl bg-dusk-2 px-2 py-4 text-center"
          >
            <Icon name={a.icon} size={24} className="text-glow" />
            <span className="mt-2 text-sm font-bold">{a.title}</span>
            <span className="mt-1 line-clamp-2 min-h-[2.5em] text-sm font-semibold break-words text-paper">
              {a.ids.length ? namesOf(view, a.ids) : '—'}
            </span>
            <span className="mt-1 text-xs text-fog">{a.hint}</span>
          </li>
        ))}
      </ul>

      <ol className="mt-6 space-y-2">
        {summary.players.map((p, i) => (
          <li key={p.id} className="flex min-h-14 items-center gap-3 rounded-2xl bg-dusk px-4">
            <span className="tabular w-5 text-center font-semibold text-fog">{n(i + 1)}</span>
            <Avatar avatar={p.avatar} size={32} />
            <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
            <span className="tabular font-bold">{tc('scores.points', p.score)}</span>
          </li>
        ))}
      </ol>
    </GameFrame>
  );
}
