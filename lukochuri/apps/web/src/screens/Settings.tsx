import { useState } from 'react';
import { Frame } from '../components/Frame';
import { Mascot } from '../components/Mascot';
import { Button, Dialog, Section, Segmented, Switch } from '../components/ui';
import { feedback } from '../lib/feedback';
import { useT } from '../lib/i18n';
import { useApp } from '../store/app';

export function Settings() {
  const { t } = useT();
  const go = useApp((s) => s.go);
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const setLang = useApp((s) => s.setLang);
  const resetAll = useApp((s) => s.resetAll);
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <Frame
      title={t('settings.title')}
      lead="back"
      leadLabel={t('common.back')}
      onLead={() => go('home')}
    >
      <div className="space-y-9 pt-2">
        <Section title={t('settings.language')}>
          <Segmented
            compact
            label={t('settings.language')}
            value={prefs.lang}
            options={(['en', 'bn', 'hi'] as const).map((v) => ({
              value: v,
              label: t(`settings.language.${v}`),
            }))}
            onChange={setLang}
          />
          <p className="mt-2 text-sm text-fog">{t('settings.languageHint')}</p>
        </Section>

        <Section title={t('settings.theme')}>
          <Segmented
            compact
            label={t('settings.theme')}
            value={prefs.theme}
            options={(['dark', 'light', 'system'] as const).map((v) => ({
              value: v,
              label: t(`settings.theme.${v}`),
            }))}
            onChange={(theme) => setPrefs({ theme })}
          />
        </Section>

        <div className="space-y-1">
          <Switch
            label={t('settings.sound')}
            checked={prefs.sound}
            onChange={(sound) => {
              setPrefs({ sound });
              if (sound) feedback('chime');
            }}
          />
          <Switch
            label={t('settings.vibration')}
            checked={prefs.vibration}
            onChange={(vibration) => {
              setPrefs({ vibration });
              if (vibration) feedback('tap', 'confirm');
            }}
          />
          <Switch
            label={t('settings.adult')}
            hint={t('settings.adultHint')}
            checked={prefs.adult}
            onChange={(adult) => setPrefs({ adult })}
          />
        </div>

        <Section title={t('settings.about')}>
          <div className="flex items-start gap-4 rounded-2xl bg-dusk p-4">
            <Mascot size={56} mood="peek" />
            <p className="text-pretty text-mist">{t('settings.aboutBody')}</p>
          </div>
        </Section>

        <Button icon="trash" className="w-full" onClick={() => setConfirmReset(true)}>
          {t('settings.reset')}
        </Button>
      </div>

      <Dialog
        open={confirmReset}
        title={t('settings.reset')}
        body={t('settings.resetConfirm')}
        confirm={t('common.delete')}
        cancel={t('common.cancel')}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          resetAll();
        }}
      />
    </Frame>
  );
}
