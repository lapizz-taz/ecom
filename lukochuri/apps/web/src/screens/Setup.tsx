import { toEnginePack } from '@lukochuri/content';
import { MAX_NAME_LENGTH, MAX_PLAYERS, type Settings } from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useMemo, useState } from 'react';
import { Frame } from '../components/Frame';
import { GameSettings } from '../components/GameSettings';
import { Icon } from '../components/Icon';
import { Button, IconButton, Section, Segmented } from '../components/ui';
import { useT } from '../lib/i18n';
import { checkSetup, finalNames } from '../lib/onePhone';
import { useApp } from '../store/app';

export function Setup() {
  const { t, n } = useT();
  const draft = useApp((s) => s.draft);
  const setDraft = useApp((s) => s.setDraft);
  const groups = useApp((s) => s.groups);
  const saveGroup = useApp((s) => s.saveGroup);
  const deleteGroup = useApp((s) => s.deleteGroup);
  const adult = useApp((s) => s.prefs.adult);
  const startGame = useApp((s) => s.startGame);
  const go = useApp((s) => s.go);
  const customPacks = useApp((s) => s.customPacks);
  const openPacks = useApp((s) => s.openPacks);
  const custom = useMemo(() => customPacks.map(toEnginePack), [customPacks]);
  const [naming, setNaming] = useState<string | null>(null);

  const s = draft.settings;
  const setSettings = (patch: Partial<Settings>) =>
    setDraft((d) => ({ ...d, settings: { ...d.settings, ...patch } }));
  const setNames = (names: string[]) => setDraft((d) => ({ ...d, names }));
  const check = checkSetup(draft);
  const placeholder = (i: number) => t('setup.namePlaceholder', { n: n(i) });

  return (
    <Frame
      title={t('setup.title')}
      lead="back"
      leadLabel={t('common.back')}
      onLead={() => go('home')}
      footer={
        <>
          <AnimatePresence initial={false}>
            {(check.problem || check.warning) && (
              <motion.p
                key={check.problem?.key ?? check.warning}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={`text-center text-sm ${check.problem ? 'text-paper' : 'text-lantern-soft'}`}
              >
                {check.problem
                  ? t(check.problem.key, {
                      min: n(check.problem.vars?.min ?? 0),
                      max: n(check.problem.vars?.max ?? 0),
                    })
                  : t(check.warning!)}
              </motion.p>
            )}
          </AnimatePresence>
          <Button
            variant="primary"
            icon="play"
            className="w-full"
            disabled={!!check.problem}
            onClick={() => startGame(finalNames(draft.names, placeholder))}
          >
            {t('setup.start')}
          </Button>
        </>
      }
    >
      <div className="space-y-9 pt-2">
        {/* Players */}
        <Section
          title={t('setup.players')}
          aside={<span className="tabular text-sm text-fog">{n(draft.names.length)}</span>}
        >
          <ol className="space-y-2">
            <AnimatePresence initial={false}>
              {draft.names.map((name, i) => (
                <motion.li
                  key={i}
                  layout
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="flex items-center gap-2"
                >
                  <span className="tabular grid size-8 shrink-0 place-items-center text-sm font-semibold text-fog">
                    {n(i + 1)}
                  </span>
                  <input
                    value={name}
                    maxLength={MAX_NAME_LENGTH}
                    onChange={(e) =>
                      setNames(draft.names.map((v, j) => (j === i ? e.target.value : v)))
                    }
                    placeholder={placeholder(i + 1)}
                    aria-label={`${t('setup.playerName')} ${n(i + 1)}`}
                    autoComplete="off"
                    enterKeyHint="next"
                    className="min-h-12 min-w-0 flex-1 rounded-2xl bg-dusk-2 px-4 text-[1.0625rem] text-paper placeholder:text-fog focus:bg-dusk-3 focus:outline-none"
                  />
                  <IconButton
                    icon="close"
                    label={t('setup.removePlayer', { name: name || placeholder(i + 1) })}
                    onClick={() => setNames(draft.names.filter((_, j) => j !== i))}
                  />
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button
              icon="plus"
              disabled={draft.names.length >= MAX_PLAYERS}
              onClick={() => setNames([...draft.names, ''])}
            >
              {t('setup.addPlayer')}
            </Button>
            {naming === null ? (
              <Button
                variant="ghost"
                icon="save"
                disabled={draft.names.length === 0}
                onClick={() => setNaming('')}
              >
                {t('setup.saveGroup')}
              </Button>
            ) : (
              <form
                className="flex w-full gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = naming.trim();
                  if (!name) return;
                  saveGroup(name, finalNames(draft.names, placeholder));
                  setNaming(null);
                }}
              >
                <input
                  autoFocus
                  value={naming}
                  maxLength={24}
                  onChange={(e) => setNaming(e.target.value)}
                  placeholder={t('setup.groupName')}
                  aria-label={t('setup.groupName')}
                  className="min-h-12 min-w-0 flex-1 rounded-2xl bg-dusk-2 px-4 text-paper placeholder:text-fog focus:bg-dusk-3 focus:outline-none"
                />
                <Button type="submit" variant="secondary" disabled={!naming.trim()}>
                  {t('common.save')}
                </Button>
                <IconButton
                  icon="close"
                  label={t('common.cancel')}
                  onClick={() => setNaming(null)}
                />
              </form>
            )}
          </div>
          {groups.length > 0 && (
            <div className="space-y-2 pt-1">
              <h3 className="text-sm font-medium text-mist">{t('setup.savedGroups')}</h3>
              <ul className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5">
                {groups.map((g) => (
                  <li key={g.id} className="flex shrink-0 items-center rounded-2xl bg-dusk">
                    <button
                      type="button"
                      onClick={() => setNames(g.names.slice())}
                      className="flex min-h-12 items-center gap-2 pr-1 pl-4 text-left"
                      aria-label={`${t('setup.loadGroup')}: ${g.name}`}
                    >
                      <Icon name="users" size={18} className="text-fog" />
                      <span className="font-semibold">{g.name}</span>
                      <span className="tabular text-sm text-fog">{n(g.names.length)}</span>
                    </button>
                    <IconButton
                      icon="close"
                      className="!size-10"
                      label={`${t('common.delete')}: ${g.name}`}
                      onClick={() => deleteGroup(g.id)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <GameSettings
          custom={custom}
          onMakePack={() => openPacks('setup')}
          settings={s}
          onChange={setSettings}
          adult={adult}
          extra={
            <>
              <Segmented
                label={t('setup.voteStyle')}
                value={draft.voteStyle}
                options={[
                  { value: 'secret', label: t('setup.voteSecret') },
                  { value: 'quick', label: t('setup.voteQuick') },
                ]}
                onChange={(voteStyle) => setDraft((d) => ({ ...d, voteStyle }))}
              />
              <p className="-mt-3 text-sm text-fog">
                {t(draft.voteStyle === 'secret' ? 'setup.voteSecretHint' : 'setup.voteQuickHint')}
              </p>
            </>
          }
        />
      </div>
    </Frame>
  );
}
