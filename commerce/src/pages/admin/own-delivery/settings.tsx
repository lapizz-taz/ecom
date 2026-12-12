import { OdPage, useOwnDelivery } from '@/features/own-delivery/od-page'
import { OwnDeliverySettingsForm, OwnDeliverySwitchCard } from '@/features/own-delivery/settings-form'

/** The switch, the brand and every Own Delivery rule, with the rider fees. */
export default function OwnSettingsPage() {
  const s = useOwnDelivery().data
  return (
    <OdPage title="Settings">
      <div className="mx-auto max-w-3xl space-y-4">
        <OwnDeliverySwitchCard />
        {s?.enabled && <OwnDeliverySettingsForm settings={s} />}
      </div>
    </OdPage>
  )
}
