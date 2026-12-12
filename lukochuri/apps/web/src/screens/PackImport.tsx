import { motion } from 'framer-motion';
import { Frame } from '../components/Frame';
import { Mascot } from '../components/Mascot';
import { Button } from '../components/ui';
import { feedback } from '../lib/feedback';
import { useT } from '../lib/i18n';
import { useApp } from '../store/app';

/**
 * A pack from a share link. Only its name, emoji and size are shown: whoever adds it may play
 * with it, so its words stay hidden until a card is dealt.
 */
export function PackImport() {
  const { t, tc } = useT();
  const pack = useApp((s) => s.importPack);
  const packs = useApp((s) => s.customPacks);
  const save = useApp((s) => s.saveCustomPack);
  const setImportPack = useApp((s) => s.setImportPack);
  const openPacks = useApp((s) => s.openPacks);
  const setNotice = useApp((s) => s.setNotice);
  const go = useApp((s) => s.go);
  const known = pack ? packs.some((p) => p.id === pack.id) : false;

  const close = () => {
    setImportPack(null);
    go('home');
  };

  if (!pack) {
    return (
      <Frame lead="close" leadLabel={t('common.close')} onLead={close} center>
        <div className="flex flex-col items-center text-center" role="alert">
          <Mascot size={112} mood="peek" />
          <h1 className="mt-6 text-2xl font-bold text-balance">{t('custom.importInvalid')}</h1>
          <p className="mt-2 max-w-[28ch] text-mist text-balance">
            {t('custom.importInvalidHint')}
          </p>
          <Button className="mt-8" icon="home" onClick={close}>
            {t('over.home')}
          </Button>
        </div>
      </Frame>
    );
  }

  return (
    <Frame
      lead="close"
      leadLabel={t('common.close')}
      onLead={close}
      center
      footer={
        <>
          <Button
            variant="primary"
            icon="plus"
            className="w-full"
            data-testid="import-pack"
            onClick={() => {
              save(pack);
              setImportPack(null);
              feedback('tap');
              setNotice('custom.importAdded');
              openPacks('home');
            }}
          >
            {t('custom.import')}
          </Button>
          <Button variant="ghost" className="w-full" onClick={close}>
            {t('common.cancel')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center text-center">
        <Mascot size={96} mood="peek" />
        <p className="mt-5 text-mist">{t('custom.importTitle')}</p>
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="mt-6 w-full rounded-[var(--radius-card)] bg-dusk-2 px-6 py-8"
        >
          <span className="text-5xl leading-none" aria-hidden="true">
            {pack.emoji}
          </span>
          <h1
            data-testid="import-name"
            className="mt-4 text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance"
          >
            {pack.name}
          </h1>
          <p className="mt-1 text-fog">{tc('packs.words', pack.words.length)}</p>
        </motion.div>
        <p className="mt-5 max-w-[30ch] text-sm text-balance text-fog">
          {known ? t('custom.importReplace') : t('custom.importPrivate')}
        </p>
      </div>
    </Frame>
  );
}
