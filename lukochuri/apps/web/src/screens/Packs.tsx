import {
  encodePackLink,
  isPackLocked,
  MAX_CUSTOM_PACKS,
  type CustomPack,
  packsFor,
} from '@lukochuri/content';
import type { Pack } from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { Frame } from '../components/Frame';
import { Icon } from '../components/Icon';
import { Mascot } from '../components/Mascot';
import { Button, Section } from '../components/ui';
import { feedback } from '../lib/feedback';
import { useT } from '../lib/i18n';
import { useApp } from '../store/app';

/** The link that opens Lukochuri with a pack ready to add. */
export async function packLink(pack: CustomPack): Promise<string> {
  return `${location.origin}/#pack=${await encodePackLink(pack)}`;
}

/** Word packs: the player's own (make, edit, share) and the ready-made ones (with their words). */
export function Packs() {
  const { t, tc, n } = useT();
  const back = useApp((s) => s.packsBack);
  const go = useApp((s) => s.go);
  const custom = useApp((s) => s.customPacks);
  const editPack = useApp((s) => s.editPack);
  const setNotice = useApp((s) => s.setNotice);
  const adult = useApp((s) => s.prefs.adult);
  const lang = useApp((s) => s.prefs.lang);
  // The ready-made packs of the phone's language only.
  const builtIn = packsFor(lang).filter((p) => adult || !p.adult);
  const full = custom.length >= MAX_CUSTOM_PACKS;

  const share = async (pack: CustomPack) => {
    const url = await packLink(pack);
    const text = t('custom.shareText', { name: pack.name, url });
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: pack.name, text, url });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      feedback('tap');
      setNotice('custom.linkCopied');
    } catch {
      // No clipboard: nothing more to do.
    }
  };

  return (
    <Frame
      title={t('packs.title')}
      lead="back"
      leadLabel={t('common.back')}
      onLead={() => go(back)}
      footer={
        <>
          {full && (
            <p className="text-center text-sm text-fog">
              {t('custom.limit', { max: n(MAX_CUSTOM_PACKS) })}
            </p>
          )}
          <Button
            variant="primary"
            icon="plus"
            className="w-full"
            disabled={full}
            data-testid="new-pack"
            onClick={() => editPack(null)}
          >
            {t('packs.newCustom')}
          </Button>
        </>
      }
    >
      <div className="space-y-9">
        <Section
          title={t('packs.custom')}
          aside={
            custom.length > 0 ? (
              <span className="text-sm text-fog">{tc('setup.packsChosen', custom.length)}</span>
            ) : undefined
          }
        >
          {custom.length === 0 ? (
            <div className="flex items-center gap-4 rounded-2xl bg-dusk px-4 py-5">
              <Mascot size={56} mood="peek" />
              <p className="flex-1 text-mist">{t('packs.noCustom')}</p>
            </div>
          ) : (
            <ul className="space-y-1.5" data-testid="custom-packs">
              {custom.map((p) => (
                <li key={p.id} className="flex items-center gap-1 rounded-2xl bg-dusk pr-1">
                  <button
                    type="button"
                    onClick={() => editPack(p.id)}
                    aria-label={t('packs.edit', { name: p.name })}
                    className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 text-left transition-colors hover:bg-dusk-2"
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-dusk-2 text-xl">
                      {p.emoji}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{p.name}</span>
                      <span className="block text-sm text-fog">
                        {tc('packs.words', p.words.length)}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void share(p)}
                    aria-label={t('packs.share', { name: p.name })}
                    title={t('custom.shareLink')}
                    data-testid="share-pack"
                    className="grid size-12 shrink-0 place-items-center rounded-xl text-mist transition-colors hover:bg-dusk-2 hover:text-paper"
                  >
                    <Icon name="share" size={20} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={t('packs.builtIn')}>
          <ul className="space-y-1.5">
            {builtIn.map((p) => (
              <BuiltInPack key={p.id} pack={p} />
            ))}
          </ul>
          {!adult && <p className="text-sm text-fog">{t('packs.adultHidden')}</p>}
        </Section>
      </div>
    </Frame>
  );
}

function BuiltInPack({ pack: p }: { pack: Pack }) {
  const { t, tc, text, lang } = useT();
  const [open, setOpen] = useState(false);
  const locked = isPackLocked(p);
  const id = `pack-words-${p.id}`;
  return (
    <li className="rounded-2xl bg-dusk">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-16 w-full items-center gap-3 rounded-2xl px-3 text-left transition-colors hover:bg-dusk-2"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-dusk-2 text-xl">
          {p.emoji}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{text(p.name)}</span>
          <span className="block text-sm text-fog">
            {tc('packs.words', p.words.length)}
            {' · '}
            {p.premium
              ? `${t('packs.premium')} · ${locked ? t('packs.locked') : t('packs.premiumUnlocked')}`
              : t('packs.free')}
            {p.adult && ` · ${t('packs.adult')}`}
          </span>
        </span>
        <span className="sr-only">{open ? t('packs.hidePreview') : t('packs.preview')}</span>
        <Icon
          name="forward"
          size={18}
          className={`shrink-0 text-fog transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <ul className="flex flex-wrap gap-1.5 px-3 pt-1 pb-3">
              {p.words.map((w) => (
                <li
                  key={w.id}
                  lang={lang}
                  className={`rounded-full bg-dusk-2 px-3 py-1 text-sm text-mist ${lang === 'bn' ? 'font-bangla' : ''}`}
                >
                  {lang === 'bn' ? w.bn : w.en}
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}
