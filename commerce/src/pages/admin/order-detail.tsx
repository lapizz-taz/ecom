import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, ArrowLeftRight, ArrowRight, Ban, Check, Copy, CreditCard, ExternalLink, Factory, FileText, Layers, MoreHorizontal, Package, PackageMinus,
  PackageX, Pencil, Phone, PhoneCall, Printer, RefreshCw, Route, ShieldAlert, ShieldCheck, Tag, Truck, Undo2, Wallet, X,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { BrandLogo, BrandLogoFor, BrandName, brandOf } from '@/components/brand/brand-logo'
import { AutoOrderBar, useAutoOrder } from '@/features/orders/auto-order'
import { AddressDistrict } from '@/features/orders/address-district'
import { toast } from '@/lib/toast'
import { Can } from '@/components/common/permission-gate'
import { ActivityTimeline } from '@/components/common/activity-timeline'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { Money } from '@/components/common/money'
import { ErrorState, LoadingState, Spinner } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { SendOnWhatsapp } from '@/features/messaging/send-on-whatsapp'
import { CallButton } from '@/features/pbx/call-button'
import { CourierHistoryTable, courierHistoryOf } from '@/features/fraud/courier-history'
import {
  AssignCourierDialog, EditItemsDialog, EditOrderDialog, FraudDecisionDialog, PartialDeliveryDialog, RecordPaymentDialog, RefundDialog,
  RetainAdvanceDialog, ReturnDialog, ShipmentStatusDialog,
} from '@/features/orders/order-dialogs'
import { CourierJourney } from '@/features/orders/courier-journey'
import { ExchangeDialog } from '@/features/orders/exchange-dialog'
import { CancelOwnDeliveryDialog, ChangeDeliveryDialog, deliveryChange, ownBookingCancellable } from '@/features/own-delivery/cancel-delivery'
import { orderExchangeInfo } from '@/services/cod-wallet'
import { CourierRecordCards } from '@/features/orders/courier-record-cards'
import { PhoneMenu } from '@/features/orders/phone-menu'
import { itemOutcome, OutcomeTags, recordedBack } from '@/features/orders/item-outcome'
import { OrderBranch } from '@/features/orders/order-branch'
import { OrderClientInfo } from '@/features/orders/order-client-info'
import { CallHistoryCard } from '@/features/orders/call-history-card'
import { OrderSourceCard } from '@/features/orders/order-source-card'
import { eventLabel } from '@/features/sms/sms-text'
import { formatDateTime, formatMoney, formatNumber, formatPercent, titleCase, toNumber } from '@/lib/format'
import {
  ADVANCE_TYPE, CANCEL_VIA_COURIER, CANCELLABLE, CHARGE_KIND, CHARGE_SOURCE, EDITABLE, FRAUD_DECISION, FRAUD_STATUS, LOSABLE, MESSAGE_STATUS, NEEDS_REASON,
  NEXT_ACTIONS, ORDER_STATUS,
  PAYMENT_CHANNEL, PAYMENT_METHOD, PAYMENT_STATUS, PRODUCTION_STATUS, RECEIVABLE, RISK_LEVEL, SEGMENT, SHIPMENT_STATUS, STAGE, stageOf, statusBeyondStage,
} from '@/lib/status'
import { cn } from '@/lib/utils'
import { imageUrl } from '@/services/catalog'
import { orderChannelInfo, type OrderChannelInfo, retryChannelFulfillment, retryOrderSync, shopifyOrderAction } from '@/services/channels'
import { listOrderMessages } from '@/services/sms'
import {
  addOrderNote, approveOrders, dismissDuplicate, duplicateOrder, fraudReviewDecide, getOrder, getOrderBrief, listReviewStatuses, mergeOrders,
  checkGatewayPayment, type OrderDetail, orderMergeInfo, runFraudCheck, setWebOrderStatus, transitionOrder, verifyManualPayment,
  orderCostSummary,
} from '@/services/orders'
import type { OrderStatus } from '@/types/domain'
import { useDirectPrint } from '@/features/fulfillment/direct-print'
import { Expand } from '@/components/ui/expand'

type DialogName = 'payment' | 'refund' | 'retain' | 'courier' | 'shipment' | 'edit' | 'items' | 'return' | 'partial' | 'exchange' | 'exchange_return' | null

const GATEWAY_NAME: Record<string, string> = { bkash: 'bKash', paystation: 'PayStation' }

const EVENT_LABEL: Record<string, string> = {
  REVIEW_STATUS: 'Call',
  FROM_INCOMPLETE_CHECKOUT: 'Created from an incomplete checkout',
  PARTIAL_RECORDED: 'Partial delivery recorded',
  PARTIAL_RETURN_RECEIVED: 'Items sent back received',
  PARCEL_LOST: 'Parcel lost',
  PICKED_UP_DESPITE_CANCEL: 'Picked up before the cancel',
  EXCHANGE_CREATED: 'Exchange made',
  EXCHANGE_RECEIVED: 'Exchange: items received back',
}
type FraudAction = 'APPROVE' | 'REQUEST_ADVANCE' | 'REJECT'

function Row({ label, value, strong, muted, className }: { label: ReactNode; value: ReactNode; strong?: boolean; muted?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-4 text-sm', strong && 'font-medium', className)}>
      <dt className={cn(!strong && 'text-muted-foreground')}>{label}</dt>
      <dd className={cn('text-right tabular-nums', muted && 'text-muted-foreground')}>{value}</dd>
    </div>
  )
}

export default function OrderDetailPage() {
  const { id = '' } = useParams()
  const { can } = useAuth()
  const navigate = useNavigate()
  const directPrint = useDirectPrint()
  const queryClient = useQueryClient()
  const auto = useAutoOrder(id)
  const order = useQuery({ queryKey: ['order', id], queryFn: () => getOrder(id) })
  const seesCosts = can('finance.view') || can('orders.price_override')
  const costs = useQuery({ queryKey: ['order', id, 'costs'], queryFn: () => orderCostSummary(id), enabled: seesCosts })
  const [dialog, setDialog] = useState<DialogName>(null)
  const [transitionTo, setTransitionTo] = useState<OrderStatus | null>(null)
  const [fraudAction, setFraudAction] = useState<FraudAction | null>(null)
  const [confirmMerge, setConfirmMerge] = useState(false)
  const [dropOwn, setDropOwn] = useState(false)
  const [changing, setChanging] = useState(false)
  const duplicateOf = order.data?.duplicate_status === 'SUSPECTED' ? order.data.duplicate_of : order.data?.merged_into
  const related = useQuery({ queryKey: ['order-brief', duplicateOf], enabled: !!duplicateOf, queryFn: () => getOrderBrief(duplicateOf!) })
  // Exchanges made from this order, or the order this one replaces (only delivered orders and exchange orders have any).
  const exchanges = useQuery({ queryKey: ['order', id, 'exchanges'], enabled: !!order.data, queryFn: () => orderExchangeInfo(id) })

  // Approved Orders → Exchange → Receive opens "Receive what came back" here.
  const [params, setParams] = useSearchParams()
  const comingBack = exchanges.data?.exchanges.some((x) => x.coming_back)
  useEffect(() => {
    if (params.get('receive') !== 'exchange' || !exchanges.data) return
    if (comingBack && can('orders.status')) setDialog('exchange_return')
    setParams((p) => { const next = new URLSearchParams(p); next.delete('receive'); return next }, { replace: true })
  }, [params, exchanges.data, comingBack, can, setParams])
  // A list's ⋯ menu (Search) opens "Receive return…" or "Partial delivery…" here: ?action=return / partial.
  useEffect(() => {
    const action = params.get('action')
    if (!action || !order.data) return
    if ((action === 'return' || action === 'partial') && can('orders.status')) setDialog(action)
    setParams((p) => { const next = new URLSearchParams(p); next.delete('action'); return next }, { replace: true })
  }, [params, order.data, can, setParams])

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['order', id] })
    void queryClient.invalidateQueries({ queryKey: ['orders'] })
  }

  const transition = useMutation({
    mutationFn: ({ to, note }: { to: OrderStatus; note: string }) => transitionOrder(id, to, note),
    onSuccess: (_d, v) => { toast.success(`Order moved to ${ORDER_STATUS[v.to].label}`); refresh() },
  })
  const approve = useMutation({
    mutationFn: () => approveOrders([id]),
    onSuccess: (r) => {
      if (r.approved) toast.success('Approved — it is now in Approved Orders')
      else toast.error(r.failed[0]?.error.replace(/^[A-Z_]+: /, '') ?? 'Could not approve this order')
      refresh()
      // Working a queue: the next customer opens in this one's place.
      if (r.approved && auto.queue) void auto.next()
    },
  })
  const fraudCheck = useMutation({
    mutationFn: () => runFraudCheck(id, true),
    onSuccess: () => { toast.success('Fraud check completed'); refresh() },
  })
  const duplicate = useMutation({
    mutationFn: () => duplicateOrder(id),
    onSuccess: (o) => { toast.success(`Created ${o?.order_number}`); navigate(`/admin/orders/${o?.id}`) },
  })
  const merge = useMutation({
    mutationFn: () => mergeOrders(id, related.data!.id),
    onSuccess: () => { toast.success(`Merged into ${related.data?.order_number}`); refresh(); navigate(`/admin/orders/${related.data!.id}`) },
  })
  const dismiss = useMutation({
    mutationFn: () => dismissDuplicate(id),
    onSuccess: () => { toast.success('Marked as not a duplicate'); refresh() },
  })
  const verify = useMutation({
    mutationFn: ({ paymentId, approve }: { paymentId: string; approve: boolean }) => verifyManualPayment(paymentId, approve, approve ? 'Verified against statement' : 'Not found in statement'),
    onSuccess: (_d, v) => { toast.success(v.approve ? 'Payment verified' : 'Payment rejected'); refresh() },
  })

  const checkGateway = useMutation({
    mutationFn: (paymentId: string) => checkGatewayPayment(paymentId),
    onSuccess: ({ status }) => {
      const messages: Record<string, string> = {
        succeeded: 'Payment confirmed by the gateway', already_succeeded: 'Payment was already confirmed',
        pending: 'Not paid yet — the gateway is still waiting for the customer', failed: 'The gateway reports this payment failed',
        amount_mismatch: 'Paid, but the amount does not match — held for review',
      }
      toast[status === 'succeeded' || status === 'already_succeeded' ? 'success' : 'info'](messages[status] ?? `Gateway answered: ${status.replace(/_/g, ' ')}`)
      refresh()
    },
  })

  if (order.isLoading) return <LoadingState />
  if (order.error) return <ErrorState error={order.error} onRetry={() => order.refetch()} />
  if (!order.data) return <ErrorState error={new Error('NOT_FOUND: Order not found')} />
  const o = order.data
  const status = o.status as OrderStatus
  const shipment = o.shipments.find((s) => s.is_active)
  const production = o.production_orders.find((p) => p.status !== 'CANCELLED')
  const pendingVerification = o.payments.filter((p) => p.status === 'REQUIRES_VERIFICATION')
  const inReview = ['FRAUD_REVIEW', 'ADVANCE_REQUIRED', 'REJECTED_FRAUD', 'CONFIRMATION_REQUIRED', 'PENDING', 'FRAUD_CHECK'].includes(status)
  const unresolvedAdvance = ['CANCELLED', 'REJECTED_FRAUD', 'RETURNED', 'FAILED_DELIVERY'].includes(status) && !o.delivered_at
    && toNumber(o.amount_paid) > 0 && !o.advance_resolution
  const partialBack = toNumber(o.partial_return_amount)
  const remainingCod = Math.max(toNumber(o.total_amount) - partialBack - toNumber(o.amount_paid), 0)
  const stage = stageOf(status, o.confirmed_at)
  const isWeb = stage === 'WEB'
  const closed = ['CANCELLED', 'REJECTED_FRAUD'].includes(status)
  const canReceive = RECEIVABLE.includes(status) && (status !== 'PENDING_CANCEL' || !!o.shipped_at)
  const canPartial = ['SHIPPED', 'FAILED_DELIVERY'].includes(status) || (status === 'PARTIALLY_DELIVERED' && partialBack === 0)
  const pendingExchange = exchanges.data?.exchanges.find((x) => x.coming_back)
  const courierHasIt = CANCEL_VIA_COURIER.includes(status) && !!shipment && (status === 'SHIPPED' || !!shipment.tracking_number)
  // Newest first. Events saved together (an order placed, its stock and risk check) share one time
  // and come oldest first, so they are turned around before the sort, which keeps ties in place.
  // Booked with Fullfilio Delivery by mistake and still at the shop: cancel it here, then book another courier.
  const ownCancellable = (can('orders.update') || can('own_delivery.dispatch'))
    && ownBookingCancellable(shipment ? { provider: shipment.couriers?.provider, status: shipment.status } : null)
  const change = can('orders.fulfill')
    ? deliveryChange(status, shipment ? { provider: shipment.couriers?.provider, status: shipment.status, tracking_number: shipment.tracking_number } : null)
    : null
  const canChange = !!change && (change === 'none' || ownCancellable)
  const history = [...o.order_status_history].reverse().sort((a, b) => b.created_at.localeCompare(a.created_at))
  const notes = [...o.order_notes].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const fc = o.fraud_check
  // What "Partial delivery…" recorded as sent back, per item, and whether anything is known at all.
  const sentBack = recordedBack(o.order_status_history as Array<{ created_at: string; metadata?: unknown }>)
  const partialKnown = sentBack.size > 0 || o.order_items.some((i) => i.returned_quantity + i.damaged_quantity > 0)
  // Approval lives on the call card for web orders.
  const next = (NEXT_ACTIONS[status] ?? []).filter((a) => a.to !== 'CONFIRMED')

  return (
    <div className="space-y-4">
      {directPrint.dialog}
      <div className="no-print">
        <Link to={isWeb ? '/admin/orders/web' : '/admin/orders/approved'} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> {isWeb ? 'Web orders' : 'Approved orders'}
        </Link>
      </div>

      <AutoOrderBar auto={auto} />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-medium">{o.order_number}</h1>
            {isWeb ? <Badge variant="outline">Web order</Badge> : <StatusBadge value={stage} map={STAGE} />}
            {/* The status only when it says more than the stage ("RTS" already means Ready to ship). */}
            {statusBeyondStage(stage, status) && <StatusBadge value={status} map={ORDER_STATUS} />}
            <StatusBadge value={o.payment_status} map={PAYMENT_STATUS} />
            <StatusBadge value={o.fraud_status} map={FRAUD_STATUS} />
            {o.source === 'ADMIN' && <Badge variant="outline">Manual order</Badge>}
            {o.label_printed_at
              ? <Badge variant="success" className="gap-1" title={formatDateTime(o.label_printed_at)}><Tag className="size-3" /> Label printed{o.label_print_count > 1 ? ` ${o.label_print_count}×` : ''}</Badge>
              : <Badge variant="neutral" className="gap-1"><Tag className="size-3" /> Label not printed</Badge>}
            {o.merged_count > 0 && <Badge variant="info" className="gap-1"><Layers className="size-3" /> {o.merged_count} checkout{o.merged_count === 1 ? '' : 's'} merged in</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">
            {formatDateTime(o.created_at)} · {o.customer_name} · <PhoneMenu orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind={isWeb ? 'WEB_ORDER' : 'APPROVED_ORDER'} /> · <BrandName value={o.payment_method} size={14}>{PAYMENT_METHOD[o.payment_method]}</BrandName>
            {o.attribution && o.attribution.channel !== 'unknown' && <> · from <span className="font-medium text-foreground">{o.attribution.source}</span>{o.attribution.campaign && <> · {o.attribution.campaign}</>}</>}
          </p>
        </div>
        {/* On a phone: the next step across the full width first, the other buttons sharing the row under it. */}
        <div className="no-print flex flex-wrap items-center gap-2 max-sm:[&>button:not([aria-label='More actions'])]:flex-1">
          {can('orders.fulfill') && !['CANCELLED', 'REJECTED_FRAUD'].includes(status) && (
            <Button size="sm" variant="outline" disabled={directPrint.busy} onClick={() => void directPrint.print([o.id], 'label')}><Printer /> {o.label_printed_at ? 'Reprint label' : 'Print label'}</Button>
          )}
          {can('orders.status') && next.map((a) => (
            <Button key={a.to} size="sm" variant={a === next[0] ? 'default' : 'outline'} disabled={transition.isPending}
              className={a === next[0] ? 'max-sm:order-first max-sm:basis-full' : undefined}
              onClick={() => (NEEDS_REASON.includes(a.to) ? setTransitionTo(a.to) : transition.mutate({ to: a.to, note: '' }))}>
              {transition.isPending && transition.variables?.to === a.to ? <Spinner /> : <Check />} {a.label}
            </Button>
          ))}
          {can('orders.status') && canReceive && (
            <Button size="sm" className="max-sm:order-first max-sm:basis-full" onClick={() => setDialog('return')}><Undo2 /> {status === 'PARTIALLY_DELIVERED' ? 'Receive items sent back' : 'Receive return'}</Button>
          )}
          {can('orders.cancel') && courierHasIt ? (
            <Button size="sm" variant="outline" onClick={() => setTransitionTo('PENDING_CANCEL')} aria-label="Ask courier to cancel"><Ban /> <span className="sm:hidden">Cancel</span><span className="hidden sm:inline">Ask courier to cancel</span></Button>
          ) : can('orders.cancel') && CANCELLABLE.includes(status) && (
            <Button size="sm" variant="outline" onClick={() => setTransitionTo('CANCELLED')}><Ban /> Cancel</Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon-sm" variant="outline" aria-label="More actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {can('orders.update') && EDITABLE.includes(status) && (
                <>
                  <DropdownMenuItem asChild><Link to={`/admin/orders/${o.id}/edit`}><Pencil /> Edit order</Link></DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setDialog('edit')}><Pencil /> Quick edit details</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setDialog('items')}><Package /> Edit items</DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem disabled={directPrint.busy} onClick={() => void directPrint.print([o.id], 'invoice')}><FileText /> Print invoice</DropdownMenuItem>
              <DropdownMenuItem asChild><Link to={`/admin/orders/${o.id}/packing-slip`}><Printer /> Packing slip</Link></DropdownMenuItem>
              {can('orders.create') && <DropdownMenuItem onClick={() => duplicate.mutate()}><Copy /> Duplicate order</DropdownMenuItem>}
              {can('orders.create') && status === 'DELIVERED' && !pendingExchange && (
                <DropdownMenuItem onClick={() => setDialog('exchange')}><ArrowLeftRight /> Exchange…</DropdownMenuItem>
              )}
              {can('fraud.review') && inReview && <DropdownMenuItem onClick={() => fraudCheck.mutate()}><RefreshCw /> Re-run fraud check</DropdownMenuItem>}
              {can('orders.status') && (canPartial || status === 'SHIPPED' || LOSABLE.includes(status)) && <DropdownMenuSeparator />}
              {can('orders.status') && canPartial && (
                <DropdownMenuItem onClick={() => setDialog('partial')}><PackageMinus /> Partial delivery…</DropdownMenuItem>
              )}
              {can('orders.status') && (status === 'SHIPPED' || (status === 'PENDING_CANCEL' && o.shipped_at)) && (
                <DropdownMenuItem onClick={() => transition.mutate({ to: 'RETURNING', note: '' })}><Undo2 /> Parcel coming back</DropdownMenuItem>
              )}
              {can('orders.status') && LOSABLE.includes(status) && (
                <DropdownMenuItem onClick={() => setTransitionTo('LOST')}><PackageX /> Lost by courier…</DropdownMenuItem>
              )}
              {(ownCancellable || canChange) && <DropdownMenuSeparator />}
              {canChange && <DropdownMenuItem onClick={() => setChanging(true)}><Truck /> Change delivery method…</DropdownMenuItem>}
              {ownCancellable && <DropdownMenuItem onClick={() => setDropOwn(true)}><PackageX /> Cancel Fullfilio Delivery…</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {isWeb && !closed && (
        <CallOutcomeCard order={o} onChanged={refresh} onApprove={() => approve.mutate()} approving={approve.isPending || auto.moving}
          onSaved={auto.queue ? () => void auto.next() : undefined} />
      )}

      {o.duplicate_status === 'SUSPECTED' && related.data && (
        <Card className="border-amber-300 bg-amber-50/60">
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 text-sm">
              <Copy className="mt-0.5 size-5 text-amber-600" />
              <div>
                <p className="font-medium">
                  {DUPLICATE_DONE.includes(related.data.status)
                    ? 'This customer ordered before — '
                    : o.duplicate_reason === 'APPROVED' ? 'Maybe duplicate — this customer already has ' : 'Possible duplicate of '}
                  <Link to={`/admin/orders/${related.data.id}`} className="font-mono underline">{related.data.order_number}</Link>
                  {DUPLICATE_DONE.includes(related.data.status)
                    ? ` is already ${ORDER_STATUS[related.data.status as OrderStatus].label.toLowerCase()}, so this is most likely a new order`
                    : o.duplicate_reason === 'APPROVED' && ' in Approved Orders'}
                </p>
                <p className="text-muted-foreground">
                  {related.data.customer_name} · <Money value={related.data.total_amount} /> · {formatDateTime(related.data.created_at)} · {ORDER_STATUS[related.data.status as OrderStatus].label}
                </p>
              </div>
            </div>
            {can('orders.update') && (
              <div className="flex flex-wrap gap-2">
                {o.duplicate_reason === 'APPROVED'
                  ? <Button size="sm" asChild><Link to={`/admin/orders/${related.data.id}`}>Open {related.data.order_number}</Link></Button>
                  : <Button size="sm" onClick={() => setConfirmMerge(true)}><Layers /> Merge into {related.data.order_number}</Button>}
                <Button size="sm" variant="outline" onClick={() => dismiss.mutate()} disabled={dismiss.isPending}><X /> Not a duplicate</Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {(o.merged_count > 0 || o.merged_into) && <MergeInfoCard orderId={o.id} />}
      {exchanges.data && (exchanges.data.exchanges.length > 0 || exchanges.data.exchange_for) && (
        <ExchangeCard info={exchanges.data} canReceive={can('orders.status')} onReceive={() => setDialog('exchange_return')} />
      )}
      {o.merged_into && related.data && (
        <Card className="border-sky-300 bg-sky-50/60">
          <CardContent className="flex items-center gap-3 text-sm">
            <Layers className="size-5 text-sky-600" />
            <p>This order was merged into <Link to={`/admin/orders/${related.data.id}`} className="font-mono font-medium underline">{related.data.order_number}</Link> — ship that order instead.</p>
          </CardContent>
        </Card>
      )}
      <ConfirmDialog
        open={confirmMerge}
        onOpenChange={setConfirmMerge}
        title={`Merge ${o.order_number} into ${related.data?.order_number ?? ''}?`}
        description="All items move to the other order (one parcel, one delivery charge) and this order is cancelled as merged. The customer is not sent a cancellation message."
        confirmLabel="Merge orders"
        onConfirm={() => merge.mutateAsync()}
      />

      {can('fraud.review') && ['FRAUD_REVIEW', 'ADVANCE_REQUIRED', 'REJECTED_FRAUD'].includes(status) && (
        <Card className="border-amber-300 bg-amber-50/50">
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 text-sm">
              <ShieldAlert className="mt-0.5 size-5 text-amber-600" />
              <div>
                <p className="font-medium">{status === 'ADVANCE_REQUIRED' ? `Waiting for an advance of ${formatMoney(Math.max(toNumber(o.advance_required) - toNumber(o.amount_paid), 0))}` : status === 'REJECTED_FRAUD' ? 'Rejected by fraud rules' : 'Needs a fraud review decision'}</p>
                <p className="text-muted-foreground">{fc?.recommendation ?? 'Review the risk analysis below and decide.'}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setFraudAction('APPROVE')}><ShieldCheck /> Approve</Button>
              <Button size="sm" variant="outline" onClick={() => setFraudAction('REQUEST_ADVANCE')}><Wallet /> Request advance</Button>
              {status !== 'REJECTED_FRAUD' && <Button size="sm" variant="destructive" onClick={() => setFraudAction('REJECT')}><X /> Reject</Button>}
            </div>
          </CardContent>
        </Card>
      )}

      {pendingVerification.length > 0 && can('payments.verify') && (
        <Card className="border-sky-300">
          <CardHeader><CardTitle className="text-sm">Customer reported a payment — verify it against your statement</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {pendingVerification.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
                <div>
                  <p className="font-medium"><Money value={p.amount} /> via {PAYMENT_CHANNEL[p.channel]} · TrxID <span className="font-mono">{p.provider_transaction_id}</span></p>
                  <p className="text-muted-foreground">From {p.payer_phone ?? '—'} · {formatDateTime(p.created_at)}{p.failure_reason ? ` · ${p.failure_reason}` : ''}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => verify.mutate({ paymentId: p.id, approve: true })} disabled={verify.isPending}><Check /> Verified</Button>
                  <Button size="sm" variant="outline" onClick={() => verify.mutate({ paymentId: p.id, approve: false })} disabled={verify.isPending}><X /> Not received</Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <CourierRecordCards orderId={o.id} phone={o.customer_phone} createdAt={o.created_at} />

      {/* On a phone the two columns become one list in this order: products, address, customer, money,
          courier, payments, the rest, and the long activity log last. On a computer: as before. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="contents lg:block lg:min-w-0 lg:space-y-4">
          <Card className="max-lg:order-1">
            <CardHeader>
              <CardTitle className="text-sm">Products</CardTitle>
              {can('orders.update') && EDITABLE.includes(status) && <CardAction><Button size="sm" variant="ghost" onClick={() => setDialog('items')}><Pencil /> Edit</Button></CardAction>}
            </CardHeader>
            <CardContent>
              {status === 'PARTIALLY_DELIVERED' && !partialKnown && (
                <p className="mb-2 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
                  Not recorded yet which item came back. Use Partial delivery… (⋯ menu), or scan the parcel when it arrives.
                </p>
              )}
              <ul className="divide-y">
                {o.order_items.map((i) => (
                  <li key={i.id} className="flex gap-3 py-2.5 first:pt-0">
                    {i.image_url ? <img src={imageUrl(i.image_url, 120)} alt="" className="size-12 rounded-md bg-muted object-cover" /> : <div className="size-12 rounded-md bg-muted" />}
                    <div className="min-w-0 flex-1 text-sm">
                      <Link to={`/admin/products/${i.product_id}`} className="font-medium hover:underline">{i.product_name}</Link>
                      <p className="text-muted-foreground">{i.variant_title ? `${i.variant_title} · ` : ''}{i.sku}{i.requires_production && ' · made to order'}</p>
                      {(() => {
                        // Partly delivered: what the customer kept and what came back; otherwise what came back.
                        const outcome = status === 'PARTIALLY_DELIVERED' && !partialKnown ? null
                          : itemOutcome(i.quantity, i.returned_quantity, i.damaged_quantity, sentBack.get(i.id) ?? 0, status === 'PARTIALLY_DELIVERED')
                        return outcome && <OutcomeTags outcome={outcome} quantity={i.quantity} className="mt-1" />
                      })()}
                    </div>
                    <div className="text-right text-sm tabular-nums">
                      <p>{formatMoney(i.unit_price)} × {i.quantity}</p>
                      {toNumber(i.discount_amount) > 0 && <p className="text-xs text-muted-foreground">−{formatMoney(i.discount_amount)}</p>}
                      <p className="font-medium">{formatMoney(i.line_total)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <div className="grid gap-4 max-lg:order-4 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-sm">Pricing</CardTitle></CardHeader>
              <CardContent>
                <dl className="space-y-1.5">
                  <Row label="Products subtotal" value={formatMoney(o.subtotal)} />
                  {toNumber(o.coupon_discount) > 0 && <Row label={`Coupon ${o.coupon_code ?? ''}`} value={`−${formatMoney(o.coupon_discount)}`} />}
                  {toNumber(o.manual_discount) > 0 && <Row label="Discount" value={`−${formatMoney(o.manual_discount)}`} />}
                  <Row label={`Delivery${o.delivery_zone ? ` (${o.delivery_zone.name})` : ''}`} value={formatMoney(o.delivery_charge)} />
                  {toNumber(o.delivery_discount) > 0 && <Row label="Free delivery" value={`−${formatMoney(o.delivery_discount)}`} />}
                  {toNumber(o.tax_amount) > 0 && <Row label="Tax &amp; fees" value={formatMoney(o.tax_amount)} />}
                  <Row label="Order total" value={formatMoney(o.total_amount)} strong className="border-t pt-1.5" />
                  {partialBack > 0 && <Row label="Sent back (partial delivery)" value={`−${formatMoney(partialBack)}`} />}
                  {toNumber(o.advance_required) > 0 && <Row label={`Advance required (${ADVANCE_TYPE[o.advance_type]})`} value={formatMoney(o.advance_required)} muted />}
                  <Row label="Paid" value={toNumber(o.amount_paid) > 0 ? `−${formatMoney(o.amount_paid)}` : formatMoney(0)} />
                  {toNumber(o.amount_refunded) > 0 && <Row label="Refunded" value={formatMoney(o.amount_refunded)} muted />}
                  <Row label="Remaining COD" value={formatMoney(remainingCod)} strong className="border-t pt-1.5" />
                </dl>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">Financial summary</CardTitle></CardHeader>
              <CardContent>
                {seesCosts && costs.data ? (
                  <dl className="space-y-1.5">
                    <Row label="Product revenue" value={formatMoney(toNumber(o.subtotal) - toNumber(o.discount_total))} />
                    <Row label="Delivery income" value={formatMoney(toNumber(o.delivery_charge) - toNumber(o.delivery_discount))} />
                    <Row label="Cost of goods" value={`−${formatMoney(costs.data.cost_total)}`} />
                    <Row label="Gross profit" value={formatMoney(toNumber(o.total_amount) - toNumber(costs.data.cost_total))} strong className="border-t pt-1.5" />
                    {shipment && <Row label="Courier cost" value={`−${formatMoney(shipment.shipping_cost)}`} />}
                    {shipment && toNumber(shipment.return_charge) > 0 && ['RETURNED', 'FAILED_DELIVERY'].includes(status) && <Row label="Return charge" value={`−${formatMoney(shipment.return_charge)}`} />}
                    <Row label="Contribution" strong className="border-t pt-1.5"
                      value={formatMoney(toNumber(o.total_amount) - toNumber(costs.data.cost_total) - toNumber(shipment?.shipping_cost))} />
                    <p className="pt-1 text-xs text-muted-foreground">Revenue and cost post to the ledger automatically when the order is delivered.</p>
                  </dl>
                ) : <p className="text-sm text-muted-foreground">{seesCosts ? 'Loading costs…' : 'Costs are visible to finance staff.'}</p>}
              </CardContent>
            </Card>
          </div>

          <Card className="max-lg:order-6">
            <CardHeader>
              <CardTitle className="text-sm">Payments</CardTitle>
              <CardAction className="flex gap-1">
                {can('payments.record') && remainingCod > 0 && !['CANCELLED', 'REJECTED_FRAUD'].includes(status) && (
                  <Button size="sm" variant="ghost" onClick={() => setDialog('payment')}><CreditCard /> Record payment</Button>
                )}
                {can('refunds.manage') && toNumber(o.amount_paid) > 0 && o.advance_resolution !== 'RETAINED' && (
                  <Button size="sm" variant="ghost" onClick={() => setDialog('refund')}><Undo2 /> Refund</Button>
                )}
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-3">
              {unresolvedAdvance && can('refunds.manage') && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 p-3 text-sm">
                  <span><Money value={o.amount_paid} /> was paid on an order that won't be delivered. Refund it or keep it.</span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setDialog('refund')}>Refund</Button>
                    <Button size="sm" variant="outline" onClick={() => setDialog('retain')}>Keep as income</Button>
                  </div>
                </div>
              )}
              {o.order_payments.length === 0 && o.payments.length === 0 ? <p className="text-sm text-muted-foreground">No payments yet.</p> : (
                <ul className="divide-y text-sm">
                  {[...o.order_payments].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((p) => (
                    <li key={p.id} className="flex justify-between gap-3 py-2">
                      <div>
                        <p className="font-medium">{titleCase(p.kind)} · {PAYMENT_CHANNEL[p.channel]}</p>
                        <p className="text-xs text-muted-foreground">{formatDateTime(p.created_at)}{p.reference ? ` · ${p.reference}` : ''}{p.note ? ` · ${p.note}` : ''}</p>
                      </div>
                      <Money value={p.kind === 'REFUND' ? -p.amount : p.amount} className={cn('font-medium', p.kind === 'REFUND' && 'text-red-600')} />
                    </li>
                  ))}
                  {o.payments.filter((p) => !['SUCCEEDED', 'REQUIRES_VERIFICATION'].includes(p.status)).map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-muted-foreground">
                      <span className="min-w-0"><BrandName value={p.provider}>{GATEWAY_NAME[p.provider] ?? p.provider}</BrandName> attempt · {titleCase(p.status)}{p.failure_reason ? ` · ${p.failure_reason}` : ''}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        {GATEWAY_NAME[p.provider] && can('payments.verify')
                          && (p.status === 'PENDING' || (p.status === 'FAILED' && !o.payments.some((x) => x.status === 'SUCCEEDED'))) && (
                          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={checkGateway.isPending} onClick={() => checkGateway.mutate(p.id)}>
                            {checkGateway.isPending && checkGateway.variables === p.id ? <Spinner /> : <RefreshCw />} Check with {GATEWAY_NAME[p.provider]}
                          </Button>
                        )}
                        <Money value={p.amount} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className="max-lg:order-5">
            <CardHeader>
              <CardTitle className="text-sm">Courier</CardTitle>
              {can('shipments.manage') && !['CANCELLED', 'REJECTED_FRAUD', 'DELIVERED', 'RETURNED'].includes(status) && (
                <CardAction className="flex gap-1">
                  {shipment && <Button size="sm" variant="ghost" onClick={() => setDialog('shipment')}><RefreshCw /> Update status</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setDialog('courier')}><Truck /> {shipment ? 'Change' : 'Assign courier'}</Button>
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              {!shipment ? <p className="text-sm text-muted-foreground">No courier assigned yet.</p> : (
                <div className="space-y-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <BrandName value={shipment.couriers?.provider} className="font-medium">{shipment.couriers?.name}</BrandName>
                    <StatusBadge value={shipment.status} map={SHIPMENT_STATUS} />
                    {shipment.tracking_number && <span className="font-mono">{shipment.tracking_number}</span>}
                    {shipment.couriers?.tracking_url_template && shipment.tracking_number && (
                      <a href={shipment.couriers.tracking_url_template.replace('{tracking}', shipment.tracking_number)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
                        Track <ExternalLink className="size-3" />
                      </a>
                    )}
                    {/* An Own Delivery parcel has its own page: rider, attempts, approvals and cash in one timeline. */}
                    {shipment.couriers?.provider === 'own' && can('own_delivery.view') && (
                      <Link to={`/admin/own-delivery/parcels/${shipment.id}`} className="underline">Parcel page</Link>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                    <div><dt className="text-xs text-muted-foreground">Shipping cost</dt><dd><Money value={shipment.shipping_cost} /></dd></div>
                    <div><dt className="text-xs text-muted-foreground">COD to collect</dt><dd><Money value={shipment.cod_amount} /></dd></div>
                    <div><dt className="text-xs text-muted-foreground">COD collected</dt><dd><Money value={shipment.cod_collected} /></dd></div>
                    <div><dt className="text-xs text-muted-foreground">Delivered</dt><dd>{formatDateTime(shipment.delivered_at)}</dd></div>
                  </dl>
                  <CourierCharges charges={shipment.shipment_charges} />
                  {(shipment.tracking_number || shipment.consignment_id || shipment.shipment_events.length > 0) && (
                    <div className="space-y-2 border-t pt-3">
                      <p className="flex items-center gap-1.5 text-sm font-medium">{brandOf(shipment.couriers?.provider) ? <BrandLogoFor value={shipment.couriers?.provider} size={16} /> : <Route className="size-4 text-muted-foreground" />} {shipment.couriers?.name ?? 'Courier'}'s journey</p>
                      <CourierJourney shipmentId={shipment.id} />
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {production && (
            <Card className="max-lg:order-7">
              <CardHeader>
                <CardTitle className="text-sm">Production</CardTitle>
                <CardAction><Button size="sm" variant="ghost" asChild><Link to={`/admin/production/${production.id}`}><Factory /> Open</Link></Button></CardAction>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-3 text-sm">
                <StatusBadge value={production.status} map={PRODUCTION_STATUS} />
                <span className="text-muted-foreground">Priority {titleCase(production.priority)} · deadline {production.deadline ?? '—'}</span>
                {production.rejection_count > 0 && <Badge variant="warning">QC rejected {production.rejection_count}×</Badge>}
              </CardContent>
            </Card>
          )}

          <div className="empty:hidden max-lg:order-8"><CustomerMessages orderId={o.id} /></div>

          <div className="max-lg:order-9"><NotesCard orderId={o.id} notes={notes} onAdded={refresh} canAdd={can('orders.update')} phone={o.customer_phone} /></div>

          {can('calls.view') && <div className="empty:hidden max-lg:order-10"><CallHistoryCard orderId={o.id} /></div>}

          <Card className="max-lg:order-last">
            <CardHeader><CardTitle className="text-sm">Activity</CardTitle></CardHeader>
            <CardContent>
              <ActivityTimeline searchable items={history.map((h) => {
                const to = h.to_status as OrderStatus | null
                const label = to ? `${h.from_status ? `moved it from ${ORDER_STATUS[h.from_status as OrderStatus].label} to` : 'set it to'} ${ORDER_STATUS[to].label}` : (EVENT_LABEL[h.event] ?? titleCase(h.event)).toLowerCase()
                const danger = to === 'CANCELLED' || to === 'RETURNED' || to === 'LOST' || to === 'FAILED_DELIVERY'
                return {
                  id: h.id, actor: h.actor_name, at: h.created_at, text: `${label} ${h.message ?? ''}`,
                  action: to ? <>{h.from_status ? <>moved it from <b className="font-medium text-foreground">{ORDER_STATUS[h.from_status as OrderStatus].label}</b> to </> : 'set it to '}<b className="font-medium text-foreground">{ORDER_STATUS[to].label}</b></> : label,
                  icon: to ? <ArrowRight /> : undefined,
                  tone: danger ? 'danger' as const : to === 'DELIVERED' ? 'success' as const : 'default' as const,
                  body: h.message || undefined,
                }
              })} />
            </CardContent>
          </Card>
        </div>

        <div className="contents lg:block lg:space-y-4">
          <Card className="max-lg:order-3">
            <CardHeader>
              <CardTitle className="text-sm">Customer</CardTitle>
              <CardAction><Button size="sm" variant="ghost" asChild><Link to={`/admin/customers/${o.customer_id}`}>View</Link></Button></CardAction>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div>
                <p className="font-medium">{o.customer_name}</p>
                <PhoneMenu orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind={isWeb ? 'WEB_ORDER' : 'APPROVED_ORDER'} />
                {o.customer_email && <p className="text-muted-foreground">{o.customer_email}</p>}
              </div>
              {o.customer && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {/* "High risk" here is this shop's own record with the customer, not the couriers' (the Delivery record):
                        named so the two are not read as one label saying two things. */}
                    {o.customer.segment === 'HIGH_RISK'
                      ? <Badge variant="danger" title={`With your shop: ${o.customer.delivered_orders} delivered, ${o.customer.failed_deliveries + o.customer.returned_orders} failed or returned, ${o.customer.cancelled_orders} cancelled. The Delivery record above is what the couriers say.`}>High risk with your shop</Badge>
                      : <StatusBadge value={o.customer.segment} map={SEGMENT} />}
                    {o.customer.status === 'BLOCKED' && <Badge variant="destructive">Blocked</Badge>}
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-md bg-muted/50 p-2"><dt className="text-xs text-muted-foreground">Orders</dt><dd className="font-medium">{o.customer.total_orders}</dd></div>
                    <div className="rounded-md bg-muted/50 p-2"><dt className="text-xs text-muted-foreground">Delivered</dt><dd className="font-medium">{o.customer.delivered_orders}</dd></div>
                    <div className="rounded-md bg-muted/50 p-2"><dt className="text-xs text-muted-foreground">Failed/ret.</dt><dd className="font-medium">{o.customer.failed_deliveries + o.customer.returned_orders}</dd></div>
                  </dl>
                  <p className="text-xs text-muted-foreground">Lifetime spend <Money value={o.customer.total_spent} /> · cancelled {o.customer.cancelled_orders}</p>
                </>
              )}
              <div className="border-t pt-3">
                <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Placed from</p>
                <OrderClientInfo orderId={o.id} ip={o.client_ip} userAgent={o.user_agent} />
              </div>
            </CardContent>
          </Card>

          <Card className="max-lg:order-2">
            <CardHeader>
              <CardTitle className="text-sm">Shipping</CardTitle>
              {can('orders.update') && EDITABLE.includes(status) && <CardAction><Button size="sm" variant="ghost" onClick={() => setDialog('edit')}><Pencil /> Edit</Button></CardAction>}
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p>{o.shipping_address}</p>
              <p className="text-muted-foreground">{[o.shipping_area, o.shipping_city, o.shipping_district, o.shipping_postal_code].filter(Boolean).join(', ')}</p>
              {!o.shipping_district && <p className="text-xs text-muted-foreground"><AddressDistrict address={o.shipping_address} area={o.shipping_area} /></p>}
              <p className="text-muted-foreground">Method: {titleCase(o.delivery_method)}</p>
              {o.customer_note && <p className="mt-2 rounded-md bg-muted/60 p-2"><span className="font-medium">Customer note:</span> {o.customer_note}</p>}
              <OrderBranch orderId={o.id} branchId={o.branch_id} status={o.status} />
            </CardContent>
          </Card>

          <div className="empty:hidden max-lg:order-11"><OrderSourceCard orderId={o.id} attribution={o.attribution} orderStatus={status} /></div>
          {o.sales_channel_id && <div className="empty:hidden max-lg:order-12"><ChannelOrderCard orderId={o.id} status={o.status} /></div>}

          <Can permission="fraud.view">
            <Card className="max-lg:order-13">
              <CardHeader>
                <CardTitle className="text-sm">Fraud analysis</CardTitle>
                {can('fraud.review') && (
                  <CardAction><Button size="sm" variant="ghost" onClick={() => fraudCheck.mutate()} disabled={fraudCheck.isPending}>{fraudCheck.isPending ? <Spinner /> : <RefreshCw />} Re-check</Button></CardAction>
                )}
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {!fc ? <p className="text-muted-foreground">No fraud check recorded.</p> : (
                  <>
                    <div className="flex items-center gap-2">
                      <StatusBadge value={fc.risk_level} map={RISK_LEVEL} />
                      <span className="text-muted-foreground">score {formatNumber(fc.risk_score, 1)} / 100</span>
                      <StatusBadge value={o.fraud_decision} map={FRAUD_DECISION} />
                    </div>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                      <Row label="Courier score" value={fc.courier_score !== null ? formatPercent(fc.courier_score) : '—'} />
                      <Row label="Past orders" value={fc.previous_orders} />
                      <Row label="Delivered" value={fc.delivered_orders} />
                      <Row label="Cancelled" value={fc.cancelled_orders} />
                      <Row label="Returned" value={fc.returned_orders} />
                      <Row label="Failed" value={fc.failed_delivery_orders} />
                      <Row label="Cancel rate" value={formatPercent(fc.cancellation_rate)} />
                      <Row label="Fail rate" value={formatPercent(fc.failed_delivery_rate)} />
                    </dl>
                    {courierHistoryOf(fc.provider_response) && (
                      <div className="border-t pt-3">
                        <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground"><BrandLogo brand="courier-history" size={16} decorative />Courier history</p>
                        <CourierHistoryTable result={courierHistoryOf(fc.provider_response)!} />
                      </div>
                    )}
                    {Array.isArray(fc.matched_rules) && fc.matched_rules.length > 0 && (
                      <div>
                        <p className="mb-1 text-xs text-muted-foreground">Matched rules</p>
                        <ul className="space-y-1">
                          {(fc.matched_rules as Array<{ name: string; decision: keyof typeof FRAUD_DECISION; advance_amount: number }>).map((r) => (
                            <li key={r.name} className="flex justify-between gap-2"><span>{r.name}</span><span className="text-muted-foreground">{FRAUD_DECISION[r.decision]?.label}{r.advance_amount > 0 ? ` · ${formatMoney(r.advance_amount)}` : ''}</span></li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">Provider: {fc.providers?.join(', ') || fc.provider} · {fc.status}{fc.error ? ` · ${fc.error}` : ''} · {formatDateTime(fc.created_at)}</p>
                  </>
                )}
                {o.fraud_reviews.length > 0 && (
                  <div className="border-t pt-2">
                    <p className="mb-1 text-xs text-muted-foreground">Review decisions</p>
                    {o.fraud_reviews.map((r) => (
                      <p key={r.id} className="text-xs"><span className="font-medium">{titleCase(r.action)}</span> by {r.decided_by_name} · {formatDateTime(r.created_at)}{r.note ? ` — ${r.note}` : ''}</p>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </Can>
        </div>
      </div>

      {dialog === 'payment' && <RecordPaymentDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'refund' && <RefundDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'retain' && <RetainAdvanceDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'courier' && <AssignCourierDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'shipment' && <ShipmentStatusDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'edit' && <EditOrderDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'items' && <EditItemsDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'return' && <ReturnDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'partial' && <PartialDeliveryDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'exchange' && <ExchangeDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh} />}
      {canChange && change && <ChangeDeliveryDialog orderId={o.id} orderNumber={o.order_number} mode={change} open={changing} onOpenChange={setChanging} onDone={refresh} />}
      {ownCancellable && <CancelOwnDeliveryDialog orderId={o.id} orderNumber={o.order_number} open={dropOwn} onOpenChange={setDropOwn} onDone={refresh} />}
      {dialog === 'exchange_return' && pendingExchange && (
        <ReturnDialog order={o} open onOpenChange={() => setDialog(null)} onDone={refresh}
          exchange={{ number: pendingExchange.exchange_number, items: pendingExchange.items_back }} />
      )}
      {fraudAction && (
        <FraudDecisionDialog order={o} open action={fraudAction} onOpenChange={() => setFraudAction(null)}
          onConfirm={async (input) => {
            await fraudReviewDecide(o.id, fraudAction, input)
            toast.success('Decision recorded')
            refresh()
          }} />
      )}
      <ConfirmDialog
        open={transitionTo !== null}
        onOpenChange={(open) => !open && setTransitionTo(null)}
        title={transitionCopy(transitionTo, o.order_number, status).title}
        description={transitionCopy(transitionTo, o.order_number, status).description}
        destructive={transitionTo === 'CANCELLED' || transitionTo === 'LOST'}
        reason
        reasonRequired={transitionTo !== null && NEEDS_REASON.includes(transitionTo)}
        reasonLabel={transitionCopy(transitionTo, o.order_number, status).reason}
        confirmLabel={transitionCopy(transitionTo, o.order_number, status).confirm}
        onConfirm={(note) => transition.mutateAsync({ to: transitionTo!, note })}
      />
    </div>
  )
}

function transitionCopy(to: OrderStatus | null, number: string, from: OrderStatus) {
  switch (to) {
    case 'CANCELLED':
      return from === 'PENDING_CANCEL'
        ? { title: 'Did the courier cancel the parcel?', description: 'Reserved stock is released and the order is closed.', reason: 'Note', confirm: 'Close as cancelled' }
        : { title: `Cancel ${number}?`, description: 'Reserved stock is released and the customer is notified.', reason: 'Cancellation reason', confirm: 'Cancel order' }
    case 'PENDING_CANCEL':
      return { title: 'Ask the courier to cancel?', description: 'The order waits in Pending cancel until the courier confirms. Contact the courier now.', reason: 'Why is it being cancelled?', confirm: 'Mark pending cancel' }
    case 'LOST':
      return { title: 'Mark the parcel as lost?', description: 'The cost of the goods is booked as a loss. If it turns up, receive it or mark it delivered.', reason: 'What did the courier say?', confirm: 'Mark lost' }
    case 'FAILED_DELIVERY':
      return { title: 'Delivery failed?', description: 'The order moves to Return pending.', reason: 'What happened?', confirm: 'Mark failed' }
    default:
      return { title: `Mark ${number} as ${to ? ORDER_STATUS[to].label : ''}?`, description: undefined, reason: 'Note', confirm: 'Confirm' }
  }
}

function localInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Web orders: what happened on the call, and approval. */
const CANCEL_REASONS = ['Customer request', 'Out of stock', 'Duplicate order', 'Wrong number', 'Phone off', 'No answer', 'Fraudulent order', 'Price issue', 'Advance payment issue', 'Other']

function CallOutcomeCard({ order, onChanged, onApprove, approving, onSaved }: {
  order: OrderDetail; onChanged: () => void; onApprove: () => void; approving: boolean
  /** Called once the status is saved (the Auto Order Dashboard then opens the next customer). */
  onSaved?: () => void
}) {
  const { can } = useAuth()
  const statuses = useQuery({ queryKey: ['review-statuses'], queryFn: () => listReviewStatuses(), staleTime: 60_000 })
  const [code, setCode] = useState(order.review_status)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [followUp, setFollowUp] = useState(() => localInput(new Date(Date.now() + 2 * 3600_000)))
  useEffect(() => setCode(order.review_status), [order.review_status])
  const current = statuses.data?.find((s) => s.code === order.review_status)
  const chosen = statuses.data?.find((s) => s.code === code)
  const save = useMutation({
    mutationFn: () => {
      const text = chosen?.closes_order && reason ? [reason, note.trim()].filter(Boolean).join(' — ') : note
      return setWebOrderStatus([order.id], code, text, chosen?.needs_follow_up ? new Date(followUp).toISOString() : null)
    },
    onSuccess: (r) => {
      if (r.updated) toast.success(chosen?.closes_order ? `Order ${chosen.label.toLowerCase()}` : 'Status updated')
      else toast.error(r.failed[0]?.error.replace(/^[A-Z_]+: /, '') ?? 'Could not save')
      setNote('')
      setReason('')
      onChanged()
      if (r.updated) onSaved?.()
    },
  })
  const dirty = code !== order.review_status || note.trim() !== '' || (chosen?.needs_follow_up ?? false)
  // Closing an order (cancelled, invalid, duplicate) needs a reason.
  const needsReason = !!chosen?.closes_order && !reason
  const blocked = ['ADVANCE_REQUIRED', 'FRAUD_REVIEW'].includes(order.status) && !can('fraud.review')
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3 text-sm">
            <PhoneCall className="mt-0.5 size-5 text-muted-foreground" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">Call the customer, then approve</p>
                <Badge variant={(current?.color ?? 'neutral') as BadgeVariant}>{current?.label ?? titleCase(order.review_status)}</Badge>
              </div>
              {/* Whether and how often the customer was called is for the Owner and Admins only. */}
              {can('calls.view') ? (
                <p className="text-muted-foreground">
                  {order.contact_attempts > 0 ? `${order.contact_attempts} call attempt${order.contact_attempts === 1 ? '' : 's'}` : 'Not called yet'}
                  {order.last_contact_at && ` · last ${formatDateTime(order.last_contact_at)}`}
                  {order.follow_up_at && ` · call back ${formatDateTime(order.follow_up_at)}`}
                </p>
              ) : order.follow_up_at && <p className="text-muted-foreground">Call back {formatDateTime(order.follow_up_at)}</p>}
              {order.review_note && <p className="text-muted-foreground">“{order.review_note}”</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <CallButton size="sm" variant="outline" phone={order.customer_phone} orderId={order.id}><Phone /> Call</CallButton>
            <SendOnWhatsapp orderId={order.id} phone={order.customer_phone} />
            {can('orders.status') && (
              <Button size="sm" onClick={onApprove} disabled={approving || blocked} title={blocked ? 'Needs a fraud reviewer' : undefined}>
                {approving ? <Spinner /> : <Check />} Approve
              </Button>
            )}
          </div>
        </div>
        {can('orders.update') && (
          <form className="grid gap-2 border-t pt-3 sm:grid-cols-[180px_1fr_auto] sm:items-start" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
            <div className="grid gap-2">
              <Select value={code} onValueChange={setCode}>
                <SelectTrigger size="sm" aria-label="Call status"><SelectValue /></SelectTrigger>
                <SelectContent>{(statuses.data ?? []).map((st) => <SelectItem key={st.code} value={st.code}>{st.label}</SelectItem>)}</SelectContent>
              </Select>
              {chosen?.needs_follow_up && (
                <Input type="datetime-local" className="h-8" value={followUp} onChange={(e) => setFollowUp(e.target.value)} aria-label="Call back at" />
              )}
              {chosen?.closes_order && (
                <Select value={reason} onValueChange={setReason}>
                  <SelectTrigger size="sm" aria-label="Reason"><SelectValue placeholder="Select a reason" /></SelectTrigger>
                  <SelectContent>{CANCEL_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </div>
            <Textarea rows={1} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did the customer say?" aria-label="Call note" className="min-h-8" />
            <Button size="sm" type="submit" variant={chosen?.closes_order ? 'destructive' : onSaved ? 'default' : 'outline'} disabled={!dirty || needsReason || save.isPending || approving}>
              {save.isPending && <Spinner />} {chosen?.closes_order ? `Close as ${chosen.label}` : onSaved ? 'Update & next' : 'Save'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

function NotesCard({ orderId, notes, onAdded, canAdd, phone }: {
  orderId: string
  notes: OrderDetail['order_notes']
  onAdded: () => void
  canAdd: boolean
  phone: string
}) {
  const [body, setBody] = useState('')
  const [kind, setKind] = useState<'INTERNAL' | 'CUSTOMER' | 'CONTACT'>('INTERNAL')
  const add = useMutation({
    mutationFn: () => addOrderNote(orderId, body, kind === 'CUSTOMER' ? 'CUSTOMER' : 'INTERNAL', kind === 'CONTACT' ? 'CONTACT' : 'NOTE'),
    onSuccess: () => { setBody(''); onAdded() },
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Notes</CardTitle>
        <CardAction><CallButton size="sm" variant="ghost" phone={phone} orderId={orderId} source="order notes"><Phone /> Call customer</CallButton></CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {canAdd && (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate() }}>
            <Textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder={kind === 'CONTACT' ? 'What did the customer say?' : 'Add a note…'} aria-label="Note" />
            <div className="flex items-center justify-between gap-2">
              <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
                <SelectTrigger size="sm" className="w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="INTERNAL">Internal note</SelectItem>
                  <SelectItem value="CUSTOMER">Customer-facing note</SelectItem>
                  <SelectItem value="CONTACT">Log customer contact</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" type="submit" disabled={!body.trim() || add.isPending}>{add.isPending && <Spinner />} Add</Button>
            </div>
          </form>
        )}
        {notes.length === 0 ? <p className="text-sm text-muted-foreground">No notes yet.</p> : (
          <ul className="space-y-2">
            {notes.map((n) => (
              <li key={n.id} className={cn('rounded-md p-2.5 text-sm', n.visibility === 'CUSTOMER' ? 'bg-sky-50' : 'bg-muted/60')}>
                <p className="whitespace-pre-line">{n.body}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {n.kind === 'CONTACT' ? 'Contact log' : n.visibility === 'CUSTOMER' ? 'Customer note' : 'Internal'} · {n.created_by_name ?? 'Staff'} · {formatDateTime(n.created_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

/** What the courier charged for this parcel: latest figure per fee, and where it came from. */
function CourierCharges({ charges }: { charges: OrderDetail['shipments'][number]['shipment_charges'] }) {
  const [open, setOpen] = useState(false)
  if (!charges.length) return null
  const sorted = [...charges].sort((a, b) => a.created_at.localeCompare(b.created_at))
  const latest = new Map<string, (typeof sorted)[number]>()
  for (const c of sorted) latest.set(c.kind, c)
  const total = [...latest.values()].reduce((s, c) => s + toNumber(c.total_after), 0)
  return (
    <div className="rounded-lg bg-muted/40 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">Courier charges</p>
        <button type="button" className="text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide history' : `History (${charges.length})`}
        </button>
      </div>
      <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
        {[...latest.values()].map((c) => (
          <div key={c.kind}>
            <dt className="text-xs text-muted-foreground">{CHARGE_KIND[c.kind]}</dt>
            <dd><Money value={c.total_after} /> <span className="text-xs text-muted-foreground">· {CHARGE_SOURCE[c.source]}</span></dd>
          </div>
        ))}
        <div><dt className="text-xs text-muted-foreground">Total</dt><dd className="font-medium"><Money value={total} /></dd></div>
      </dl>
      <Expand open={open}>
        <ul className="mt-2 space-y-0.5 border-t pt-2 text-xs">
          {sorted.map((c) => (
            <li key={c.id} className="flex justify-between gap-3">
              <span>{c.note ?? CHARGE_KIND[c.kind]} <span className="text-muted-foreground">· {formatDateTime(c.created_at)}</span></span>
              <Money value={c.amount} className={cn(toNumber(c.amount) < 0 && 'text-emerald-700')} />
            </li>
          ))}
        </ul>
      </Expand>
    </div>
  )
}

/** What the customer was sent about this order (SMS, WhatsApp, email). */
function CustomerMessages({ orderId }: { orderId: string }) {
  const { can } = useAuth()
  const messages = useQuery({ queryKey: ['order-messages', orderId], queryFn: () => listOrderMessages(orderId), enabled: can('sms.view') || can('settings.view') })
  if (!messages.data?.length) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Messages to the customer</CardTitle>
        {can('sms.view') && <CardAction><Button size="sm" variant="ghost" asChild><Link to="/admin/sms?tab=messages">All SMS</Link></Button></CardAction>}
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {messages.data.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{eventLabel(m.event)} <span className="text-xs font-normal text-muted-foreground">· {m.channel === 'SMS' ? 'SMS' : titleCase(m.channel)} · {formatDateTime(m.sent_at ?? m.created_at)}</span></p>
                <p className="line-clamp-2 text-xs text-muted-foreground" title={m.body}>{m.body}</p>
                {m.error && <p className="text-xs text-red-600">{m.error}</p>}
              </div>
              <StatusBadge value={m.status} map={MESSAGE_STATUS} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** Shown on an order that was merged (either side): the whole group, quietly. */
function MergeInfoCard({ orderId }: { orderId: string }) {
  const info = useQuery({ queryKey: ['order-merge-info', orderId], queryFn: () => orderMergeInfo(orderId) })
  const m = info.data
  if (!m) return null
  const ids = [m.primary.order_number, ...m.merges.map((x) => x.source?.order_number).filter(Boolean)] as string[]
  const qty = m.items.reduce((s, i) => s + i.quantity, 0)
  return (
    <Card className="animate-in fade-in-0 slide-in-from-top-1 duration-300">
      <CardContent className="space-y-3 text-sm">
        <div className="flex items-start gap-3">
          <span className="flex shrink-0 items-center text-muted-foreground"><Layers className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="font-medium">Yes, this order has been merged.</p>
            <p className="text-muted-foreground">
              Primary order <Link to={`/admin/orders/${m.primary.id}`} className="font-mono font-medium text-foreground underline">{m.primary.order_number}</Link>
              {' · '}{ids.length} orders merged · {qty} item{qty === 1 ? '' : 's'} · <Money value={m.primary.total} /> · status {titleCase(m.primary.review_status.replace(/_/g, ' '))}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ids.map((n, i) => <Badge key={n} variant={i === 0 ? 'default' : 'outline'} className="font-mono">{n}{i === 0 ? ' · primary' : ''}</Badge>)}
        </div>
        <ul className="divide-y rounded-lg border">
          {m.merges.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span>
                {x.source ? <Link to={`/admin/orders/${x.source.id}`} className="font-mono underline">{x.source.order_number}</Link> : 'Repeat checkout'}
                <span className="text-muted-foreground"> · {x.kind === 'AUTO' ? 'Automatically merged' : 'Merged by staff'}{x.reason ? ` (${x.reason})` : ''}</span>
                {x.source_review_status && x.review_after && x.source_review_status !== x.review_after && (
                  <span className="block text-xs text-muted-foreground">Was {titleCase(x.source_review_status.replace(/_/g, ' '))} → now {titleCase(x.review_after.replace(/_/g, ' '))}</span>
                )}
              </span>
              <span className="text-xs text-muted-foreground">{formatDateTime(x.at)} · +<Money value={x.amount} /></span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

const FULFIL_TONE: Record<string, BadgeVariant> = {
  FULFILLED: 'success', PENDING: 'secondary', PROCESSING: 'secondary', NEEDS_TRACKING: 'warning', FAILED: 'destructive', SKIPPED: 'outline',
}
const FULFIL_LABEL: Record<string, string> = {
  PENDING: 'Waiting to send', PROCESSING: 'Sending', NEEDS_TRACKING: 'Needs tracking number', FULFILLED: 'Fulfilled on Shopify', FAILED: 'Failed', SKIPPED: 'Not sent',
}
const DELIVERED_LABEL: Record<string, string> = { PENDING: 'Sending…', MARKED: 'Delivered', FAILED: 'Failed', SKIPPED: 'Not sent' }
const NOTIFY_LABEL: Record<string, string> = { REQUESTED: 'Shopify asked to e-mail the customer', NO_EMAIL: 'No customer e-mail on the order', DISABLED: 'Customer e-mails turned off' }

const CANCEL_LABEL: Record<string, string> = { PENDING: 'Sending…', REQUESTED: 'Sent — waiting for Shopify', CONFIRMED: 'Cancelled on Shopify', FAILED: 'Failed', SKIPPED: 'Not sent' }
const SHOPIFY_EVENT_LABEL: Record<string, string> = { ATTEMPTED_DELIVERY: 'Delivery attempted', FAILURE: 'Returned / failed', DELIVERED: 'Delivered' }

/** An earlier order that already reached the customer (or came back) is a repeat order, not a duplicate. */
const DUPLICATE_DONE = ['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNING', 'RETURNED', 'FAILED_DELIVERY', 'LOST', 'CANCELLED', 'REJECTED_FRAUD']

const STORE_STATUS_LABEL: Record<string, string> = {
  confirmed: 'Confirmed', shipped: 'Shipped', delivered: 'Delivered', 'partial-delivered': 'Partially delivered', returning: 'Return in transit',
  returned: 'Returned', cancelled: 'Cancelled', processing: 'Processing', completed: 'Completed', 'on-hold': 'On hold',
}

/** What this app has told the store about the order (besides the fulfilment). */
function ShopifySyncRows({ s, store, canRetry, onRetry, busy }: { s: NonNullable<OrderChannelInfo['sync']>; store: string; canRetry: boolean; onRetry: () => void; busy: boolean }) {
  const failed = s.cancel_status === 'FAILED' || s.paid_status === 'FAILED' || !!s.tag_error || !!s.event_error || !!s.store_status_error || !!s.return_error
  const errors = [s.cancel_status === 'FAILED' && s.cancel_error, s.paid_status === 'FAILED' && s.paid_error, s.tag_error, s.event_error, s.store_status_error,
    s.return_error && `Returned items: ${s.return_error}`].filter(Boolean) as string[]
  const returnedOnStore = Object.values(s.store_returned ?? {}).reduce((n, [good, damaged]) => n + good + damaged, 0)
  const restocked = (s.store_restock ?? []).filter((l) => l.quantity > 0)
  if (!s.cancel_status && !s.paid_status && !s.status_tag && !Object.keys(s.events ?? {}).length && !s.store_status && !s.store_status_error && !returnedOnStore && !s.return_error) return null
  return (
    <div className="space-y-1.5 border-t pt-2">
      {s.store_status && <Row label={`${store} status`} value={<span title={s.store_status_at ? formatDateTime(s.store_status_at) : undefined}>{STORE_STATUS_LABEL[s.store_status] ?? titleCase(s.store_status)}</span>} />}
      {restocked.length > 0 && <Row label={`Back in ${store} stock`} value={<span className="text-xs">{restocked.map((l) => `${l.quantity} × ${l.name ?? l.sku ?? 'item'}`).join(', ')}</span>} />}
      {s.status_tag && <Row label="Shopify tags" value={<span className="text-xs">{s.status_tag.split(' | ').join(', ')}</span>} />}
      {s.cancel_status && <Row label="Cancel" value={<span title={s.cancel_error ?? undefined}>{CANCEL_LABEL[s.cancel_status] ?? s.cancel_status}{s.cancel_status !== 'FAILED' && s.restocked_in_store === false ? ' · stock handled here' : ''}</span>} />}
      {s.paid_status && <Row label="Paid on Shopify" value={s.paid_status === 'MARKED' ? <span className="inline-flex items-center gap-1"><Check className="size-3.5" /> {s.paid_at ? formatDateTime(s.paid_at) : 'Yes'}</span> : DELIVERED_LABEL[s.paid_status] ?? s.paid_status} />}
      {Object.keys(s.events ?? {}).length > 0 && <Row label="Courier updates" value={Object.keys(s.events).map((k) => SHOPIFY_EVENT_LABEL[k] ?? k).join(', ')} />}
      {returnedOnStore > 0 && <Row label="Sent back, on Shopify" value={<span title={s.returned_at ? formatDateTime(s.returned_at) : undefined}>{returnedOnStore} item{returnedOnStore === 1 ? '' : 's'}</span>} />}
      {errors.map((e) => <p key={e} className="rounded-md bg-muted/60 p-2 text-xs">{e}</p>)}
      {failed && canRetry && <Button size="sm" variant="outline" onClick={onRetry} disabled={busy}>{busy ? <Spinner /> : <RefreshCw />} Send to {store} again</Button>}
    </div>
  )
}

/** Orders imported from Shopify: the Shopify order, its fulfilment and tracking as Shopify has them. */
function ChannelOrderCard({ orderId, status }: { orderId: string; status?: string }) {
  const qc = useQueryClient()
  const { can } = useAuth()
  const [confirm, setConfirm] = useState<'mark_paid' | 'cancel' | null>(null)
  const action = useMutation({
    mutationFn: ({ op, note }: { op: 'mark_paid' | 'cancel'; note?: string }) => shopifyOrderAction(orderId, op, note),
    onSuccess: (r, v) => {
      toast.success(v.op === 'mark_paid' ? `Marked paid on Shopify (${titleCase((r.financial_status ?? 'paid').replace(/_/g, ' '))})` : 'Cancel sent to Shopify — it finishes in a few seconds')
      qc.invalidateQueries({ queryKey: ['order-channel-info', orderId] })
      qc.invalidateQueries({ queryKey: ['order', orderId] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const info = useQuery({ queryKey: ['order-channel-info', orderId], queryFn: () => orderChannelInfo(orderId), refetchInterval: (q) => (q.state.data?.job ? 10_000 : false) })
  const retry = useMutation({
    mutationFn: () => retryChannelFulfillment(orderId),
    onSuccess: () => { toast.success('Sending to Shopify again'); qc.invalidateQueries({ queryKey: ['order-channel-info', orderId] }) },
    onError: (e: Error) => toast.error(e.message),
  })
  const syncRetry = useMutation({
    mutationFn: () => retryOrderSync(orderId),
    onSuccess: () => { toast.success('Sending again'); qc.invalidateQueries({ queryKey: ['order-channel-info', orderId] }) },
    onError: (e: Error) => toast.error(e.message),
  })
  const c = info.data
  if (!c) return null
  const mine = c.fulfillments.find((f) => f.source === 'APP')
  const others = c.fulfillments.filter((f) => f.source === 'SHOPIFY')
  const adminUrl = c.channel.platform === 'SHOPIFY' ? `https://${c.channel.shop_domain}/admin/orders/${c.external_order_id.replace(/\D/g, '')}` : null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm"><BrandLogoFor value={c.channel.platform} size={20} />{c.channel.platform === 'SHOPIFY' ? 'Shopify' : c.channel.name}</CardTitle>
        <CardAction>
          {adminUrl && <a href={adminUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs underline">Order {c.external_order_number ?? c.external_order_id} <ExternalLink className="size-3" /></a>}
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!mine && !others.length && c.channel.platform === 'SHOPIFY' && (
          <p className="text-muted-foreground">
            {c.channel.fulfill_on_ship ? 'Fulfilled on Shopify automatically when this order is marked Shipped.' : 'Automatic fulfilment is turned off for this store.'}
          </p>
        )}
        {!mine && !others.length && c.channel.platform !== 'SHOPIFY' && !c.sync?.store_status && !c.sync?.store_status_error && (
          <p className="text-muted-foreground">The WooCommerce order follows this order from Confirmed on (Shipped, Delivered, Returned, Cancelled…).</p>
        )}
        {mine && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={FULFIL_TONE[mine.status] ?? 'outline'}>{FULFIL_LABEL[mine.status] ?? titleCase(mine.status)}</Badge>
              {mine.shopify_status && <span className="text-xs text-muted-foreground">Shopify: {titleCase(mine.shopify_status.replace(/_/g, ' '))}</span>}
            </div>
            {mine.courier && <Row label="Courier" value={mine.courier} />}
            {mine.tracking_number && (
              <Row label="Tracking" value={mine.tracking_url
                ? <a href={mine.tracking_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono underline">{mine.tracking_number} <ExternalLink className="size-3" /></a>
                : <span className="font-mono">{mine.tracking_number}</span>} />
            )}
            {mine.fulfilled_at && <Row label="Fulfilled" value={formatDateTime(mine.fulfilled_at)} />}
            {mine.notification_status && <Row label="Customer e-mail" value={<span title={mine.notification_note ?? undefined}>{NOTIFY_LABEL[mine.notification_status]}</span>} />}
            {mine.delivered_status && (
              <Row label="Delivered on Shopify" value={mine.delivered_status === 'MARKED'
                ? <span className="inline-flex items-center gap-1"><Check className="size-3.5" /> {mine.delivered_at ? formatDateTime(mine.delivered_at) : 'Yes'}</span>
                : <span title={mine.delivered_error ?? undefined}>{DELIVERED_LABEL[mine.delivered_status]}</span>} />
            )}
            {mine.delivered_error && mine.delivered_status !== 'MARKED' && <p className="rounded-md bg-muted/60 p-2 text-xs">{mine.delivered_error}</p>}
            {mine.last_error && mine.status !== 'FULFILLED' && <p className="rounded-md bg-muted/60 p-2 text-xs">{mine.last_error}</p>}
            {c.job && c.job.status !== 'DONE' && (
              <p className="text-xs text-muted-foreground">Attempt {c.job.attempts} · next try {formatDateTime(c.job.next_attempt_at)}</p>
            )}
            {can('orders.update') && (['FAILED', 'NEEDS_TRACKING', 'PENDING'].includes(mine.status) || mine.delivered_status === 'FAILED') && (
              <Button size="sm" variant="outline" onClick={() => retry.mutate()} disabled={retry.isPending}>
                {retry.isPending ? <Spinner /> : <RefreshCw />} Send to Shopify now
              </Button>
            )}
          </div>
        )}
        {c.merged_into && <p className="text-xs text-muted-foreground">Merged into {c.merged_into}: this Shopify order is updated together with it (shipped, delivered, cancelled).</p>}
        {c.sync && <ShopifySyncRows s={c.sync} store={c.channel.platform === 'SHOPIFY' ? 'Shopify' : 'WooCommerce'} canRetry={can('orders.update')} onRetry={() => syncRetry.mutate()} busy={syncRetry.isPending} />}
        {others.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Fulfilled in Shopify directly</p>
            {others.map((f) => (
              <p key={f.id} className="text-xs">
                {f.courier ?? 'Carrier not given'} · {f.tracking_url
                  ? <a href={f.tracking_url} target="_blank" rel="noreferrer" className="font-mono underline">{f.tracking_number}</a>
                  : <span className="font-mono">{f.tracking_number ?? 'no tracking'}</span>}
                {f.fulfilled_at && <span className="text-muted-foreground"> · {formatDateTime(f.fulfilled_at)}</span>}
              </p>
            ))}
          </div>
        )}
        {c.channel.platform === 'SHOPIFY' && can('orders.update') && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {['DELIVERED', 'PARTIALLY_DELIVERED'].includes(status ?? '') && (
              <Button size="sm" variant="outline" onClick={() => setConfirm('mark_paid')} disabled={action.isPending}>Mark paid on Shopify</Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setConfirm('cancel')} disabled={action.isPending}>Cancel on Shopify</Button>
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(v) => !v && setConfirm(null)}
        title={confirm === 'mark_paid' ? 'Mark this order paid on Shopify?' : 'Cancel this order on Shopify?'}
        description={confirm === 'mark_paid'
          ? 'Use this once the cash has been collected. Only Shopify changes; payments here are recorded as usual.'
          : 'Shopify cancels the order without a refund and without restocking there — your stock here comes back through the cancel in this app and the stock sync, so nothing is counted twice. Shopify then tells this app, and this order is cancelled here too if it has not shipped. This cannot be undone.'}
        confirmLabel={confirm === 'mark_paid' ? 'Mark paid' : 'Cancel on Shopify'}
        destructive={confirm === 'cancel'}
        reason={confirm === 'cancel'}
        reasonLabel="Note for Shopify staff (optional)"
        onConfirm={(note) => action.mutateAsync({ op: confirm!, note: note || undefined })}
      />
    </Card>
  )
}

/** Exchanges made from this order (what comes back, receiving it), or the order this exchange replaces. */
function ExchangeCard({ info, canReceive, onReceive }: {
  info: Awaited<ReturnType<typeof orderExchangeInfo>>
  canReceive: boolean
  onReceive: () => void
}) {
  const f = info.exchange_for
  return (
    <Card className="border-violet-300 bg-violet-50/50">
      <CardContent className="space-y-3 text-sm">
        {f && (
          <div className="flex items-start gap-3">
            <ArrowLeftRight className="mt-0.5 size-5 shrink-0 text-violet-600" />
            <div className="min-w-0 space-y-1">
              <p>Exchange for order <Link to={`/admin/orders/${f.order_id}`} className="font-mono font-medium underline">{f.order_number}</Link>:
                the customer gives back {f.items_back.map((b) => `${b.quantity} × ${b.name}`).join(', ')}.
                {f.received_at ? ' Received.' : f.coming_back ? ' Not received yet.' : ''}</p>
              {f.courier_note && <p className="text-xs text-muted-foreground">Parcel note: {f.courier_note}</p>}
              {Number(f.refund_due) > 0 && <p className="text-xs text-amber-700">Pay {formatMoney(Number(f.refund_due))} back to the customer yourself: the new items cost less.</p>}
            </div>
          </div>
        )}
        {info.exchanges.map((x) => (
          <div key={x.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <ArrowLeftRight className="mt-0.5 size-5 shrink-0 text-violet-600" />
              <div className="min-w-0">
                <p>Exchange <Link to={`/admin/orders/${x.exchange_order_id}`} className="font-mono font-medium underline">{x.exchange_number}</Link>
                  {' '}<span className="text-muted-foreground">({ORDER_STATUS[x.exchange_status as OrderStatus]?.label ?? x.exchange_status}{x.booked ? '' : ', not booked yet'})</span></p>
                <p className="text-xs text-muted-foreground">
                  {x.received_at ? 'Received back: ' : x.coming_back ? 'Coming back: ' : 'Was to come back: '}
                  {x.items_back.map((b) => `${b.quantity} × ${b.name}`).join(', ')}
                </p>
              </div>
            </div>
            {x.coming_back && canReceive && <Button size="sm" variant="outline" onClick={onReceive}><Undo2 /> Receive what came back</Button>}
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
