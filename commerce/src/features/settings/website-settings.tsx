import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CHECKOUT_FIELDS, checkoutFieldModes } from '@/features/checkout/fields'
import type { CheckoutFieldMode } from '@/types/domain'
import { ListSetting, SettingCard, TextareaSetting, TextSetting, useSettingDraft } from './setting-form'

const MODE_LABEL: Record<CheckoutFieldMode, string> = { hidden: 'Off', optional: 'Optional', required: 'Required' }

/**
 * The website's own settings: its home page, the boxes at checkout and its policy pages. On Store → Theme, under the
 * theme (12 Dec 2026, at the owner's word: they were in Settings → Business profile, where a business selling on
 * Shopify saw them though nobody uses them). The page is closed while customers buy on Shopify or WooCommerce
 * (WebsiteGate), so they are seen only with Our store. Each card saves on its own, at once, as before.
 */
export function WebsiteSettings() {
  const storefront = useSettingDraft('storefront')
  const policies = useSettingDraft('policies')

  return (
    <div className="grid gap-4">
      <SettingCard setting={storefront} title="Home page" description="The announcement bar, the hero at the top and the footer of your website.">
        <TextSetting s={storefront} path={['announcement']} label="Announcement bar" hint="Leave empty to hide" />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextSetting s={storefront} path={['hero_title']} label="Hero title" />
          <TextSetting s={storefront} path={['hero_image_url']} label="Hero image URL" nullable />
          <TextSetting s={storefront} path={['hero_cta_label']} label="Button label" />
          <TextSetting s={storefront} path={['hero_cta_link']} label="Button link" mono />
        </div>
        <TextareaSetting s={storefront} path={['hero_subtitle']} label="Hero subtitle" rows={2} />
        <ListSetting s={storefront} path={['featured_category_slugs']} label="Featured collections" separator="comma" mono hint="Category handles, comma separated" />
        <TextareaSetting s={storefront} path={['footer_text']} label="Footer text" rows={2} />
      </SettingCard>

      <div id="checkout" className="scroll-mt-20" />
      <SettingCard setting={storefront} title="Checkout fields"
        description="Choose which boxes customers see at checkout. Name, mobile number, address and district are always asked.">
        <div className="divide-y rounded-lg border">
          {(() => {
            const modes = checkoutFieldModes(storefront.get(['checkout_fields']) as Partial<Record<string, CheckoutFieldMode>> | undefined)
            return CHECKOUT_FIELDS.map((f) => (
              <div key={f.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{f.label}</span>
                  {f.hint && <span className="block text-xs text-muted-foreground">{f.hint}</span>}
                </span>
                <Select value={modes[f.key]} disabled={!storefront.canEdit} onValueChange={(v) => storefront.set(['checkout_fields', f.key], v)}>
                  <SelectTrigger size="sm" className="w-32" aria-label={`${f.label} at checkout`}><SelectValue /></SelectTrigger>
                  <SelectContent>{(['hidden', 'optional', 'required'] as const).map((m) => <SelectItem key={m} value={m}>{MODE_LABEL[m]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            ))
          })()}
        </div>
      </SettingCard>

      <div id="policies" className="scroll-mt-20" />
      <SettingCard setting={policies} title="Policies" description="Shown on the storefront policy pages.">
        <TextareaSetting s={policies} path={['shipping']} label="Shipping policy" />
        <TextareaSetting s={policies} path={['returns']} label="Return & refund policy" />
        <TextareaSetting s={policies} path={['privacy']} label="Privacy policy" />
        <TextareaSetting s={policies} path={['terms']} label="Terms" />
      </SettingCard>
    </div>
  )
}
