// First launch: "Where are you playing?" The answer picks the app's language and its word packs
// (Bangladesh → Bangla, India → Hindi, anywhere else → English). Settings changes it later.

import { translate } from '@lukochuri/content/i18n';
import { motion } from 'framer-motion';
import { Icon } from '../components/Icon';
import { Mascot } from '../components/Mascot';
import { useT } from '../lib/i18n';
import { COUNTRIES, COUNTRY_LANG, useApp, type Country } from '../store/app';

export const FLAG: Record<Country, string> = {
  bd: '🇧🇩',
  in: '🇮🇳',
  us: '🇺🇸',
  gb: '🇬🇧',
  ca: '🇨🇦',
  au: '🇦🇺',
  other: '🌍',
};

export function Welcome() {
  const { t } = useT();
  const chooseCountry = useApp((s) => s.chooseCountry);

  return (
    <div className="safe-top safe-bottom mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-10 pb-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      >
        <Mascot size={72} mood="peek" />
        <h1 className="mt-6 text-[2rem] leading-tight font-extrabold tracking-[-0.03em] text-balance">
          {t('welcome.title')}
        </h1>
        {/* The same question in the other two languages, for whoever holds the phone. */}
        <p className="mt-2 space-x-3 text-mist">
          <span lang="bn" className="font-bangla">
            {translate('bn', 'welcome.title')}
          </span>
          <span lang="hi" className="font-hindi">
            {translate('hi', 'welcome.title')}
          </span>
        </p>
        <p className="mt-4 text-sm text-fog">{t('welcome.body')}</p>
      </motion.div>

      <ul className="mt-8 space-y-2" aria-label={t('welcome.title')} data-testid="countries">
        {COUNTRIES.map((c, i) => {
          const lang = COUNTRY_LANG[c];
          return (
            <motion.li
              key={c}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.08 + i * 0.035, ease: [0.16, 1, 0.3, 1] }}
            >
              <button
                type="button"
                data-country={c}
                onClick={() => chooseCountry(c)}
                className="flex min-h-14 w-full items-center gap-3.5 rounded-2xl bg-dusk px-4 text-left transition-[background-color,transform] duration-150 hover:bg-dusk-2 active:scale-[0.985]"
              >
                <span className="text-2xl leading-none" aria-hidden="true">
                  {FLAG[c]}
                </span>
                <span className="flex-1 font-semibold">{t(`welcome.country.${c}`)}</span>
                <span
                  lang={lang}
                  className={`text-sm text-fog ${lang === 'bn' ? 'font-bangla' : lang === 'hi' ? 'font-hindi' : ''}`}
                >
                  {translate(lang, `settings.language.${lang}`)}
                </span>
                <Icon name="forward" size={18} className="text-fog" />
              </button>
            </motion.li>
          );
        })}
      </ul>
    </div>
  );
}
