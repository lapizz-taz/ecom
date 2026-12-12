import type { PlayerView } from '@lukochuri/engine';
import { motion } from 'framer-motion';
import { Avatar } from '../../components/Avatar';
import { useT } from '../../lib/i18n';
import { useTable } from '../../lib/table';
import { playerOf } from './shared';

/** Every clue given this round, newest last. Ghost clues still hidden show as such. */
export function ClueList({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { meId } = useTable();
  const clues = view.round?.clues ?? [];
  if (clues.length === 0) return null;
  return (
    <section className="mt-8" aria-labelledby="clues-so-far">
      <h2 id="clues-so-far" className="mb-2 text-sm font-semibold text-fog">
        {t('clues.cluesSoFar')}
      </h2>
      <ol className="space-y-1.5" data-testid="clue-list">
        {clues.map((c, i) => {
          const p = playerOf(view, c.playerId);
          return (
            <motion.li
              key={`${c.playerId}-${c.round}-${i}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex min-h-12 items-center gap-3 rounded-2xl bg-dusk px-3 py-2"
            >
              {p && <Avatar avatar={p.avatar} size={28} />}
              <span className="w-20 shrink-0 truncate text-sm text-mist">
                {c.playerId === meId ? t('common.you') : (p?.name ?? '?')}
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold">
                {c.hidden ? (
                  <span className="font-normal text-fog italic">{t('clues.hidden')}</span>
                ) : c.text ? (
                  c.text
                ) : (
                  <span className="font-normal text-fog">{t('clues.spoken')}</span>
                )}
              </span>
              <span className="tabular text-xs text-fog" aria-hidden="true">
                {n(c.round)}
              </span>
            </motion.li>
          );
        })}
      </ol>
    </section>
  );
}
