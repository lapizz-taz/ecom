import { isPackLocked, packsFor } from '@lukochuri/content';
import {
  MODE_PRESETS,
  MODES,
  ROUND_OPTIONS,
  type Mode,
  type Pack,
  type Settings,
} from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useState, type ReactNode } from 'react';
import { useT } from '../lib/i18n';
import { Icon } from './Icon';
import { Section, Segmented, Switch } from './ui';

/**
 * Mode, packs and the game's settings: the one-phone Setup and the online lobby (host) share it.
 * Online adds Ghost round and the vote timer; `extra` goes at the end of the quick settings.
 */
export function GameSettings({
  settings: s,
  onChange: setSettings,
  online = false,
  adult,
  extra,
  custom = [],
  onMakePack,
  onAdult,
}: {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  online?: boolean;
  adult: boolean;
  /** Turns 18+ packs on (the same switch as in Settings). */
  onAdult?: (adult: boolean) => void;
  extra?: ReactNode;
  /** The player's own packs, listed after the built-in ones. */
  custom?: readonly (Pick<Pack, 'id' | 'name' | 'emoji' | 'premium' | 'adult'> & {
    words: readonly unknown[];
  })[];
  /** Opens the pack screens ("Make your own pack"). */
  onMakePack?: () => void;
}) {
  const { t, tc, n } = useT();
  const [more, setMore] = useState(false);
  const chooseMode = (mode: Mode) => setSettings({ mode, ...MODE_PRESETS[mode] });
  // "Imposters know each other" matters only when a round can have two (never in blind mode,
  // where an imposter does not know they are one).
  const canHaveTwo =
    s.mode === 'doubleTrouble' ||
    s.mode === 'chaos' ||
    (s.mode !== 'blind' && s.imposterCount !== 1);

  return (
    <>
      <Section title={t('setup.mode')}>
        <ModePicker mode={s.mode} online={online} onChoose={chooseMode} />
      </Section>

      {/* Packs */}
      <Section
        title={t('setup.packs')}
        aside={
          <span className="text-sm text-fog">{tc('setup.packsChosen', s.packIds.length)}</span>
        }
      >
        <PackGrid
          settings={s}
          onChange={setSettings}
          adult={adult}
          onAdult={onAdult}
          custom={custom}
          onMakePack={onMakePack}
        />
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
          {online && (
            <Segmented
              label={t('settings.voteTimer')}
              value={s.voteSec}
              options={([0, 30, 60, 90] as const).map((v) => ({
                value: v,
                label: v === 0 ? t('common.off') : t('common.seconds', { n: n(v) }),
              }))}
              onChange={(voteSec) => setSettings({ voteSec })}
            />
          )}
          {extra}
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
                <Segmented
                  label={t('settings.clueTimer')}
                  value={s.clueTimerSec}
                  options={([0, 15, 30, 45] as const).map((v) => ({
                    value: v,
                    label: v === 0 ? t('common.off') : t('common.seconds', { n: n(v) }),
                  }))}
                  onChange={(clueTimerSec) => setSettings({ clueTimerSec })}
                />
                <div className="space-y-1">
                  <Switch
                    label={t('settings.imposterNeverFirst')}
                    checked={s.imposterNeverFirst}
                    onChange={(imposterNeverFirst) => setSettings({ imposterNeverFirst })}
                  />
                  {canHaveTwo && (
                    <Switch
                      label={t('settings.imposterTeam')}
                      hint={t('settings.imposterTeamHint')}
                      checked={s.imposterTeam !== false}
                      onChange={(imposterTeam) => setSettings({ imposterTeam })}
                    />
                  )}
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
    </>
  );
}

/** The six modes as a list of radio cards. Ghost round is online only. */
export function ModePicker({
  mode: current,
  online,
  onChoose,
}: {
  mode: Mode;
  online: boolean;
  onChoose: (mode: Mode) => void;
}) {
  const { t } = useT();
  return (
    <div role="radiogroup" aria-label={t('setup.mode')} className="space-y-2">
      {MODES.map((mode) => {
        const onlineOnly = mode === 'ghostRound' && !online;
        const on = current === mode;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={onlineOnly}
            onClick={() => onChoose(mode)}
            className={`flex w-full items-start gap-3 rounded-2xl px-4 py-3.5 text-left transition-[background-color,box-shadow] duration-200 ${
              on
                ? 'bg-dusk-3 shadow-[inset_0_0_0_1.5px_var(--color-glow)]'
                : 'bg-dusk hover:bg-dusk-2'
            } disabled:opacity-45`}
          >
            <span
              className={`mt-1 grid size-5 shrink-0 place-items-center rounded-full border-2 ${
                on ? 'border-glow' : 'border-line'
              }`}
            >
              {on && <span className="size-2 rounded-full bg-glow" />}
            </span>
            <span className="flex-1">
              <span className="flex items-center gap-2 font-semibold">
                {t(`mode.${mode}`)}
                {onlineOnly && (
                  <span className="rounded-md bg-dusk-3 px-1.5 py-0.5 text-xs font-medium text-mist">
                    {t('mode.onlineOnly')}
                  </span>
                )}
              </span>
              <span className="block text-sm text-pretty text-fog">{t(`mode.${mode}.desc`)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

type PackLike = Pick<Pack, 'id' | 'name' | 'emoji' | 'premium' | 'adult'> & {
  words: readonly unknown[];
};

/**
 * The packs of the card language as tiles, the player's own after them, and the 18+ packs in a
 * section of their own (behind the "I am 18 or older" switch).
 */
export function PackGrid({
  settings: s,
  onChange: setSettings,
  adult,
  onAdult,
  custom = [],
  onMakePack,
}: {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  adult: boolean;
  onAdult?: (adult: boolean) => void;
  custom?: readonly PackLike[];
  onMakePack?: () => void;
}) {
  const { t, tc, text } = useT();
  const customIds = new Set(custom.map((p) => p.id));
  // Only the card language's ready-made packs: English never lists Bangla or Hindi words.
  const builtIn = packsFor(s.language);
  const adultPacks = builtIn.filter((p) => p.adult);
  const tiles = (list: readonly PackLike[], makePack?: () => void) => (
    <ul className="grid grid-cols-2 gap-2">
      {list.map((p) => {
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
                  ? 'bg-dusk-3 shadow-[inset_0_0_0_1.5px_var(--color-glow)]'
                  : 'bg-dusk hover:bg-dusk-2'
              }`}
            >
              <span className="flex items-start justify-between gap-2">
                <span className="text-xl leading-none" aria-hidden="true">
                  {p.emoji}
                </span>
                {on && <Icon name="check" size={18} className="text-glow" />}
              </span>
              <span className="mt-2 block text-[0.9375rem] leading-tight font-semibold">
                {text(p.name)}
              </span>
              <span className="text-xs text-fog">
                {tc('packs.words', p.words.length)}
                {customIds.has(p.id) && ` · ${t('packs.yours')}`}
                {p.premium && ` · ${locked ? t('packs.locked') : t('packs.premium')}`}
                {p.adult && ` · ${t('packs.adult')}`}
              </span>
            </button>
          </li>
        );
      })}
      {makePack && (
        <li>
          <button
            type="button"
            onClick={makePack}
            className="flex min-h-[4.5rem] w-full flex-col justify-between rounded-2xl border-[1.5px] border-dashed border-line p-3 text-left text-mist transition-colors hover:border-fog hover:text-paper"
          >
            <Icon name="plus" size={20} />
            <span className="mt-2 block text-[0.9375rem] leading-tight font-semibold">
              {t('setup.managePacks')}
            </span>
          </button>
        </li>
      )}
    </ul>
  );
  return (
    <div className="space-y-6">
      {tiles([...builtIn.filter((p) => !p.adult), ...custom], onMakePack)}
      {adultPacks.length > 0 && (
        <section
          data-testid="adult-packs"
          className="space-y-3 rounded-[var(--radius-card)] bg-dusk p-4"
        >
          <div>
            <h3 className="font-bold">{t('setup.adultSection')}</h3>
            <p className="text-sm text-fog">{t('setup.adultNote')}</p>
          </div>
          {adult ? (
            tiles(adultPacks)
          ) : onAdult ? (
            <Switch label={t('setup.adultUnlock')} checked={false} onChange={onAdult} />
          ) : (
            <p className="text-sm text-mist">{t('packs.adultHidden')}</p>
          )}
        </section>
      )}
    </div>
  );
}
