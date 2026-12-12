import { SettingCard, TextareaSetting, TextSetting, useSettingDraft } from './setting-form'
import { BrandName } from '@/components/brand/brand-logo'

// The store's home page, checkout fields and policies belong to the website Fullfilio builds, so they are on Store → Theme
// (website-settings.tsx), seen only while customers buy on it (12 Dec 2026, at the owner's word).

export function StoreSettings() {
  const store = useSettingDraft('store')

  return (
    <div className="grid gap-4">
      <SettingCard setting={store} title="Business profile" description="Shown on the storefront, invoices and customer messages."
        validate={() => (/^[A-Z0-9]{0,8}$/.test(String(store.get(['order_prefix']) ?? '')) ? null : 'Order prefix: up to 8 capital letters or digits, or leave it empty')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextSetting s={store} path={['name']} label="Store name" />
          <TextSetting s={store} path={['tagline']} label="Tagline" />
          <TextSetting s={store} path={['email']} label="Email" />
          <TextSetting s={store} path={['phone']} label="Phone" />
          <TextSetting s={store} path={['whatsapp']} label="WhatsApp number" hint="Customers can confirm their order here with one tap after checkout" />
          <TextSetting s={store} path={['address']} label="Address" className="sm:col-span-2" />
          <TextSetting s={store} path={['website_url']} label="Website" placeholder="https://" />
          <TextSetting s={store} path={['logo_url']} label="Logo URL" nullable placeholder="https://" />
          <TextSetting s={store} path={['social', 'facebook']} label={<BrandName brand="facebook">Facebook page</BrandName>} placeholder="https://facebook.com/…" />
          <TextSetting s={store} path={['social', 'instagram']} label={<BrandName brand="instagram">Instagram</BrandName>} placeholder="https://instagram.com/…" />
        </div>
        <p className="text-xs text-muted-foreground">Currency, time zone, order numbers and phone rules are in <a className="underline" href="/admin/settings?tab=advanced">Advanced settings</a>.</p>
      </SettingCard>

      <SettingCard setting={store} title="Legal & invoice details" description="Printed on invoices when filled in. Public: anyone can see what you enter here.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextSetting s={store} path={['legal', 'business_name']} label="Registered business name" placeholder="Same as store name if empty" />
          <TextSetting s={store} path={['legal', 'business_type']} label="Business type" placeholder="Proprietorship, partnership, limited company…" />
          <TextSetting s={store} path={['legal', 'trade_license']} label="Trade licence no." mono />
          <TextSetting s={store} path={['legal', 'bin']} label="BIN / VAT registration" mono />
          <TextSetting s={store} path={['legal', 'dbid']} label="DBID (e-commerce ID)" mono />
          <TextSetting s={store} path={['legal', 'support_hours']} label="Support hours" placeholder="Sat–Thu, 10 am – 8 pm" />
        </div>
        <TextareaSetting s={store} path={['legal', 'invoice_footer']} label="Invoice footer note" rows={2} hint="e.g. exchange policy or thank-you line" />
      </SettingCard>

    </div>
  )
}
