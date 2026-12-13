import { cn } from '@/lib/utils'

export type UiLang = 'bn' | 'en'

/**
 * Bangla or English, both choices always in view (a two-part switch, not a link to "the other one"). Used by the
 * rider app and the public parcel page.
 */
export function LangSwitch({ value, onChange, className }: { value: UiLang; onChange: (lang: UiLang) => void; className?: string }) {
  const options: Array<[UiLang, string, string]> = [['bn', 'বাংলা', 'Bangla'], ['en', 'EN', 'English']]
  return (
    <div role="group" aria-label="Language / ভাষা" className={cn('inline-flex h-8 items-center rounded-lg bg-muted p-0.5 text-[13px]', className)}>
      {options.map(([code, label, name]) => (
        <button key={code} type="button" lang={code} aria-pressed={value === code} aria-label={name} onClick={() => onChange(code)}
          className={cn('h-7 min-w-11 rounded-md px-2.5 transition-colors',
            value === code ? 'bg-background font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-muted-foreground hover:text-foreground')}>
          {label}
        </button>
      ))}
    </div>
  )
}
