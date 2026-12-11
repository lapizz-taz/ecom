import { cn } from '@/lib/utils'
import { BrandLogo } from './brand-logo'

/** Fullfilio's own pages on social networks (website footer, Contact, Help Center). */
export const FULLFILIO_SOCIAL = [
  { name: 'Facebook', handle: '@fullfilio', href: 'https://www.facebook.com/fullfilio/' },
  { name: 'Instagram', handle: '@fullfiliohq', href: 'https://www.instagram.com/fullfiliohq/' },
] as const

export type SocialName = (typeof FULLFILIO_SOCIAL)[number]['name']

/** Links to Fullfilio's social pages: icons only, or icons with the handle. */
export function SocialLinks({ className, linkClassName, withHandles }: { className?: string; linkClassName?: string; withHandles?: boolean }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-2', className)}>
      {FULLFILIO_SOCIAL.map((s) => (
        <li key={s.name}>
          <a href={s.href} target="_blank" rel="noopener noreferrer me" aria-label={`Fullfilio on ${s.name}`} title={`Fullfilio on ${s.name}`}
            className={cn('inline-flex items-center gap-2 transition-colors', linkClassName)}>
            <BrandLogo brand={s.name === 'Facebook' ? 'facebook' : 'instagram'} size={20} decorative />
            {withHandles && <span>{s.handle}</span>}
          </a>
        </li>
      ))}
    </ul>
  )
}
