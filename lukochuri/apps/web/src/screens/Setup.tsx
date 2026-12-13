import { toEnginePack } from '@lukochuri/content';
import {
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MODE_PRESETS,
  ROUND_OPTIONS,
  type Mode,
  type Settings,
} from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Frame } from '../components/Frame';
import { ModePicker, PackGrid } from '../components/GameSettings';
import { Icon } from '../components/Icon';
import { Button, IconButton, Section, Segmented, Sheet, Switch } from '../components/ui';
import { feedback } from '../lib/feedback';
import { useT } from '../lib/i18n';
import { checkSetup, finalNames } from '../lib/onePhone';
import { useApp } from '../store/app';

/** The imposters a round will have, as the tile shows it (chaos: unknown). */
function imposterShown(s: Settings): 1 | 2 | 3 | 'auto' | null {
  if (s.mode === 'chaos') return null;
  if (s.mode === 'doubleTrouble') return 2;
  return s.imposterCount;
}

/**
 * One-phone setup on one screen: the names, then three tiles above Start (imposters, packs,
 * rules). Packs and rules open in a sheet; everything else is a tap.
 */
export function Setup() {
  const { t, tc, n } = useT();
  const draft = useApp((s) => s.draft);
  const setDraft = useApp((s) => s.setDraft);
  const groups = useApp((s) => s.groups);
  const saveGroup = useApp((s) => s.saveGroup);
  const deleteGroup = useApp((s) => s.deleteGroup);
  const adult = useApp((s) => s.prefs.adult);
  const setPrefs = useApp((s) => s.setPrefs);
  const startGame = useApp((s) => s.startGame);
  const go = useApp((s) => s.go);
  const customPacks = useApp((s) => s.customPacks);
  const openPacks = useApp((s) => s.openPacks);
  const custom = useMemo(() => customPacks.map(toEnginePack), [customPacks]);
  const [naming, setNaming] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'packs' | 'rules' | null>(null);
  const grid = useRef<HTMLUListElement>(null);

  const s = draft.settings;
  const talk = draft.voteStyle === 'quick';
  const setSettings = (patch: Partial<Settings>) =>
    setDraft((d) => ({ ...d, settings: { ...d.settings, ...patch } }));
  const setNames = (names: string[]) => setDraft((d) => ({ ...d, names }));
  const check = checkSetup(draft);
  const placeholder = (i: number) => t('setup.namePlaceholder', { n: n(i) });
  const imposters = imposterShown(s);

  const focusNew = useRef(false);
  const addPlayer = () => {
    focusNew.current = true;
    setNames([...draft.names, '']);
  };
  // Type straight into the new name (right after it is drawn, before anything else happens).
  useLayoutEffect(() => {
    if (!focusNew.current) return;
    focusNew.current = false;
    const inputs = grid.current?.querySelectorAll('input');
    inputs?.[inputs.length - 1]?.focus();
  }, [draft.names.length]);

  // One tap each: 1 → 2 → 3 → 1.
  const toggleImposters = () => {
    feedback('tap');
    const next = imposters === 3 ? 1 : imposters === 2 ? 3 : 2;
    setSettings(
      s.mode === 'doubleTrouble' && next !== 2
        ? { mode: 'classic', ...MODE_PRESETS.classic, imposterCount: next }
        : { imposterCount: next },
    );
  };

  const chooseMode = (mode: Mode) => setSettings({ mode, ...MODE_PRESETS[mode] });
  const canHaveTwo =
    s.mode === 'doubleTrouble' ||
    s.mode === 'chaos' ||
    (s.mode !== 'blind' && s.imposterCount !== 1);

  const tile =
    'flex min-h-[4.75rem] flex-col justify-between rounded-2xl bg-dusk-2 p-3 text-left transition-[background-color,transform] duration-200 active:scale-[0.97] hover:bg-dusk-3';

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
                className={`text-center text-sm text-balance ${check.problem ? 'text-paper' : 'text-lantern-soft'}`}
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
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              data-testid="tile-imposters"
              className={tile}
              disabled={imposters === null}
              aria-label={`${t('setup.imposters')}: ${
                imposters === 3
                  ? t('setup.impostersThree')
                  : imposters === 2
                    ? t('setup.impostersMore')
                    : imposters === null
                      ? t('mode.chaos')
                      : t('setup.impostersLess')
              }`}
              onClick={toggleImposters}
            >
              <span className="flex items-center justify-between">
                <span className="tabular text-2xl leading-none font-extrabold text-lantern">
                  {imposters === null ? '?' : imposters === 'auto' ? n(1) : n(imposters)}
                </span>
                <span className="flex gap-0.5 text-fog" aria-hidden="true">
                  <Icon name="minus" size={14} />
                  <Icon name="plus" size={14} />
                </span>
              </span>
              <span className="text-xs font-semibold text-mist">{t('setup.imposters')}</span>
            </button>
            <button
              type="button"
              data-testid="tile-packs"
              className={tile}
              onClick={() => setSheet('packs')}
            >
              <span className="flex items-center justify-between">
                <span className="tabular text-2xl leading-none font-extrabold">
                  {n(s.packIds.length)}
                </span>
                <Icon name="forward" size={16} className="text-fog" />
              </span>
              <span className="text-xs font-semibold text-mist">{t('setup.packsTile')}</span>
            </button>
            <button
              type="button"
              data-testid="tile-rules"
              className={tile}
              onClick={() => setSheet('rules')}
            >
              <span className="flex items-center justify-between gap-1">
                <span className="truncate text-[0.9375rem] leading-tight font-bold">
                  {t(`mode.${s.mode}`)}
                </span>
                <Icon name="forward" size={16} className="shrink-0 text-fog" />
              </span>
              <span className="text-xs font-semibold text-mist">{t('setup.rules')}</span>
            </button>
          </div>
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
      <div className="space-y-6 pt-2">
        <Section
          title={t('setup.players')}
          aside={<span className="tabular text-sm text-fog">{n(draft.names.length)}</span>}
        >
          <ul ref={grid} className="grid grid-cols-2 gap-2">
            <AnimatePresence initial={false}>
              {draft.names.map((name, i) => (
                <motion.li
                  key={i}
                  layout
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  className="flex min-h-12 items-center rounded-2xl bg-dusk-2 focus-within:bg-dusk-3"
                >
                  <input
                    value={name}
                    maxLength={MAX_NAME_LENGTH}
                    onChange={(e) =>
                      setNames(draft.names.map((v, j) => (j === i ? e.target.value : v)))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && i === draft.names.length - 1 && name.trim()) {
                        e.preventDefault();
                        if (draft.names.length < MAX_PLAYERS) addPlayer();
                      }
                    }}
                    placeholder={placeholder(i + 1)}
                    aria-label={`${t('setup.playerName')} ${n(i + 1)}`}
                    autoComplete="off"
                    enterKeyHint="next"
                    className="min-h-12 w-full min-w-0 flex-1 bg-transparent pl-4 text-[1.0625rem] font-medium text-paper placeholder:font-normal placeholder:text-fog focus:outline-none"
                  />
                  <IconButton
                    icon="close"
                    className="!size-10"
                    label={t('setup.removePlayer', { name: name || placeholder(i + 1) })}
                    onClick={() => setNames(draft.names.filter((_, j) => j !== i))}
                  />
                </motion.li>
              ))}
            </AnimatePresence>
            <li className="col-span-2">
              <button
                type="button"
                disabled={draft.names.length >= MAX_PLAYERS}
                onClick={addPlayer}
                className="flex min-h-12 w-full items-center justify-between rounded-2xl border-[1.5px] border-dashed border-line px-4 font-semibold text-mist transition-colors hover:border-fog hover:text-paper disabled:opacity-40"
              >
                {t('setup.addPlayer')}
                <Icon name="plus" size={20} />
              </button>
            </li>
          </ul>

          {(groups.length > 0 || naming !== null || draft.names.some((v) => v.trim())) && (
            <div className="space-y-2 pt-1">
              {groups.length > 0 && (
                <ul className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5">
                  {groups.map((g) => (
                    <li key={g.id} className="flex shrink-0 items-center rounded-2xl bg-dusk">
                      <button
                        type="button"
                        onClick={() => setNames(g.names.slice())}
                        className="flex min-h-11 items-center gap-2 pr-1 pl-3.5 text-left"
                        aria-label={`${t('setup.loadGroup')}: ${g.name}`}
                      >
                        <Icon name="users" size={16} className="text-fog" />
                        <span className="text-[0.9375rem] font-semibold">{g.name}</span>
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
              )}
              {naming === null ? (
                <Button
                  variant="ghost"
                  icon="save"
                  className="!min-h-11 !px-3 text-sm"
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
          )}
        </Section>
      </div>

      <Sheet
        open={sheet === 'packs'}
        title={`${t('setup.packs')} · ${tc('setup.packsChosen', s.packIds.length)}`}
        done={t('common.done')}
        onClose={() => setSheet(null)}
      >
        <PackGrid
          settings={s}
          onChange={setSettings}
          adult={adult}
          onAdult={(on) => setPrefs({ adult: on })}
          custom={custom}
          onMakePack={() => openPacks('setup')}
        />
      </Sheet>

      <Sheet
        open={sheet === 'rules'}
        title={t('setup.rules')}
        done={t('common.done')}
        onClose={() => setSheet(null)}
      >
        <div className="space-y-7">
          <div className="space-y-2">
            <Segmented
              label={t('setup.voteStyle')}
              value={draft.voteStyle}
              options={[
                { value: 'quick', label: t('setup.voteQuick') },
                { value: 'secret', label: t('setup.voteSecret') },
              ]}
              onChange={(voteStyle) => setDraft((d) => ({ ...d, voteStyle }))}
            />
            <p className="text-sm text-pretty text-fog">
              {t(talk ? 'setup.voteQuickHint' : 'setup.voteSecretHint')}
            </p>
          </div>

          <Section title={t('setup.mode')}>
            <ModePicker mode={s.mode} online={false} onChoose={chooseMode} />
          </Section>

          <div className="space-y-5">
            {s.mode !== 'chaos' && s.mode !== 'doubleTrouble' && (
              <Segmented
                label={t('settings.imposters')}
                value={s.imposterCount}
                options={[
                  { value: 1, label: n(1) },
                  { value: 2, label: n(2) },
                  { value: 3, label: n(3) },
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
            {!talk && (
              <>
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
                  label={t('settings.clueTimer')}
                  value={s.clueTimerSec}
                  options={([0, 15, 30, 45] as const).map((v) => ({
                    value: v,
                    label: v === 0 ? t('common.off') : t('common.seconds', { n: n(v) }),
                  }))}
                  onChange={(clueTimerSec) => setSettings({ clueTimerSec })}
                />
              </>
            )}
            <div className="space-y-1">
              {canHaveTwo && (
                <Switch
                  label={t('settings.imposterTeam')}
                  hint={t('settings.imposterTeamHint')}
                  checked={s.imposterTeam !== false}
                  onChange={(imposterTeam) => setSettings({ imposterTeam })}
                />
              )}
              <Switch
                label={t('settings.imposterNeverFirst')}
                checked={s.imposterNeverFirst}
                onChange={(imposterNeverFirst) => setSettings({ imposterNeverFirst })}
              />
              {!talk && s.mode !== 'blind' && (
                <Switch
                  label={t('settings.lastGasp')}
                  hint={t('settings.lastGaspHint')}
                  checked={s.lastGasp}
                  onChange={(lastGasp) => setSettings({ lastGasp })}
                />
              )}
            </div>
          </div>
        </div>
      </Sheet>
    </Frame>
  );
}
