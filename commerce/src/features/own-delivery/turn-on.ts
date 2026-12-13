import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from '@/lib/toast'
import { type OwnDeliverySettings, saveOwnDeliverySettings, setOwnDeliveryEnabled } from '@/services/own-delivery'

/** The name Own Delivery takes when it is turned on with one click (changeable in Own Delivery → Settings). */
export const FULLFILIO_DELIVERY = 'Fullfilio Delivery'

const KEY = ['own-delivery', 'settings']

/**
 * One click: Own Delivery on with everything set up. The server makes the courier and the default rider fees, and every
 * business already has the Delivery man role; here the brand is Fullfilio Delivery (or the name chosen before) and
 * tracking codes start with FF unless a prefix was set.
 */
export function useTurnOnOwnDelivery() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (current?: OwnDeliverySettings) => {
      let next = await setOwnDeliveryEnabled(true, current?.brand_name?.trim() || FULLFILIO_DELIVERY)
      if (!next.tracking_prefix) next = await saveOwnDeliverySettings({ tracking_prefix: 'FF' })
      return next
    },
    onSuccess: (next) => {
      qc.setQueryData(KEY, next)
      void qc.invalidateQueries({ queryKey: ['couriers'] })
      toast.success(`${next.brand_name} is on. Add your riders to start delivering.`)
    },
  })
}
