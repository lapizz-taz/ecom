import { useState } from 'react';
import { Frame } from '../components/Frame';
import { Mascot } from '../components/Mascot';
import { Button, Dialog, Section, Segmented, Switch } from '../components/ui';
import { feedback } from '../lib/feedback';
import { useT } from '../lib/i18n';
import { COUNTRIES, langsFor, useApp, type Country } from '../store/app';
import { FLAG } from './Welcome';
import { Icon } from '../components/Icon';

export function Settings() {
  const { t } = useT();
  const go = useApp((s) => s.go);
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const setLang = useApp((s) => s.setLang);
  const chooseCountry = useApp((s) => s.chooseCountry);
  const langs = langsFor(prefs.country);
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
        <Section title={t('settings.country')}>
          <label className="relative block">
            <span className="sr-only">{t('settings.country')}</span>
            <select
              data-testid="settings-country"
              value={prefs.country ?? 'other'}
              onChange={(e) => chooseCountry(e.target.value as Country, true)}
              className="min-h-12 w-full appearance-none rounded-2xl bg-dusk py-3 pr-11 pl-4 font-semibold text-paper outline-none focus-visible:ring-2 focus-visible:ring-glow"
            >
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {FLAG[c]} {t(`welcome.country.${c}`)}
                </option>
              ))}
            </select>
            <Icon
              name="forward"
              size={18}
              className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 rotate-90 text-fog"
            />
          </label>
          <p className="mt-2 text-sm text-fog">{t('settings.countryHint')}</p>
        </Section>

        {/* Only the country's languages: Bangladesh Bangla or English, India Hindi or English,
            anywhere else English only (then there is nothing to choose). */}
        {langs.length > 1 && (
          <Section title={t('settings.language')}>
            <Segmented
              compact
              label={t('settings.language')}
              value={prefs.lang}
              options={langs.map((v) => ({
                value: v,
                label: t(`settings.language.${v}`),
              }))}
              onChange={setLang}
            />
            <p className="mt-2 text-sm text-fog">{t('settings.languageHint')}</p>
          </Section>
        )}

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
