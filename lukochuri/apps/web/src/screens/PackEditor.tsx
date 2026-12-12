import {
  CUSTOM_NAME_LENGTH,
  CUSTOM_WORD_LENGTH,
  customProblems,
  emptyWord,
  MAX_CUSTOM_PACKS,
  MAX_CUSTOM_WORDS,
  MIN_CUSTOM_WORDS,
  newCustomId,
  parseCustomPack,
  type CustomPack,
  type CustomProblem,
  type CustomWord,
} from '@lukochuri/content';
import { AnimatePresence, motion } from 'framer-motion';
import { useMemo, useRef, useState } from 'react';
import { Frame } from '../components/Frame';
import { Icon } from '../components/Icon';
import { Button, Dialog } from '../components/ui';
import { feedback } from '../lib/feedback';
import { useT } from '../lib/i18n';
import { useApp } from '../store/app';

let rowKey = 0;
type Row = CustomWord & { k: number };
const toRow = (w: CustomWord): Row => ({ ...w, k: ++rowKey });
const toWord = ({ en, bn, close, hint }: Row): CustomWord => ({ en, bn, close, hint });

const field =
  'min-h-12 w-full min-w-0 rounded-xl bg-dusk-2 px-3 text-paper placeholder:text-fog focus:bg-dusk-3 focus:outline-none';

/** Make or change a custom pack: a name, an emoji, and at least 5 words. */
export function PackEditor() {
  const { t, tc, n } = useT();
  const editingId = useApp((s) => s.editingPackId);
  const packs = useApp((s) => s.customPacks);
  const save = useApp((s) => s.saveCustomPack);
  const remove = useApp((s) => s.deleteCustomPack);
  const go = useApp((s) => s.go);
  const setNotice = useApp((s) => s.setNotice);
  const existing = packs.find((p) => p.id === editingId) ?? null;

  const [start] = useState<CustomPack>(
    () =>
      existing ?? {
        id: newCustomId(),
        name: '',
        emoji: '🎈',
        words: Array.from({ length: MIN_CUSTOM_WORDS }, emptyWord),
      },
  );
  const [name, setName] = useState(start.name);
  const [emoji, setEmoji] = useState(start.emoji);
  const [rows, setRows] = useState<Row[]>(() => start.words.map(toRow));
  const words = useMemo(() => rows.map(toWord), [rows]);
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const list = useRef<HTMLOListElement>(null);

  const problems = useMemo(() => customProblems({ name, words }), [name, words]);
  const filled = words.filter((w) => w.en.trim() || w.bn.trim()).length;
  const full = !existing && packs.length >= MAX_CUSTOM_PACKS;
  const dirty =
    name !== start.name ||
    emoji !== start.emoji ||
    JSON.stringify(words) !== JSON.stringify(start.words);
  const badRows = new Set(problems.flatMap((p) => ('index' in p ? [p.index] : [])));

  const message = (p: CustomProblem): string => {
    switch (p.code) {
      case 'name':
        return t('custom.nameNeeded');
      case 'minWords':
        return t('custom.minWords', { min: n(p.min) });
      case 'maxWords':
        return t('custom.maxWords', { max: n(p.max) });
      case 'duplicate':
        return t('custom.duplicate', { n: n(p.index + 1) });
      case 'closeSame':
        return t('custom.closeSame', { n: n(p.index + 1) });
    }
  };

  const setWord = (i: number, patch: Partial<CustomWord>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const addWord = () => {
    setRows((rs) => [...rs, toRow(emptyWord())]);
    // Focus the new row once it is on screen.
    requestAnimationFrame(() => {
      const inputs = list.current?.querySelectorAll<HTMLInputElement>('input[data-first]');
      inputs?.[inputs.length - 1]?.focus();
    });
  };

  const onSave = () => {
    setTried(true);
    if (problems.length > 0 || full) {
      feedback('wrong', 'reveal');
      return;
    }
    const pack = parseCustomPack({ id: start.id, name, emoji, words });
    if (!pack) return;
    save(pack);
    feedback('tap');
    setNotice('custom.saved');
    go('packs');
  };

  const leave = () => (dirty ? setLeaving(true) : go('packs'));

  return (
    <Frame
      title={existing ? t('custom.title') : t('custom.newTitle')}
      lead="back"
      leadLabel={t('common.back')}
      onLead={leave}
      footer={
        <>
          <AnimatePresence>
            {tried && (problems.length > 0 || full) && (
              <motion.p
                role="alert"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="text-center text-sm text-lantern-soft"
              >
                {full ? t('custom.limit', { max: n(MAX_CUSTOM_PACKS) }) : message(problems[0]!)}
              </motion.p>
            )}
          </AnimatePresence>
          <Button
            variant="primary"
            icon="check"
            className="w-full"
            data-testid="save-pack"
            onClick={onSave}
          >
            {t('custom.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-8 pb-4">
        <div className="flex gap-2">
          <label className="w-20 shrink-0">
            <span className="mb-2 block text-sm font-semibold">{t('custom.emoji')}</span>
            <input
              value={emoji}
              onChange={(e) => setEmoji(Array.from(e.target.value).slice(-4).join(''))}
              aria-label={t('custom.emoji')}
              className="min-h-14 w-full rounded-2xl bg-dusk-2 text-center text-2xl focus:bg-dusk-3 focus:outline-none"
            />
          </label>
          <label className="min-w-0 flex-1">
            <span className="mb-2 block text-sm font-semibold">{t('custom.name')}</span>
            <input
              value={name}
              maxLength={CUSTOM_NAME_LENGTH}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('custom.namePlaceholder')}
              data-testid="pack-name"
              aria-invalid={tried && !name.trim()}
              className="min-h-14 w-full rounded-2xl bg-dusk-2 px-4 text-lg font-semibold text-paper placeholder:font-normal placeholder:text-fog focus:bg-dusk-3 focus:outline-none"
            />
          </label>
        </div>

        <section aria-labelledby="pack-words">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="pack-words" className="text-lg font-bold">
              {t('custom.words')}
            </h2>
            <span
              className={`tabular text-sm ${filled < MIN_CUSTOM_WORDS ? 'text-lantern-soft' : 'text-fog'}`}
              aria-live="polite"
            >
              {filled < MIN_CUSTOM_WORDS
                ? `${n(filled)} / ${n(MIN_CUSTOM_WORDS)}`
                : tc('packs.words', filled)}
            </span>
          </div>
          <p className="mt-1 text-sm text-fog">{t('custom.oneLanguage')}</p>

          <div
            className="mt-4 grid grid-cols-[1.75rem_1fr_1fr_3rem] gap-x-2 px-0.5 text-xs text-fog"
            aria-hidden="true"
          >
            <span />
            <span>{t('custom.wordEn')}</span>
            <span>{t('custom.wordBn')}</span>
          </div>
          <ol ref={list} className="mt-1.5 space-y-1.5" data-testid="pack-words">
            {rows.map((r, i) => (
              <WordRow
                key={r.k}
                index={i}
                word={r}
                invalid={tried && badRows.has(i)}
                canRemove={rows.length > 1}
                onChange={(patch) => setWord(i, patch)}
                onRemove={() => setRows((rs) => rs.filter((x) => x.k !== r.k))}
              />
            ))}
          </ol>
          <Button
            icon="plus"
            className="mt-3 w-full"
            disabled={words.length >= MAX_CUSTOM_WORDS}
            data-testid="add-word"
            onClick={addWord}
          >
            {t('custom.addWord')}
          </Button>
        </section>

        {existing && (
          <Button variant="ghost" icon="trash" className="w-full" onClick={() => setDeleting(true)}>
            {t('custom.delete')}
          </Button>
        )}
      </div>

      <Dialog
        open={leaving}
        title={t('custom.discardTitle')}
        body={t('custom.discardBody')}
        confirm={t('custom.discard')}
        cancel={t('leave.stay')}
        onConfirm={() => go('packs')}
        onCancel={() => setLeaving(false)}
      />
      <Dialog
        open={deleting}
        title={t('custom.deleteConfirm')}
        body={t('custom.deleteBody')}
        confirm={t('common.delete')}
        cancel={t('common.cancel')}
        onConfirm={() => {
          if (existing) remove(existing.id);
          go('packs');
        }}
        onCancel={() => setDeleting(false)}
      />
    </Frame>
  );
}

function WordRow({
  index,
  word: w,
  invalid,
  canRemove,
  onChange,
  onRemove,
}: {
  index: number;
  word: CustomWord;
  invalid: boolean;
  canRemove: boolean;
  onChange: (patch: Partial<CustomWord>) => void;
  onRemove: () => void;
}) {
  const { t, n } = useT();
  const [open, setOpen] = useState(!!(w.close || w.hint));
  const num = n(index + 1);
  return (
    <li
      className={`rounded-2xl bg-dusk p-1.5 transition-shadow ${invalid ? 'shadow-[inset_0_0_0_1.5px_var(--color-lantern-soft)]' : ''}`}
    >
      <div className="grid grid-cols-[1.75rem_1fr_1fr_3rem] items-center gap-x-2">
        <span className="tabular text-center text-sm text-fog" aria-hidden="true">
          {num}
        </span>
        <input
          data-first
          value={w.en}
          maxLength={CUSTOM_WORD_LENGTH}
          onChange={(e) => onChange({ en: e.target.value })}
          aria-label={`${t('custom.wordEn')} ${num}`}
          autoComplete="off"
          enterKeyHint="next"
          className={field}
        />
        <input
          lang="bn"
          value={w.bn}
          maxLength={CUSTOM_WORD_LENGTH}
          onChange={(e) => onChange({ bn: e.target.value })}
          aria-label={`${t('custom.wordBn')} ${num}`}
          autoComplete="off"
          enterKeyHint="next"
          className={`${field} font-bangla`}
        />
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${t('custom.extras')} ${num}`}
          title={t('custom.extras')}
          onClick={() => setOpen((o) => !o)}
          className={`grid size-12 place-items-center rounded-xl transition-colors hover:bg-dusk-2 ${
            open || w.close || w.hint ? 'text-glow' : 'text-fog'
          }`}
        >
          <Icon name="sliders" size={18} />
        </button>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="space-y-3 px-1 pt-3 pb-1 pl-9">
              <label className="block">
                <span className="text-sm font-semibold">{t('custom.close')}</span>
                <span className="block text-xs text-fog">{t('custom.closeHelp')}</span>
                <input
                  value={w.close}
                  maxLength={CUSTOM_WORD_LENGTH}
                  onChange={(e) => onChange({ close: e.target.value })}
                  autoComplete="off"
                  className={`${field} mt-1.5`}
                />
              </label>
              <label className="block">
                <span className="text-sm font-semibold">{t('custom.hint')}</span>
                <span className="block text-xs text-fog">{t('custom.hintHelp')}</span>
                <input
                  value={w.hint}
                  maxLength={CUSTOM_WORD_LENGTH}
                  onChange={(e) => onChange({ hint: e.target.value })}
                  autoComplete="off"
                  className={`${field} mt-1.5`}
                />
              </label>
              {canRemove && (
                <Button variant="ghost" icon="trash" className="w-full" onClick={onRemove}>
                  {t('custom.removeWord', { n: num })}
                </Button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}
