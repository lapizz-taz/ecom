import { BUILT_IN_PACKS, isPackLocked } from '@lukochuri/content';
import {
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MODE_PRESETS,
  MODES,
  ROUND_OPTIONS,
  type Mode,
  type Settings,
} from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { Frame } from '../components/Frame';
import { Icon } from '../components/Icon';
import { Button, IconButton, Section, Segmented, Switch } from '../components/ui';
import { useT } from '../lib/i18n';
import { checkSetup, finalNames } from '../lib/onePhone';
import { useApp } from '../store/app';

export function Setup() {
  const { t, tc, n, text } = useT();
  const draft = useApp((s) => s.draft);
  const setDraft = useApp((s) => s.setDraft);
  const groups = useApp((s) => s.groups);
  const saveGroup = useApp((s) => s.saveGroup);
  const deleteGroup = useApp((s) => s.deleteGroup);
  const adult = useApp((s) => s.prefs.adult);
  const startGame = useApp((s) => s.startGame);
  const go = useApp((s) => s.go);
  const [more, setMore] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);

  const s = draft.settings;
  const setSettings = (patch: Partial<Settings>) =>
    setDraft((d) => ({ ...d, settings: { ...d.settings, ...patch } }));
  const setNames = (names: string[]) => setDraft((d) => ({ ...d, names }));
  const check = checkSetup(draft);
  const placeholder = (i: number) => t('setup.namePlaceholder', { n: n(i) });
  const packs = BUILT_IN_PACKS.filter((p) => adult || !p.adult);

  const chooseMode = (mode: Mode) => setSettings({ mode, ...MODE_PRESETS[mode] });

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

        {/* Mode */}
        <Section title={t('setup.mode')}>
          <div role="radiogroup" aria-label={t('setup.mode')} className="space-y-2">
            {MODES.map((mode) => {
              const online = mode === 'ghostRound';
              const on = s.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={online}
                  onClick={() => chooseMode(mode)}
                  className={`flex w-full items-start gap-3 rounded-2xl px-4 py-3.5 text-left transition-[background-color,box-shadow] duration-200 ${
                    on
                      ? 'bg-dusk-3 shadow-[inset_0_0_0_1.5px_var(--color-lantern)]'
                      : 'bg-dusk hover:bg-dusk-2'
                  } disabled:opacity-45`}
                >
                  <span
                    className={`mt-1 grid size-5 shrink-0 place-items-center rounded-full border-2 ${
                      on ? 'border-lantern' : 'border-line'
                    }`}
                  >
                    {on && <span className="size-2 rounded-full bg-lantern" />}
                  </span>
                  <span className="flex-1">
                    <span className="flex items-center gap-2 font-semibold">
                      {t(`mode.${mode}`)}
                      {online && (
                        <span className="rounded-md bg-dusk-3 px-1.5 py-0.5 text-xs font-medium text-mist">
                          {t('mode.onlineOnly')}
                        </span>
                      )}
                    </span>
                    <span className="block text-sm text-pretty text-fog">
                      {t(`mode.${mode}.desc`)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </Section>

        {/* Packs */}
        <Section
          title={t('setup.packs')}
          aside={
            <span className="text-sm text-fog">{tc('setup.packsChosen', s.packIds.length)}</span>
          }
        >
          <ul className="grid grid-cols-2 gap-2">
            {packs.map((p) => {
              const on = s.packIds.includes(p.id);
              const locked = isPackLocked(p);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={locked}
                    onClick={() =>
                      setSettings({
                        packIds: on ? s.packIds.filter((id) => id !== p.id) : [...s.packIds, p.id],
                      })
                    }
                    className={`relative flex min-h-[4.5rem] w-full flex-col justify-between rounded-2xl p-3 text-left transition-[background-color,box-shadow] duration-200 ${
                      on
                        ? 'bg-dusk-3 shadow-[inset_0_0_0_1.5px_var(--color-lantern)]'
                        : 'bg-dusk hover:bg-dusk-2'
                    }`}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="text-xl leading-none" aria-hidden="true">
                        {p.emoji}
                      </span>
                      {on && <Icon name="check" size={18} className="text-lantern" />}
                    </span>
                    <span className="mt-2 block text-[0.9375rem] leading-tight font-semibold">
                      {text(p.name)}
                    </span>
                    <span className="text-xs text-fog">
                      {tc('packs.words', p.words.length)}
                      {p.premium && ` · ${t('packs.premium')}`}
                      {p.adult && ` · ${t('packs.adult')}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>

        {/* Quick settings */}
        <Section title={t('setup.quickSettings')}>
          <div className="space-y-5">
            <Segmented
              label={t('settings.rounds')}
              value={s.rounds}
              options={ROUND_OPTIONS.map((r) => ({
                value: r,
                label: r === 'endless' ? '∞' : n(r),
              }))}
              onChange={(rounds) => setSettings({ rounds })}
            />
            <Segmented
              label={t('settings.clueRounds')}
              value={s.clueRounds}
              options={([1, 2, 3] as const).map((v) => ({ value: v, label: n(v) }))}
              onChange={(clueRounds) => setSettings({ clueRounds })}
            />
            <Segmented
              label={t('settings.discussion')}
              value={s.discussionSec}
              options={([0, 60, 90, 120] as const).map((v) => ({
                value: v,
                label: v === 0 ? t('common.off') : t('common.seconds', { n: n(v) }),
              }))}
              onChange={(discussionSec) => setSettings({ discussionSec })}
            />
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
          </div>
        </Section>

        {/* More settings */}
        <section>
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore(!more)}
            className="flex min-h-12 w-full items-center gap-2 text-left font-semibold text-mist hover:text-paper"
          >
            <Icon name="sliders" size={20} />
            <span className="flex-1">{t('setup.more')}</span>
            <Icon
              name="forward"
              size={18}
              className={`transition-transform duration-200 ${more ? 'rotate-90' : ''}`}
            />
          </button>
          <AnimatePresence initial={false}>
            {more && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden"
              >
                <div className="space-y-5 pt-3">
                  {s.mode !== 'chaos' && s.mode !== 'doubleTrouble' && (
                    <Segmented
                      label={t('settings.imposters')}
                      value={s.imposterCount}
                      options={[
                        { value: 1, label: n(1) },
                        { value: 2, label: n(2) },
                        { value: 'auto', label: t('settings.imposters.auto') },
                      ]}
                      onChange={(imposterCount) => setSettings({ imposterCount })}
                    />
                  )}
                  {s.mode !== 'blind' && (
                    <Segmented
                      label={t('settings.hint')}
                      value={s.hint}
                      options={(['off', 'vague', 'strong'] as const).map((v) => ({
                        value: v,
                        label: t(`settings.hint.${v}`),
                      }))}
                      onChange={(hint) => setSettings({ hint })}
                    />
                  )}
                  <Segmented
                    label={t('settings.clueTimer')}
                    value={s.clueTimerSec}
                    options={([0, 15, 30, 45] as const).map((v) => ({
                      value: v,
                      label: v === 0 ? t('common.off') : t('common.seconds', { n: n(v) }),
                    }))}
                    onChange={(clueTimerSec) => setSettings({ clueTimerSec })}
                  />
                  <Segmented
                    label={t('settings.wordLanguage')}
                    value={s.language}
                    options={(['en', 'bn', 'both'] as const).map((v) => ({
                      value: v,
                      label: t(`settings.language.${v}`),
                    }))}
                    onChange={(language) => setSettings({ language })}
                  />
                  <div className="space-y-1">
                    <Switch
                      label={t('settings.imposterNeverFirst')}
                      checked={s.imposterNeverFirst}
                      onChange={(imposterNeverFirst) => setSettings({ imposterNeverFirst })}
                    />
                    {s.mode !== 'blind' && (
                      <Switch
                        label={t('settings.lastGasp')}
                        hint={t('settings.lastGaspHint')}
                        checked={s.lastGasp}
                        onChange={(lastGasp) => setSettings({ lastGasp })}
                      />
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>
    </Frame>
  );
}
