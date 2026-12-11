// Every screen's frame: a top bar (back or close on the left, the language switch on the right),
// the content, and an optional footer pinned to the bottom for the screen's one main action.

import type { ReactNode } from 'react';
import { useT } from '../lib/i18n';
import { useApp } from '../store/app';
import { IconButton } from './ui';
import type { IconName } from './Icon';

export function LangSwitch() {
  const lang = useApp((s) => s.prefs.lang);
  const setLang = useApp((s) => s.setLang);
  const { t } = useT();
  return (
    <div
      role="radiogroup"
      aria-label={t('settings.language')}
      className="flex rounded-xl bg-dusk p-1"
    >
      {(['en', 'bn'] as const).map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={lang === l}
          onClick={() => setLang(l)}
          className={`min-h-10 min-w-11 rounded-lg px-2.5 text-sm font-semibold transition-colors ${
            lang === l ? 'bg-dusk-3 text-paper' : 'text-fog hover:text-mist'
          }`}
        >
          {l === 'en' ? 'EN' : 'বাং'}
        </button>
      ))}
    </div>
  );
}

export function Frame({
  title,
  lead,
  onLead,
  leadLabel,
  children,
  footer,
  center = false,
}: {
  title?: ReactNode;
  lead?: IconName;
  onLead?: () => void;
  leadLabel?: string;
  children: ReactNode;
  footer?: ReactNode;
  center?: boolean;
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <header className="safe-top sticky top-0 z-20 flex items-center gap-2 bg-night/85 px-3 pb-2 backdrop-blur-md">
        {lead && onLead ? (
          <IconButton icon={lead} label={leadLabel ?? ''} onClick={onLead} />
        ) : (
          <span className="w-1" />
        )}
        <div className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold text-mist">
          {title}
        </div>
        <LangSwitch />
      </header>
      <main className={`flex flex-1 flex-col px-5 pb-6 ${center ? 'justify-center' : 'pt-2'}`}>
        {children}
      </main>
      {footer && (
        <footer className="safe-bottom sticky bottom-0 z-20 space-y-2 bg-gradient-to-t from-night from-70% to-transparent px-5 pt-6">
          {footer}
        </footer>
      )}
    </div>
  );
}
