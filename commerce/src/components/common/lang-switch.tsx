import { cn } from '@/lib/utils'

export type UiLang = 'bn' | 'en'

/**
 * Bangla or English, both choices always in view (a two-part switch, not a link to "the other one"). Used by the
 * rider app and the public parcel page.
 */
export function LangSwitch({ value, onChange, className }: { value: UiLang; onChange: (lang: UiLang) => void; className?: string }) {
  const options: Array<[UiLang, string, string]> = [['bn', 'বাংলা', 'Bangla'], ['en', 'EN', 'English']]
  return (
    <div role="group" aria-label="Language / ভাষা" className={cn('inline-flex h-9 items-center rounded-full border bg-muted/60 p-0.5 text-[13px]', className)}>
      {options.map(([code, label, name]) => (
        <button key={code} type="button" lang={code} aria-pressed={value === code} aria-label={name} onClick={() => onChange(code)}
          className={cn('h-8 min-w-12 rounded-full px-3 font-medium transition-colors',
            value === code ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
          {label}
        </button>
      ))}
    </div>
  )
}
