import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlarmClock, ArrowLeftRight, Check, CheckCheck, ChevronDown, Copy, Download, ExternalLink, Eye, Layers, LoaderCircle, MessageCircle, PackageX, Phone, Plus, Printer, Repeat, ShieldCheck, ShoppingBag, Tag, Truck, Wallet } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from '@/lib/toast'
import { Can } from '@/components/common/permission-gate'
import { ConfirmDialog } from '@/components/common/confirm-dialog'
import { type Column, DataTable } from '@/components/common/data-table'
import { Field } from '@/components/common/field'
import { AddressDistrict } from '@/features/orders/address-district'
import { MoreItems } from '@/features/orders/more-items'
import { FormDialog } from '@/components/common/form-dialog'
import { Money } from '@/components/common/money'
import { BulkBar } from '@/components/common/bulk-bar'
import { PageHeader } from '@/components/common/page-header'
import { Pagination } from '@/components/common/pagination'
import { SearchInput } from '@/components/common/search-input'
import { EmptyState, Spinner } from '@/components/common/states'
import { StatusBadge } from '@/components/common/status-badge'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/features/auth/auth-context'
import { SuccessRateButton } from '@/features/orders/success-panel'
import { copyText, PhoneMenu } from '@/features/orders/phone-menu'
import { itemOutcome, OutcomeTags, partialRecorded } from '@/features/orders/item-outcome'
import { ApprovedActionsMenu, BulkTagDialog, DuplicateCheckDialog, DuplicatesPanel } from '@/features/orders/approved-actions'
import { BookCourierDialog } from '@/features/orders/book-courier-dialog'
import { OwnDeliveryBookableBanner } from '@/features/own-delivery/bookable-banner'
import { CourierJourneyButton, parcelShown } from '@/features/orders/courier-journey'
import { EMPTY_FILTERS, type FilterValues, filtersFromValues, OrderFilterButton } from '@/features/orders/order-filter-panel'
import { paidBadge } from '@/features/orders/order-source-card'
import { waNumber } from '@/features/storefront/whatsapp-confirm'
import { OrderCallBadge, OrderCallLink, OrderCallStatesProvider } from '@/features/voicedrive/order-call'
import { useRealtimeInvalidate } from '@/hooks/use-realtime'
import { useUrlState } from '@/hooks/use-url-state'
import { downloadCsv } from '@/lib/csv'
import { formatDateTime, timeAgo, titleCase } from '@/lib/format'
import {
  NEEDS_REASON, ORDER_STAGES, ORDER_STATUS, type OrderStage, PAYMENT_METHOD, PAYMENT_STATUS, RISK_LEVEL, STAGE, statusBeyondStage,
} from '@/lib/status'
import { cn } from '@/lib/utils'
import {
  approveOrders, bulkTransition, exportOrders, selectAllOrders, listCheckoutLeads, listReviewStatuses, type OrderFilters, orderFilterOptions,
  phoneCourierSummaries, phoneCustomerRecord, queueCounts, searchOrders, setOrderTags, setWebOrderStatus, updateCheckoutLead,
} from '@/services/orders'
import { normalizePhone } from '@/lib/phone'
import { listChannelImports } from '@/services/channels'
import { syncAllShipments } from '@/services/couriers'
import type { DuplicateGroup } from '@/services/orders'
import type { CheckoutLead, OrderListItem, OrderStatus, ReviewStatus } from '@/types/domain'
import { isoDate } from '@/lib/dates'
import { PRINT_SORTS, type PrintSort, rememberSort, storedSort } from '@/features/fulfillment/print-order'
import { useDirectPrint } from '@/features/fulfillment/direct-print'
import { ProductThumb } from '@/components/common/product-thumb'
import { OrderRowActions } from '@/features/orders/row-actions'
import { BulkCancelDeliveryDialog, deliveryChange, ownBookingCancellable } from '@/features/own-delivery/cancel-delivery'
import { useWebsiteMode } from '@/features/storefront/website-off'
import { abandonedCounts, bulkShopifyAbandoned, type ShopifyAbandoned, shopifyAbandoned } from '@/services/abandoned'
import { BrandLogo, BrandLogoFor, BrandName } from '@/components/brand/brand-logo'

type View = 'all' | 'web' | 'approved'
const PAGE_SIZE = 25
/** "Rows per page" on the order lists; 200 is the most one request returns. */
const ROW_CHOICES = [20, 50, 100, 200]
const rowsKey = (view: View) => `orders.rows.${view}`
/** The rows-per-page last picked on this list in this browser (20 when none, or storage is blocked). */
function savedRows(view: View): string {
  try {
    const v = Number(localStorage.getItem(rowsKey(view)))
    return ROW_CHOICES.includes(v) ? String(v) : '20'
  } catch {
    return '20'
  }
}
const CLOSED: OrderStatus[] = ['CANCELLED', 'REJECTED_FRAUD']
const ALL_MOVES: Array<{ to: OrderStatus; label: string }> = [
  { to: 'PACKING', label: 'Pending' }, { to: 'READY_TO_SHIP', label: 'RTS' }, { to: 'SHIPPED', label: 'Shipped' }, { to: 'DELIVERED', label: 'Delivered' },
  { to: 'RETURNING', label: 'Return pending' }, { to: 'RETURNED', label: 'Returned' }, { to: 'LOST', label: 'Lost' },
  { to: 'PENDING_CANCEL', label: 'Cancel (ask courier)' }, { to: 'CANCELLED', label: 'Cancelled' },
]

const VIEW_META: Record<View, { title: string; description: string }> = {
  web: { title: 'Web orders', description: 'Call the customer, record what happened, then approve.' },
  approved: { title: 'Approved orders', description: 'From packing to delivery or return.' },
  all: { title: 'All orders', description: 'Search every order, approved or not.' },
}

function reportBatch(done: number, failed: Array<{ order_number: string; error: string }>, verb: string) {
  if (done) toast.success(`${done} order${done === 1 ? '' : 's'} ${verb}`)
  for (const f of failed.slice(0, 3)) toast.error(`${f.order_number}: ${f.error.replace(/^[A-Z_]+: /, '')}`)
  if (failed.length > 3) toast.error(`${failed.length - 3} more could not be ${verb}`)
}

/** Store orders that could not come in (e.g. no usable phone number): shown where orders are worked. */
function StoreImportsBanner() {
  const failed = useQuery({ queryKey: ['channel-imports', 'FAILED', 'banner'], queryFn: () => listChannelImports({ status: 'FAILED', limit: 1 }), staleTime: 60_000, refetchInterval: 120_000 })
  const n = failed.data?.total ?? 0
  if (!n) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm" role="status">
      <span><span className="font-medium">{n} store order{n === 1 ? '' : 's'} could not be imported.</span> <span className="text-muted-foreground">Usually the phone number is missing or wrong. Fix it and import again.</span></span>
      <Button asChild size="sm" variant="outline"><Link to="/admin/channels?imports=FAILED">Fix {n === 1 ? 'it' : 'them'}</Link></Button>
    </div>
  )
}

export function OrdersPage({ view }: { view: View }) {
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // Labels and invoices go straight to the browser's print window.
  const directPrint = useDirectPrint()
  const [state, update] = useUrlState({
    ...EMPTY_FILTERS,
    tab: view === 'web' ? 'PROCESSING' : view === 'approved' ? 'PENDING' : 'all', q: '', sort: 'created_at', dir: 'desc', page: '1', print: '', due: '', dupes: '', advance: '',
    rows: savedRows(view),
  })
  const filterValues = useMemo(() => Object.fromEntries(Object.keys(EMPTY_FILTERS).map((k) => [k, state[k as keyof FilterValues]])) as FilterValues, [state])
  const page = Number(state.page) || 1
  const perPage = ROW_CHOICES.includes(Number(state.rows)) ? Number(state.rows) : 20
  const setPerPage = (n: number) => {
    try { localStorage.setItem(rowsKey(view), String(n)) } catch { /* the choice still applies to this visit */ }
    update({ rows: String(n) })
  }
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkTarget, setBulkTarget] = useState<OrderStatus | null>(null)
  const [approveIds, setApproveIds] = useState<string[] | null>(null)
  // Orders on Web Orders → All that were approved already: the call-status and approve actions skip them.
  const [approvedIds, setApprovedIds] = useState<ReadonlySet<string>>(new Set())
  const noteApproved = (rows: Array<Pick<OrderListItem, 'id' | 'stage'>>) => setApprovedIds((prev) => {
    const next = new Set(prev)
    for (const o of rows) { if (o.stage === 'WEB') next.delete(o.id); else next.add(o.id) }
    return next
  })
  const webOnly = (ids: string[]) => {
    const keep = ids.filter((id) => !approvedIds.has(id))
    const skipped = ids.length - keep.length
    if (skipped > 0) toast.info(`${skipped} order${skipped === 1 ? ' is' : 's are'} approved already and ${skipped === 1 ? 'was' : 'were'} left out`)
    return keep
  }
  const [callDialog, setCallDialog] = useState<{ ids: string[]; code: string } | null>(null)
  const [bookOpen, setBookOpen] = useState(false)
  const [cancelDeliveryOpen, setCancelDeliveryOpen] = useState(false)
  const [changeDeliveryOpen, setChangeDeliveryOpen] = useState(false)
  const [rebookIds, setRebookIds] = useState<string[] | null>(null)
  const [exporting, setExporting] = useState(false)
  const [tagOpen, setTagOpen] = useState(false)
  const [dupOpen, setDupOpen] = useState(false)
  const [dupResult, setDupResult] = useState<{ stages: string[]; groups: DuplicateGroup[]; orders: number } | null>(null)
  const [selectingAll, setSelectingAll] = useState(false)

  const reviewStatuses = useQuery({ queryKey: ['review-statuses'], queryFn: () => listReviewStatuses(), staleTime: 60_000, enabled: view !== 'approved' })
  const counts = useQuery({ queryKey: ['orders', 'queue-counts'], queryFn: queueCounts, staleTime: 15_000, enabled: view !== 'all' })
  // Selling on Shopify or WooCommerce: Incomplete lists that store's unfinished checkouts (this website is closed).
  const { mode: storeMode } = useWebsiteMode()
  const channelIncomplete = storeMode === 'SHOPIFY' || storeMode === 'WOOCOMMERCE'
  const channelCounts = useQuery({ queryKey: ['abandoned-counts'], queryFn: abandonedCounts, staleTime: 60_000, enabled: view === 'web' && channelIncomplete })
  const statusMeta = useMemo(() => new Map((reviewStatuses.data ?? []).map((s) => [s.code, s])), [reviewStatuses.data])
  // Approved Orders → Exchange: the exchange parcels (1046-E1) at every stage.
  const exchangeCount = useQuery({ queryKey: ['orders', 'exchange-count'], staleTime: 15_000, enabled: view === 'approved',
    queryFn: async () => (await searchOrders({ queue: 'approved', exchange: true }, 'created_at', 'desc', 1, 0)).total })

  const tabs = useMemo(() => {
    if (view === 'web') {
      const all = reviewStatuses.data ?? []
      const web = counts.data?.web ?? {}
      return [
        ...all.filter((s) => !s.closes_order).map((s) => ({ key: s.code, label: s.label, count: web[s.code] ?? 0, hint: s.description })),
        { key: 'incomplete', label: 'Incomplete', count: (channelIncomplete ? channelCounts.data?.shopify : counts.data?.incomplete) ?? 0,
          hint: channelIncomplete ? `Gave their phone at your ${storeMode === 'SHOPIFY' ? 'Shopify' : 'WooCommerce'} checkout but did not order; nobody has called yet` : 'Typed a phone at checkout but did not order' },
        ...(channelIncomplete ? [{ key: INCOMPLETE_NR_TAB, label: 'Incomplete no response', count: channelCounts.data?.shopify_no_response ?? 0,
          hint: 'Incomplete checkouts you called that did not answer: try again, approve or cancel' }] : []),
        { key: ADVANCE_TAB, label: 'Advance due', count: counts.data?.advance ?? 0, hint: 'The courier check asked for an advance; the order waits here until it is paid' },
        // No Duplicate tab (4 Dec 2026): orders closed as Duplicate are listed under All only.
        ...all.filter((s) => s.closes_order && s.code !== 'DUPLICATE').map((s) => ({ key: s.code, label: s.label, count: web[s.code] ?? 0, hint: s.description })),
        // Every order, approved ones too (marked Approved), so a web order can still be found once it moved on.
        { key: 'all', label: 'All', count: [...Object.values(web), ...Object.values(counts.data?.approved ?? {})].reduce((a, b) => a + (b ?? 0), counts.data?.advance ?? 0),
          hint: 'Every order, including the ones already approved' },
      ]
    }
    if (view === 'approved') {
      const approved = counts.data?.approved ?? {}
      return [
        ...ORDER_STAGES.filter((s) => s.key !== 'PRE_ORDER').map((s) => ({ key: s.key, label: s.label, count: approved[s.key] ?? 0, hint: s.hint })),
        { key: 'all', label: 'All', count: Object.values(approved).reduce((a, b) => a + (b ?? 0), 0), hint: null },
        ...ORDER_STAGES.filter((s) => s.key === 'PRE_ORDER').map((s) => ({ key: s.key, label: s.label, count: approved[s.key] ?? 0, hint: s.hint })),
        { key: EXCHANGE_TAB, label: 'Exchange', count: exchangeCount.data ?? 0, hint: 'Exchange parcels (1046-E1) at every stage. Make and receive exchanges under Approved Orders → Exchanges' },
      ]
    }
    return []
  }, [view, reviewStatuses.data, counts.data, exchangeCount.data, channelIncomplete, channelCounts.data, storeMode])

  const followUpTab = view === 'web' && statusMeta.get(state.tab)?.needs_follow_up
  const sort = followUpTab && state.sort === 'created_at' ? 'follow_up_at' : state.sort
  const dir = followUpTab && state.sort === 'created_at' ? 'asc' : state.dir
  const baseFilters = useMemo((): OrderFilters => ({
    q: state.q || undefined,
    // Web Orders → All lists approved orders too; its Duplicate shortcut stays on web orders.
    queue: view === 'all' || (view === 'web' && state.tab === 'all' && state.dupes !== '1') ? undefined : view,
    review_status: view === 'web' && !['all', 'incomplete', INCOMPLETE_NR_TAB, ADVANCE_TAB].includes(state.tab) ? state.tab : undefined,
    stage: view === 'approved' && state.tab !== 'all' && state.tab !== EXCHANGE_TAB ? state.tab : undefined,
    exchange: (view === 'approved' && state.tab === EXCHANGE_TAB) || undefined,
    follow_up_due: state.due === '1' || undefined,
    duplicates: state.dupes === '1' || undefined,
    statuses: state.print === '1' ? ['CONFIRMED', 'PROCESSING', 'PACKING', 'READY_TO_SHIP']
      : state.advance === '1' || (view === 'web' && state.tab === ADVANCE_TAB) ? ['ADVANCE_REQUIRED']
      // The call tabs leave out orders still waiting for their advance (they have their own tab).
      : view === 'web' && state.tab !== 'all' ? NOT_WAITING_FOR_ADVANCE : undefined,
  }), [state.q, state.tab, state.due, state.dupes, state.print, state.advance, view])
  const withValues = (values: FilterValues): OrderFilters => {
    const f = { ...baseFilters, ...filtersFromValues(values) }
    if (state.print === '1') f.label = 'not_printed'
    return f
  }
  const filters = useMemo(() => withValues(filterValues), [baseFilters, filterValues]) // eslint-disable-line react-hooks/exhaustive-deps

  const showLeads = view === 'web' && (state.tab === 'incomplete' || state.tab === INCOMPLETE_NR_TAB)
  const orders = useQuery({
    queryKey: ['orders', 'list', view, filters, sort, dir, page, perPage],
    placeholderData: keepPreviousData,
    enabled: !showLeads,
    queryFn: () => searchOrders(filters, sort, dir as 'asc' | 'desc', perPage, (page - 1) * perPage),
    // A new order's courier check lands a few seconds after the order: look again until it does.
    refetchInterval: (q) => (q.state.data?.items.some(awaitingCheck) ? 5_000 : false),
  })
  // A new order's own courier check takes a little while; when the number was checked before (a repeat or duplicate
  // order), that earlier result shows at once instead of "Checking…", and the order's own check replaces it when it lands.
  const unchecked = (orders.data?.items ?? []).filter((o) => !o.courier_history).map((o) => o.customer_phone)
  const knownRates = useQuery({
    queryKey: ['order-phone-rates', unchecked], enabled: unchecked.length > 0, placeholderData: keepPreviousData, staleTime: 15_000,
    queryFn: () => phoneCourierSummaries(unchecked),
  })
  const rows = useMemo(() => (orders.data?.items ?? []).map((o) => {
    const known = !o.courier_history ? knownRates.data?.[normalizePhone(o.customer_phone)] : null
    return known ? { ...o, courier_history: known } : o
  }), [orders.data, knownRates.data])
  // New orders, status changes and finished courier checks show up without a reload.
  useRealtimeInvalidate('orders', [['orders', 'list'], ['orders', 'queue-counts'], ['orders', 'exchange-count']], !showLeads)
  useEffect(() => { if (orders.data) noteApproved(orders.data.items) }, [orders.data]) // eslint-disable-line react-hooks/exhaustive-deps

  // Each selected order with its courier now, for Cancel delivery and Change delivery method.
  const deliveryRows = [...selected].map((id) => {
    const o = (orders.data?.items ?? []).find((x) => x.id === id)
    return { id, number: o?.order_number ?? id.slice(0, 8), courier: o?.shipment?.courier ?? null, provider: o?.shipment?.provider ?? null }
  })
  const refresh = () => {
    setSelected(new Set())
    void queryClient.invalidateQueries({ queryKey: ['orders'] })
    void queryClient.invalidateQueries({ queryKey: ['fulfillment-summary'] })
  }
  const tagOptions = useQuery({ queryKey: ['order-filter-options'], queryFn: orderFilterOptions, staleTime: 60_000, enabled: can('orders.update') })
  const tagOrders = useMutation({
    mutationFn: ({ ids, add, remove }: { ids: string[]; add: string[]; remove?: string[] }) => setOrderTags(ids, add, remove),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['order-filter-options'] })
    },
  })
  const tagCell = (o: OrderListItem) => (
    <TagsCell tags={o.tags ?? []} known={(tagOptions.data?.tags ?? []).map((t) => t.name)} canEdit={can('orders.update')}
      onChange={(add, remove) => tagOrders.mutate({ ids: [o.id], add, remove })} />
  )
  const bulk = useMutation({
    mutationFn: ({ to, note }: { to: OrderStatus; note: string }) => bulkTransition([...selected], to, note),
    onSuccess: (r) => { reportBatch(r.updated, r.failed, 'moved'); refresh() },
  })
  const approve = useMutation({
    mutationFn: ({ ids, note }: { ids: string[]; note?: string }) => approveOrders(ids, note),
    onSuccess: (r) => { reportBatch(r.approved, r.failed, 'approved'); refresh() },
  })
  const quickStatus = useMutation({
    mutationFn: ({ id, code }: { id: string; code: string }) => setWebOrderStatus([id], code),
    onSuccess: (r) => { reportBatch(r.updated, r.failed, 'updated'); refresh() },
  })

  const refreshCourier = useMutation({
    mutationFn: () => syncAllShipments(),
    onSuccess: (r) => { toast.success(`Courier status checked for ${r.synced} parcel${r.synced === 1 ? '' : 's'}`); refresh() },
    onError: (e) => toast.error((e as Error).message),
  })
  // Select all is instant (the owner, 23 Dec 2026: "I don't want that loading"): the orders on the screen are ticked at once,
  // and only when the filter has more than one page are the rest fetched, all pages side by side, without a spinner.
  const selectRun = useRef(0)
  const selectAll = async () => {
    const run = ++selectRun.current
    const shown = orders.data?.items ?? []
    const total = orders.data?.total ?? 0
    setSelected(new Set(shown.map((o) => o.id)))
    if (total <= shown.length) return
    setSelectingAll(true)
    try {
      const rows = await selectAllOrders(filters)
      if (run !== selectRun.current) return // cleared or started again meanwhile
      noteApproved(rows)
      setSelected(new Set(rows.map((o) => o.id)))
      if (rows.length < total) toast.info(`Selected the first ${rows.length} orders`)
    } catch (e) {
      if (run === selectRun.current) toast.error((e as Error).message)
    } finally {
      if (run === selectRun.current) setSelectingAll(false)
    }
  }
  const clearSelection = () => { selectRun.current++; setSelectingAll(false); setSelected(new Set()) }
  const printSelected = (kind: 'invoice' | 'label' | 'picking' | 'sheet', sort?: PrintSort) => {
    const ids = [...selected]
    if (sort) rememberSort(sort)
    if (kind === 'label' || kind === 'invoice') { void directPrint.print(ids, kind, sort); return }
    if (ids.length > 200) toast.info('Only the first 200 orders are printed at once')
    navigate(`/admin/orders/sheets?kind=${kind}&ids=${ids.slice(0, 200).join(',')}`)
  }

  const chooseStatus = (ids: string[], code: string) => {
    const meta = statusMeta.get(code)
    if (ids.length === 1 && meta && !meta.needs_follow_up && !meta.closes_order) quickStatus.mutate({ id: ids[0], code })
    else setCallDialog({ ids, code })
  }

  const exportCsv = async () => {
    setExporting(true)
    try {
      const rows = selected.size ? (orders.data?.items ?? []).filter((o) => selected.has(o.id)) : await exportOrders(filters)
      downloadCsv(`orders-${view}-${isoDate(new Date())}`, rows, [
        { header: 'Order', value: (o) => o.order_number },
        { header: 'Date', value: (o) => formatDateTime(o.created_at) },
        { header: 'Stage', value: (o) => STAGE[o.stage]?.label ?? o.stage },
        { header: 'Status', value: (o) => ORDER_STATUS[o.status].label },
        { header: 'Call status', value: (o) => (o.confirmed_at ? '' : statusMeta.get(o.review_status)?.label ?? o.review_status) },
        { header: 'Customer', value: (o) => o.customer_name },
        { header: 'Phone', value: (o) => o.customer_phone },
        { header: 'District', value: (o) => o.shipping_district },
        { header: 'Items', value: (o) => o.items_preview ?? o.item_count },
        { header: 'Total', value: (o) => o.total_amount },
        { header: 'Paid', value: (o) => o.amount_paid },
        { header: 'COD due', value: (o) => o.cod_amount },
        { header: 'Payment method', value: (o) => PAYMENT_METHOD[o.payment_method] },
        { header: 'Payment status', value: (o) => PAYMENT_STATUS[o.payment_status].label },
        { header: 'Courier', value: (o) => o.courier_name ?? '' },
        { header: 'Tracking', value: (o) => o.tracking_number ?? '' },
        { header: 'Source', value: (o) => o.attribution?.source ?? 'Unknown' },
        { header: 'Campaign', value: (o) => o.attribution?.campaign ?? '' },
      ])
    } finally {
      setExporting(false)
    }
  }

  const selectTab = (tab: string) => {
    setSelected(new Set())
    update({ tab, print: '', due: '', dupes: '', advance: '' })
  }
  const stageMoves = view === 'approved' && state.tab !== 'all' && state.tab !== EXCHANGE_TAB
    ? ORDER_STAGES.find((s) => s.key === state.tab)?.moves ?? []
    : ALL_MOVES

  const columns: Column<OrderListItem>[] = view === 'approved' ? [
    {
      key: 'date', header: 'Date',
      cell: (o) => (
        <div className="whitespace-nowrap text-xs leading-5">
          <p className="text-foreground" title={formatDateTime(o.created_at)}>{rowDate(o.created_at)}</p>
          {o.updated_at && <p className="text-muted-foreground" title={`Updated ${formatDateTime(o.updated_at)}`}>{timeAgo(o.updated_at)}</p>}
        </div>
      ),
    },
    { key: 'order', header: 'Invoice', primary: true, cell: (o) => <InvoiceCell o={o} /> },
    { key: 'customer', header: 'Customer', cell: (o) => <CustomerCell o={o} /> },
    { key: 'note', header: 'Note', hideOnMobile: true, cell: (o) => <NoteCell o={o} /> },
    { key: 'products', header: 'Products', cell: (o) => <ProductsCell o={o} showStage={state.tab === 'all' || state.tab === EXCHANGE_TAB} /> },
    // No Tags column (19 Dec 2026, the owner: "remove tags"); tags are added from Actions → Add tag and found with Filters → Order tags.
    {
      key: 'print', header: 'Print', align: 'center',
      cell: (o) => o.label_printed_at
        ? <span title={`Printed ${o.label_print_count}× · last ${formatDateTime(o.label_printed_at)}`} className="inline-flex text-emerald-600"><Check className="size-5" aria-label="Printed" /></span>
        : <span className="text-muted-foreground/40" aria-label="Not printed">—</span>,
    },
    {
      key: 'total', header: 'Total', align: 'right',
      cell: (o) => (
        <div>
          <Money value={o.total_amount} className="font-mono font-medium" />
          {Number(o.cod_amount) > 0 && Number(o.cod_amount) !== Number(o.total_amount) && <p className="mt-0.5 text-xs text-muted-foreground">COD <Money value={o.cod_amount} className="font-mono" /></p>}
          {o.payment_status === 'PAID' && <p className="mt-0.5 text-xs font-medium text-emerald-600">Paid</p>}
        </div>
      ),
    },
    { key: 'upload', header: 'Upload', cell: (o) => <UploadCell o={o} /> },
    { key: 'user', header: 'User', hideOnMobile: true, cell: (o) => o.handled_by ? <span className="text-xs">{o.handled_by}</span> : <span className="text-xs text-muted-foreground/40">—</span> },
    {
      key: 'actions', header: '', align: 'right',
      cell: (o) => (
        <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
          {/* One menu (19 Dec 2026, the owner): its first item opens the order; the row itself opens it too. */}
          <OrderRowActions orderId={o.id} orderNumber={o.order_number} status={o.status} web={false} message={trackingMessage(o)} ownBooking={ownBookingCancellable(o.shipment)} change={deliveryChange(o.status, o.shipment)} onChanged={refresh} />
        </div>
      ),
    },
  ] : [
    {
      key: 'order', header: 'Order', primary: true,
      cell: (o) => view === 'web' ? <WebOrderCell o={o} /> : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">{o.order_number}</span>
          <ExchangeBadge o={o} />
          {o.source === 'ADMIN' && !exchangeFor(o) && <Badge variant="outline" className="text-[10px]">Manual</Badge>}
          <StoreBadge o={o} />
          {o.label_printed_at && (
            <Badge variant="success" className="gap-0.5 text-[10px]" title={`Label printed ${formatDateTime(o.label_printed_at)}`}><Check className="size-3" /> Printed</Badge>
          )}
          <DuplicateBadge o={o} />
          {o.merged_count > 0 && <Badge variant="info" className="gap-0.5 text-[10px]" title={`${o.merged_count} order(s) merged into this one`}><Layers className="size-3" /> Merged +{o.merged_count}</Badge>}
          {o.status === 'ADVANCE_REQUIRED' && <Badge variant="warning" className="text-[10px]">Advance due</Badge>}
          {o.status === 'FRAUD_REVIEW' && <Badge variant="danger" className="text-[10px]">Fraud review</Badge>}
        </div>
      ),
    },
    ...(view === 'web' ? [] : [{ key: 'date', header: 'Date', cell: (o: OrderListItem) => <span title={formatDateTime(o.created_at)} className="text-muted-foreground">{timeAgo(o.created_at)}</span> }]),
    {
      key: 'customer', header: 'Customer',
      cell: (o) => view === 'web' ? <CustomerCell o={o} kind="WEB_ORDER" rate={false} /> : <div className="max-w-48"><p className="truncate">{o.customer_name}</p><p className="text-xs text-muted-foreground">{o.customer_phone}<AddressDistrict district={o.shipping_district} address={o.shipping_address} prefix=" · " /></p></div>,
    },
  ]
  if (view === 'web') {
    columns.push(
      { key: 'items', header: 'Items', hideOnMobile: true, cell: (o) => <WebItemsCell o={o} /> },
      { key: 'history', header: 'Success Rate', cell: (o) => <SuccessRateCell h={o.courier_history} orderId={o.id} phone={o.customer_phone} checking={awaitingCheck(o)} /> },
      { key: 'source', header: 'Source', hideOnMobile: true, cell: (o) => <SourceCell a={o.attribution} /> },
      { key: 'tags', header: 'Tags', hideOnMobile: true, cell: tagCell },
      { key: 'call', header: 'Call', cell: (o) => <CallCell o={o} meta={statusMeta.get(o.review_status)} /> },
      { key: 'total', header: 'Total', align: 'right', cell: (o) => <Money value={o.total_amount} className="font-medium" /> },
      {
        key: 'actions', header: '', align: 'right',
        cell: (o) => (
          <WebRowActions o={o} statuses={reviewStatuses.data ?? []} canSet={can('orders.update')} canApprove={can('orders.status')}
            busy={approve.isPending || quickStatus.isPending}
            onStatus={(code) => chooseStatus([o.id], code)} onApprove={() => approve.mutate({ ids: [o.id] })} />
        ),
      },
    )
  } else if (view === 'all') {
    columns.push(
      { key: 'stage', header: 'Stage', cell: (o) => <StageCell o={o} meta={statusMeta.get(o.review_status)} /> },
      { key: 'payment', header: 'Payment', cell: (o) => <StatusBadge value={o.payment_status} map={PAYMENT_STATUS} /> },
      { key: 'courier', header: 'Courier', hideOnMobile: true, cell: (o) => <UploadCell o={o} /> },
      { key: 'risk', header: 'Risk', cell: (o) => <StatusBadge value={o.risk_level} map={RISK_LEVEL} />, hideOnMobile: true },
      {
        key: 'total', header: 'Total', align: 'right',
        cell: (o) => (
          <div>
            <Money value={o.total_amount} className="font-medium" />
            {Number(o.cod_amount) > 0 && Number(o.cod_amount) !== Number(o.total_amount) && <p className="text-xs text-muted-foreground">COD <Money value={o.cod_amount} /></p>}
          </div>
        ),
      },
    )
  }

  const chips: Array<{ key: string; label: string; icon: typeof Truck; value: number | undefined; active: boolean; alert?: boolean; onClick: () => void }> =
    view === 'web' ? [
      { key: 'due', label: 'Call-backs due', icon: AlarmClock, value: counts.data?.follow_up_due, active: state.due === '1', alert: true,
        onClick: () => update({ tab: 'FOLLOW_UP', due: state.due === '1' ? '' : '1', print: '', dupes: '', advance: '' }) },
      { key: 'advance', label: 'Waiting for advance', icon: Wallet, value: counts.data?.advance, active: state.tab === ADVANCE_TAB,
        onClick: () => selectTab(state.tab === ADVANCE_TAB ? 'PROCESSING' : ADVANCE_TAB) },
      { key: 'dupes', label: 'Possible duplicates', icon: Copy, value: undefined, active: state.dupes === '1',
        onClick: () => update({ tab: 'all', dupes: state.dupes === '1' ? '' : '1', due: '', advance: '', print: '' }) },
    ] : [] // Approved Orders has no chips (the owner, 23 Dec 2026: only the download icon at the top).

  return (
    <div className="space-y-3 sm:space-y-4">
      {directPrint.dialog}
      {/* On a phone: the title and its two buttons on one line, without the description, so the orders start higher. */}
      <PageHeader
        className="mb-1 flex-row items-center justify-between gap-2 sm:mb-5 sm:items-end"
        title={VIEW_META[view].title}
        description={<span className="hidden sm:inline">{VIEW_META[view].description}</span>}
        actions={
          <>
            <Can permission="orders.export">
              <Button variant="outline" size={view === 'approved' ? 'icon-sm' : 'sm'} onClick={exportCsv} disabled={exporting || showLeads}
                aria-label={selected.size ? `Export ${selected.size}` : 'Export'} title={selected.size ? `Export ${selected.size}` : 'Export'}>
                <Download /> {view !== 'approved' && <span className="hidden sm:inline">{selected.size ? `Export ${selected.size}` : 'Export'}</span>}
              </Button>
            </Can>
            {/* Approved Orders: only the download icon (New order is in the top bar). */}
            {view !== 'approved' && <Can permission="orders.create">
              <Button size="sm" asChild><Link to="/admin/orders/new"><Plus /> <span className="sm:hidden">New</span><span className="hidden sm:inline">New order</span></Link></Button>
            </Can>}
          </>
        }
      />
      {view === 'web' && <StoreImportsBanner />}
      {view === 'approved' && <OwnDeliveryBookableBanner onBooked={refresh} />}

      {chips.length > 0 && (
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {chips.map((c) => {
            const highlight = c.alert && (c.value ?? 0) > 0
            return (
              <button key={c.key} type="button" onClick={c.onClick} aria-pressed={c.active}
                className={cn('press flex shrink-0 items-center gap-1.5 rounded-[10px] border bg-card px-2.5 py-1 text-[13px] transition-colors hover:border-foreground/25',
                  c.active && 'border-foreground/40', highlight && 'border-amber-300 text-amber-800')}>
                <c.icon className={cn('size-3.5 text-muted-foreground', highlight && 'text-amber-700')} />
                <span className="text-muted-foreground">{c.label}</span>
                {c.value !== undefined && <span className="font-medium tabular-nums">{c.value}</span>}
              </button>
            )
          })}
        </div>
      )}

      {/* One track for both lists: the open tab is a small raised step, not a black pill.
          On a computer the tabs wrap so every one shows (Cancelled and All used to sit out of sight past
          Advance due, with no scrollbar to tell); on a phone the row still swipes sideways. */}
      {tabs.length > 0 && (
        // Approved and Web Orders keep their tabs on one line on a computer too (the owner, 23 Dec 2026), a little tighter;
        // a narrow window swipes sideways instead of wrapping.
        <div className={cn('no-scrollbar flex gap-0.5 overflow-x-auto rounded-xl bg-muted p-1', view === 'all' && 'sm:flex-wrap sm:overflow-x-visible')} role="tablist">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={state.tab === t.key} onClick={() => selectTab(t.key)} title={t.hint ?? undefined}
              className={cn('flex shrink-0 items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[13px] transition-[color,background-color,box-shadow]',
                view !== 'all' && 'lg:gap-1 lg:px-2.5',
                state.tab === t.key ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border dark:bg-accent' : 'text-muted-foreground hover:text-foreground')}>
              {t.label}
              {counts.data && <span className={cn('font-mono text-[11px] tabular-nums', state.tab === t.key ? 'text-muted-foreground' : 'opacity-80')}>{t.count}</span>}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {/* The hint is small (the owner, 23 Dec 2026); what is typed keeps 16px on a phone so iPhone does not zoom. */}
        <SearchInput value={state.q} onChange={(q) => update({ q })} placeholder={showLeads ? 'Phone or name' : 'Order #, phone, name, tracking, SKU, address'} className="w-full sm:w-96"
          inputClassName={view !== 'all' ? 'placeholder:text-xs' : undefined} />
        {!showLeads && (
          // On a phone: Filters, sort and Actions share one row under the search.
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            {view !== 'all' && (
              // One tap selects every order the list shows (all pages); a second tap clears. No spinner: the screen's
              // orders are ticked at once and the rest join as they arrive.
              <Button variant="outline" size="icon-sm" className="relative shrink-0" disabled={!selected.size && !(orders.data?.total)}
                onClick={() => (selected.size ? clearSelection() : void selectAll())}
                aria-label={selected.size ? `Clear ${selected.size} selected` : 'Select all'} title={selected.size ? 'Clear selection' : 'Select all'}>
                <span className={cn('grid size-4 place-items-center rounded-[4px] border border-foreground/40', selected.size > 0 && 'border-brand bg-brand text-white')}>
                  {selected.size > 0 && <Check className="size-3" strokeWidth={3} />}
                </span>
              </Button>
            )}
            <OrderFilterButton view={view} values={filterValues}
              onApply={(v) => update(v)}
              incomplete={showLeads}
              onIncomplete={view === 'web' ? (on) => selectTab(on ? 'incomplete' : 'PROCESSING') : undefined}
              countFor={async (v) => {
                // The panel's count loads the first page the list will show, so Apply shows it at once (the owner,
                // 23 Dec 2026: "instantly I can get a result"); filters already loaded answer from memory.
                const f = withValues(v)
                const key = ['orders', 'list', view, f, sort, dir, 1, perPage]
                const known = queryClient.getQueryData<Awaited<ReturnType<typeof searchOrders>>>(key)
                if (known) return known.total
                const first = await searchOrders(f, sort, dir as 'asc' | 'desc', perPage, 0)
                queryClient.setQueryData(key, first)
                return first.total
              }} />
            <Select value={`${state.sort}:${state.dir}`} onValueChange={(v) => { const [s, d] = v.split(':'); update({ sort: s, dir: d }) }}>
              <SelectTrigger size="sm" className="min-w-0 flex-1 sm:w-44 sm:flex-none" aria-label="Sort"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="created_at:desc">Newest first</SelectItem>
                <SelectItem value="created_at:asc">Oldest first</SelectItem>
                <SelectItem value="total_amount:desc">Highest value</SelectItem>
                <SelectItem value="total_amount:asc">Lowest value</SelectItem>
                {view === 'web' && <SelectItem value="success_rate:desc">Best success rate</SelectItem>}
                {view === 'web' && <SelectItem value="success_rate:asc">Lowest success rate</SelectItem>}
              </SelectContent>
            </Select>
            {view === 'approved' && (
              <ApprovedActionsMenu
                selected={selected.size} total={orders.data?.total ?? 0} selectingAll={selectingAll} onSelectAll={() => void selectAll()}
                onClear={clearSelection} can={can} moves={stageMoves} onMove={setBulkTarget} onPrint={printSelected}
                onBook={() => setBookOpen(true)} onCancelDelivery={() => setCancelDeliveryOpen(true)} onChangeDelivery={() => setChangeDeliveryOpen(true)} onRefreshCourier={() => refreshCourier.mutate()} refreshing={refreshCourier.isPending}
                onTag={() => setTagOpen(true)} onExport={() => void exportCsv()} exporting={exporting} onDuplicates={() => setDupOpen(true)} />
            )}
          </div>
        )}
      </div>

      {view !== 'approved' && (
        <BulkBar count={selected.size} onClear={clearSelection}>
          {view === 'web' ? (
            <>
              {/* Approving in bulk only from Processing; the other call statuses are moved on one by one or to another status. */}
              {can('orders.status') && state.tab === 'PROCESSING' && <Button size="sm" onClick={() => { const ids = webOnly([...selected]); if (ids.length) setApproveIds(ids) }}><Check /> Approve</Button>}
              {can('orders.update') && (
                <Select value="" onValueChange={(code) => { const ids = webOnly([...selected]); if (ids.length) setCallDialog({ ids, code }) }}>
                  <SelectTrigger size="sm" className="w-40" aria-label="Set call status"><SelectValue placeholder="Call status…" /></SelectTrigger>
                  <SelectContent>{(reviewStatuses.data ?? []).map((s) => <SelectItem key={s.code} value={s.code}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </>
          ) : (
            <>
              {can('orders.fulfill') && (
                <>
                  {/* Labels come out by invoice number or grouped by SKU (remembered on this computer); packing follows that order. */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant="outline" disabled={directPrint.busy}><Printer /> Print labels <ChevronDown className="size-3.5 opacity-60" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-60">
                      {PRINT_SORTS.map((p) => (
                        <DropdownMenuItem key={p.id} onSelect={() => { rememberSort(p.id); void directPrint.print([...selected], 'label', p.id) }}
                          className="flex-col items-start gap-0">
                          <span className="flex w-full items-center justify-between font-medium">{p.label}{p.id === storedSort() && <Check className="size-3.5 text-brand" />}</span>
                          <span className="text-xs text-muted-foreground">{p.hint}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button size="sm" variant="outline" disabled={directPrint.busy} onClick={() => void directPrint.print([...selected], 'invoice')}><Printer /> Print invoices</Button>
                </>
              )}
              {can('shipments.manage') && (
                <Button size="sm" variant="outline" onClick={() => setBookOpen(true)}><Truck /> Book courier</Button>
              )}
              {(can('orders.update') || can('own_delivery.dispatch')) && (
                <Button size="sm" variant="outline" onClick={() => setCancelDeliveryOpen(true)}><PackageX /> Cancel delivery</Button>
              )}
              {(can('orders.update') || can('own_delivery.dispatch')) && can('shipments.manage') && (
                <Button size="sm" variant="outline" onClick={() => setChangeDeliveryOpen(true)}><Repeat /> Change delivery method</Button>
              )}
              {can('orders.status') && stageMoves.length > 0 && (
                <Select value="" onValueChange={(v) => setBulkTarget(v as OrderStatus)}>
                  <SelectTrigger size="sm" className="w-40" aria-label="Move to stage"><SelectValue placeholder="Move to…" /></SelectTrigger>
                  <SelectContent>
                    {stageMoves.filter((m) => !['CANCELLED', 'PENDING_CANCEL'].includes(m.to) || can('orders.cancel'))
                      .map((m) => <SelectItem key={m.to} value={m.to}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </>
          )}
          {can('orders.update') && (
            <BulkTagButton known={(tagOptions.data?.tags ?? []).map((t) => t.name)}
              onAdd={(tag) => tagOrders.mutate({ ids: [...selected], add: [tag] }, { onSuccess: () => toast.success(`Tagged ${selected.size} order(s) "${tag}"`) })} />
          )}
        </BulkBar>
      )}

      {view === 'approved' && dupResult && (
        <DuplicatesPanel result={dupResult} onClose={() => setDupResult(null)} onRecheck={() => setDupOpen(true)}
          onSelect={(ids) => { setSelected(new Set(ids)); toast.success(`${ids.length} order${ids.length === 1 ? '' : 's'} selected — use Actions`) }} />
      )}

      {showLeads ? (channelIncomplete
        ? <ChannelIncomplete key={state.tab} q={state.q} platform={storeMode === 'SHOPIFY' ? 'Shopify' : 'WooCommerce'} view={state.tab === INCOMPLETE_NR_TAB ? 'no_response' : 'uncalled'} />
        : <IncompleteCheckouts q={state.q} />) : (
        <OrderCallStatesProvider orderIds={(orders.data?.items ?? []).map((o) => o.id)}>
        <DataTable
          columns={columns}
          rows={orders.data ? rows : undefined}
          rowKey={(o) => o.id}
          loading={orders.isFetching}
          error={orders.error}
          onRetry={() => orders.refetch()}
          rowHref={(o) => `/admin/orders/${o.id}`}
          alignTop={view === 'approved'}
          mobileRow={(o) => (
            <OrderMobileRow o={o} view={view} meta={statusMeta.get(o.review_status)}
              actions={view === 'web' ? (
                <WebRowActions o={o} statuses={reviewStatuses.data ?? []} canSet={can('orders.update')} canApprove={can('orders.status')} wide
                  busy={approve.isPending || quickStatus.isPending}
                  onStatus={(code) => chooseStatus([o.id], code)} onApprove={() => approve.mutate({ ids: [o.id] })} />
              ) : (
                <div onClick={(e) => e.stopPropagation()}>
                  <OrderRowActions orderId={o.id} orderNumber={o.order_number} status={o.status} web={false} message={trackingMessage(o)} ownBooking={ownBookingCancellable(o.shipment)} change={deliveryChange(o.status, o.shipment)} onChanged={refresh} />
                </div>
              )} />
          )}
          selected={can('orders.status') || can('orders.export') || can('orders.fulfill') ? selected : undefined}
          onSelectedChange={setSelected}
          empty={<EmptyState title={state.q ? 'No orders match' : 'Nothing here'} description={state.q ? 'Try a different search.' : emptyHint(view, state.tab)} />}
          footer={<Pagination page={page} pageSize={perPage} total={orders.data?.total ?? 0} onPage={(p) => update({ page: String(p) }, { resetPage: false })}
            pageSizes={ROW_CHOICES} onPageSize={setPerPage} />}
        />
        </OrderCallStatesProvider>
      )}

      <ConfirmDialog
        open={approveIds !== null}
        onOpenChange={(o) => !o && setApproveIds(null)}
        title={`Approve ${approveIds?.length ?? 0} order${approveIds?.length === 1 ? '' : 's'}?`}
        description="They move to Approved Orders. Orders waiting for an advance or a fraud decision need a fraud reviewer."
        reason
        reasonLabel="Note (optional)"
        confirmLabel="Approve"
        onConfirm={(note) => approve.mutateAsync({ ids: approveIds!, note })}
      />
      <ConfirmDialog
        open={bulkTarget !== null}
        onOpenChange={(o) => !o && setBulkTarget(null)}
        title={`Move ${selected.size} order(s) to ${bulkTarget ? ALL_MOVES.find((m) => m.to === bulkTarget)?.label ?? ORDER_STATUS[bulkTarget].label : ''}?`}
        description={bulkTarget === 'RETURNED' ? 'Every item goes back to stock. To mark items damaged, receive the return from the order page instead.'
          : 'Each order is checked on its own; orders that cannot move are skipped and listed.'}
        reason
        reasonRequired={bulkTarget !== null && NEEDS_REASON.includes(bulkTarget)}
        reasonLabel={bulkTarget && NEEDS_REASON.includes(bulkTarget) ? 'Reason' : 'Note (optional)'}
        destructive={bulkTarget === 'CANCELLED'}
        confirmLabel="Move orders"
        onConfirm={(note) => bulk.mutateAsync({ to: bulkTarget!, note })}
      />
      {callDialog && (
        <CallStatusDialog open ids={callDialog.ids} initial={callDialog.code} statuses={reviewStatuses.data ?? []}
          onOpenChange={(o) => !o && setCallDialog(null)} onDone={refresh} />
      )}
      {view === 'approved' && (
        <>
          <DuplicateCheckDialog open={dupOpen} onOpenChange={setDupOpen} onResult={setDupResult} />
          <BulkTagDialog open={tagOpen} onOpenChange={setTagOpen} count={selected.size} known={(tagOptions.data?.tags ?? []).map((t) => t.name)}
            onAdd={(tag) => tagOrders.mutate({ ids: [...selected], add: [tag] }, { onSuccess: () => toast.success(`Tagged ${selected.size} order(s) "${tag}"`) })} />
        </>
      )}
      <BulkCancelDeliveryDialog open={cancelDeliveryOpen} onOpenChange={setCancelDeliveryOpen} onDone={refresh} orders={deliveryRows} />
      <BulkCancelDeliveryDialog mode="change" open={changeDeliveryOpen} onOpenChange={setChangeDeliveryOpen} onDone={refresh} orders={deliveryRows}
        onRebook={(ids) => { setSelected(new Set(ids)); setRebookIds(ids) }} />
      <BookCourierDialog open={rebookIds !== null} onOpenChange={(o) => { if (!o) setRebookIds(null) }} orderIds={rebookIds ?? []}
        orderNumber={(id) => orders.data?.items.find((o) => o.id === id)?.order_number ?? id.slice(0, 8)}
        onDone={refresh} />
      <BookCourierDialog open={bookOpen} onOpenChange={setBookOpen} orderIds={[...selected]}
        orderNumber={(id) => orders.data?.items.find((o) => o.id === id)?.order_number ?? id.slice(0, 8)}
        onDone={refresh} />
    </div>
  )
}

export default function AllOrdersPage() {
  return <OrdersPage view="all" />
}

/** Web Orders tab for orders waiting for the fraud-check advance. */
const ADVANCE_TAB = 'advance_due'
/** Numbers from Incomplete being looked up with the couriers right now (so a list opened again does not start them twice). */
const LEAD_CHECKS_RUNNING = new Set<string>()
/** Selling on Shopify or WooCommerce: incomplete checkouts called without an answer (next to Incomplete). */
const INCOMPLETE_NR_TAB = 'incomplete_no_response'
/** Approved Orders tab for exchange parcels (not an order stage: they are at every stage). */
const EXCHANGE_TAB = 'EXCHANGE'
const NOT_WAITING_FOR_ADVANCE = (Object.keys(ORDER_STATUS) as OrderStatus[]).filter((s) => s !== 'ADVANCE_REQUIRED')

function emptyHint(view: View, tab: string) {
  if (view === 'web' && tab === ADVANCE_TAB) return 'Orders waiting for the customer to pay the advance show up here.'
  if (view === 'web') return tab === 'PROCESSING' ? 'New website orders land here.' : 'No orders with this call status.'
  if (view === 'approved' && tab === EXCHANGE_TAB) return 'Exchange parcels show up here. Make one under Approved Orders → Exchanges.'
  if (view === 'approved') return 'Approved orders in this stage show up here.'
  return 'Orders will appear here as they come in.'
}

const RATE_TONE = {
  good: { text: 'text-emerald-600', ring: 'stroke-emerald-500' },
  mid: { text: 'text-amber-600', ring: 'stroke-amber-500' },
  low: { text: 'text-red-600', ring: 'stroke-red-500' },
} as const

function rateTone(rate: number, tier: string | null | undefined) {
  if (tier === 'GOOD' || (!tier && rate >= 80)) return RATE_TONE.good
  if (tier === 'MID' || (!tier && rate >= 50)) return RATE_TONE.mid
  return RATE_TONE.low
}

/** How long a new order may wait for its courier check before the list stops looking for it. */
const CHECK_WAIT_MS = 3 * 60_000
const awaitingCheck = (o: OrderListItem) => !o.courier_history && Date.now() - new Date(o.created_at).getTime() < CHECK_WAIT_MS

/** Delivery success as the checkout check saw it: a ring, the rate and the parcels behind it. */
function SuccessRateCell({ h, orderId, phone, checking }: { h: OrderListItem['courier_history']; orderId: string; phone: string; checking?: boolean }) {
  const counted = h ? h.total ?? h.completed : 0
  const rate = h ? h.rate ?? h.score ?? (h.completed > 0 ? (100 * h.delivered) / h.completed : null) : null
  if (checking) {
    return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><LoaderCircle className="size-3 animate-spin" /> Checking…</span>
  }
  if (!h || rate === null || (counted === 0 && !h.ranges?.length)) {
    return <span className="text-xs text-muted-foreground">{h ? 'New customer' : 'Not checked'}</span>
  }
  const tone = rateTone(rate, h.tier)
  const r = 9
  const length = 2 * Math.PI * r
  return (
    <div className="flex items-center gap-2" title={h.checked_at ? `Checked ${formatDateTime(h.checked_at)}` : undefined}>
      <svg viewBox="0 0 24 24" className="size-6 shrink-0 -rotate-90" aria-hidden>
        <circle cx="12" cy="12" r={r} fill="none" strokeWidth="3" className="stroke-muted" />
        <circle cx="12" cy="12" r={r} fill="none" strokeWidth="3" strokeLinecap="round" className={tone.ring}
          strokeDasharray={`${(length * Math.min(Math.max(rate, 0), 100)) / 100} ${length}`} />
      </svg>
      <div className="text-xs leading-tight tabular-nums">
        <p><SuccessRateButton orderId={orderId} phone={phone} rate={rate} className="font-medium" /></p>
        <p className="text-muted-foreground">{h.delivered}/{counted} delivered</p>
        {!!h.ranges?.length && <p className="text-muted-foreground" title="Couriers that report only a range, not exact parcels">{h.ranges.join(', ')}</p>}
        {h.verdict && <p className="text-muted-foreground">{h.verdict}</p>}
      </div>
    </div>
  )
}

function SourceCell({ a }: { a: OrderListItem['attribution'] }) {
  if (!a || a.channel === 'unknown') return <span className="text-xs text-muted-foreground">Unknown</span>
  return (
    <div className="max-w-36 space-y-0.5 text-xs">
      <p className="truncate font-medium" title={a.campaign ?? undefined}>{a.source}</p>
      {a.campaign ? <p className="truncate text-muted-foreground">{a.campaign}</p> : a.channel !== 'direct' && <div>{paidBadge(a)}</div>}
    </div>
  )
}

function CallCell({ o, meta }: { o: OrderListItem; meta: ReviewStatus | undefined }) {
  const { can } = useAuth()
  if (o.stage !== 'WEB') return <ApprovedCell o={o} />
  const due = o.follow_up_at && new Date(o.follow_up_at).getTime() <= Date.now()
  // How often the customer was called is for the Owner and Admins only (calls.view).
  const calls = can('calls.view') ? o.contact_attempts : 0
  return (
    <div className="max-w-48 space-y-0.5">
      <Badge variant={(meta?.color ?? 'neutral') as BadgeVariant}>{meta?.label ?? titleCase(o.review_status)}</Badge>
      {(calls > 0 || o.follow_up_at) && (
        <p className="text-xs text-muted-foreground">
          {calls > 0 && `${calls} call${calls === 1 ? '' : 's'}`}
          {calls > 0 && o.follow_up_at && ' · '}
          {o.follow_up_at && <span className={cn(due && 'font-medium text-red-600')}>call {formatDateTime(o.follow_up_at)}</span>}
        </p>
      )}
      {o.review_note && <p className="truncate text-xs text-muted-foreground" title={o.review_note}>{o.review_note}</p>}
      <OrderCallBadge orderId={o.id} />
    </div>
  )
}

/** A web order that was approved already (Web Orders → All): marked Approved, with the stage it is at now. */
function ApprovedCell({ o }: { o: OrderListItem }) {
  const stage = STAGE[o.stage as OrderStage]
  // The finer status adds something only past "Approved" itself (e.g. Pending · Packing).
  const detail = o.status === 'CONFIRMED' ? null : stage ? statusBeyondStage(o.stage as OrderStage, o.status) : ORDER_STATUS[o.status].label
  return (
    <div className="max-w-48 space-y-0.5">
      <Badge variant="success" className="gap-1"><Check className="size-3" /> Approved</Badge>
      <p className="text-xs text-muted-foreground">
        Now {stage?.label ?? detail}{stage && detail && detail !== stage.label ? ` · ${detail}` : ''}
        {o.confirmed_at && <span title={formatDateTime(o.confirmed_at)}> · approved {timeAgo(o.confirmed_at)}</span>}
      </p>
    </div>
  )
}

function StageCell({ o, meta }: { o: OrderListItem; meta: ReviewStatus | undefined }) {
  if (o.stage === 'WEB') {
    return (
      <div className="space-y-0.5">
        <Badge variant="outline">Web · {meta?.label ?? titleCase(o.review_status)}</Badge>
      </div>
    )
  }
  const stage = STAGE[o.stage as OrderStage]
  const detail = statusBeyondStage(o.stage as OrderStage, o.status)
  return (
    <div className="space-y-0.5">
      <Badge variant={stage.variant}>{stage.label}</Badge>
      {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
    </div>
  )
}

/**
 * A web order's row actions. Computer: Call, the call status and Approve. Phone (`wide`): only Call and WhatsApp,
 * as plain line icons; the call status and Approve are on the order page.
 */
function WebRowActions({ o, statuses, canSet, canApprove, busy, onStatus, onApprove, wide = false }: {
  o: OrderListItem
  statuses: ReviewStatus[]
  canSet: boolean
  canApprove: boolean
  busy: boolean
  onStatus: (code: string) => void
  onApprove: () => void
  wide?: boolean
}) {
  const closed = CLOSED.includes(o.status)
  const approved = o.stage !== 'WEB'
  const btn = 'h-7 gap-1 px-2 text-xs'
  // Phone: only Call and WhatsApp, two quiet line icons (the owner, 16 Dec 2026). Status and Approve are on the order page.
  if (wide) {
    const wa = waNumber(o.customer_phone)
    const quiet = 'inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [&_svg]:size-3.5'
    return (
      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <OrderCallLink orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind="WEB_ORDER" className={quiet}><Phone /></OrderCallLink>
        {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className={quiet} aria-label={`WhatsApp ${o.customer_name}`}><MessageCircle /></a>}
      </div>
    )
  }
  return (
    <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      <Button size="icon-sm" variant="ghost" asChild><OrderCallLink orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind="WEB_ORDER"><Phone /></OrderCallLink></Button>
      {approved && (
        <Button size="sm" variant="outline" className={btn} asChild title="Approved already: open it to see where it is now">
          <Link to={`/admin/orders/${o.id}`} aria-label={`Open ${o.order_number}`}><Eye className="size-3.5" /> Open</Link>
        </Button>
      )}
      {canSet && !approved && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className={btn} aria-label="Call status">Status <ChevronDown className="size-3.5 text-muted-foreground" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {statuses.filter((s) => !closed || s.closes_order).map((s) => (
              <DropdownMenuItem key={s.code} onClick={() => onStatus(s.code)} disabled={s.code === o.review_status}>
                <span className={cn('size-2 rounded-full', DOT[s.color] ?? DOT.neutral)} /> {s.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {canApprove && !closed && !approved && (
        <Button size="sm" className={btn} disabled={busy} onClick={onApprove}><Check className="size-3.5" /> Approve</Button>
      )}
    </div>
  )
}

/**
 * One order as a plain list row on phones: number, time and amount on top, the customer under it,
 * then where the order stands as text with a coloured dot (no stack of badges).
 */
function OrderMobileRow({ o, view, meta, actions }: { o: OrderListItem; view: View; meta: ReviewStatus | undefined; actions: ReactNode }) {
  const web = o.stage === 'WEB'
  const stage = web ? null : STAGE[o.stage as OrderStage]
  const now = stage?.label ?? ORDER_STATUS[o.status].label
  const label = web ? meta?.label ?? titleCase(o.review_status) : view === 'web' ? `Approved · ${now}` : now
  const dot = web ? DOT[meta?.color ?? 'neutral'] ?? DOT.neutral : STAGE_DOT[stage?.variant ?? 'neutral'] ?? STAGE_DOT.neutral
  // On Web Orders the label already says Approved, so "Approved" (CONFIRMED) is not repeated after it.
  const detail = !web && stage && !(view === 'web' && o.status === 'CONFIRMED') ? statusBeyondStage(o.stage as OrderStage, o.status) : null
  const h = o.courier_history
  const counted = h ? h.total ?? h.completed : 0
  const rate = h ? h.rate ?? h.score ?? (h.completed > 0 ? (100 * h.delivered) / h.completed : null) : null
  const tone = rate !== null && h && counted > 0 ? rateTone(rate, h.tier) : null
  const code = o.shipment ? o.shipment.tracking_number ?? o.shipment.consignment_id : null
  // Partly delivered, or items already back: each item with what happened to it.
  const partialOrder = o.status === 'PARTIALLY_DELIVERED'
  const known = partialOrder && partialRecorded(o.lines ?? [])
  // Each item with its picture (tap it to see it large); on a partly delivered or returned order, what happened to it.
  const showOutcome = partialOrder || (o.lines ?? []).some((l) => (l.returned ?? 0) + (l.damaged ?? 0) > 0)
  const outcomes = (o.lines ?? []).length
    ? (o.lines ?? []).map((l) => ({ l, outcome: !showOutcome || (partialOrder && !known) ? null : itemOutcome(l.quantity, l.returned, l.damaged, l.expected_back, partialOrder) }))
    : null
  const flag = o.duplicate_status === 'SUSPECTED' ? (o.duplicate_reason === 'APPROVED' ? `Already approved ${o.duplicate_of_number ?? ''}` : `Maybe duplicate ${o.duplicate_of_number ?? ''}`)
    : o.status === 'ADVANCE_REQUIRED' ? 'Advance due' : o.status === 'FRAUD_REVIEW' ? 'Fraud review' : o.status === 'PENDING_CANCEL' ? 'Cancelling' : null
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 truncate">
          <span className="font-mono font-medium">{o.order_number}</span>
          <ExchangeBadge o={o} className="ml-2 align-[1px]" />
          <span className="ml-2 text-xs text-muted-foreground" title={formatDateTime(o.created_at)}>{timeAgo(o.created_at)}</span>
          {o.sales_channel && <BrandName value={o.sales_channel.platform} size={14} className="ml-2 text-xs text-muted-foreground">{o.sales_channel.platform === 'SHOPIFY' ? 'Shopify' : 'Woo'}</BrandName>}
        </p>
        <Money value={o.total_amount} className="shrink-0 font-mono font-medium tabular-nums" />
      </div>
      <p className="truncate text-sm font-medium">{o.customer_name}</p>
      {/* The full number, never cut off by a long name; tap it to call, WhatsApp or copy. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <PhoneMenu orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind={view === 'web' ? 'WEB_ORDER' : 'APPROVED_ORDER'} className="py-1 text-sm" />
        <span className="text-muted-foreground"><AddressDistrict district={o.shipping_district} address={o.shipping_address} /></span>
      </div>
      {outcomes ? (
        <ul className="space-y-1 text-xs">
          {outcomes.map(({ l, outcome }, i) => (
            <li key={i} className="flex items-center gap-2">
              <ProductThumb src={l.image_url} size={32} zoom name={`${l.name}${l.variant ? ` · ${l.variant}` : ''}`} />
              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="min-w-0 truncate text-muted-foreground">{l.name}{l.variant ? ` · ${l.variant}` : ''}{l.quantity > 1 ? ` ×${l.quantity}` : ''}</span>
                {outcome && <OutcomeTags outcome={outcome} quantity={l.quantity} />}
              </span>
            </li>
          ))}
          {o.status === 'PARTIALLY_DELIVERED' && !partialRecorded(o.lines ?? []) && <li className="text-[11px] text-amber-700">Not recorded yet which item came back</li>}
          {o.item_count > (o.lines ?? []).reduce((a, l) => a + l.quantity, 0) && (
            <li><MoreItems orderId={o.id} more={o.item_count - (o.lines ?? []).reduce((a, l) => a + l.quantity, 0)} shown={(o.lines ?? []).length} variant="compact" buttonClassName="pl-10" /></li>
          )}
        </ul>
      ) : (
        <p className="truncate text-xs text-muted-foreground">
          {o.items_preview ? o.items_preview : `${o.item_count} item${o.item_count === 1 ? '' : 's'}`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium"><span className={cn('size-2 rounded-full', dot)} />{label}{detail && <span className="font-normal text-muted-foreground">· {detail}</span>}</span>
        {tone && rate !== null && h ? (
          <span className="tabular-nums text-muted-foreground">Success <span className={cn('font-medium', tone.text)}>{Math.round(rate)}%</span> · {h.delivered}/{counted}</span>
        ) : view === 'web' && <span className="text-muted-foreground">{awaitingCheck(o) ? 'Checking…' : h ? 'New customer' : 'Not checked'}</span>}
        {code && <span className="truncate font-mono text-muted-foreground">{o.shipment?.courier} {code}</span>}
        {code && o.shipment && <span onClick={(e) => e.stopPropagation()}><CourierJourneyButton orderId={o.id} orderNumber={o.order_number} courier={o.shipment.courier} {...parcelShown(o.status, o.shipment.status, o.shipment.courier_status)} /></span>}
        {web && o.follow_up_at && <span className={cn('text-muted-foreground', new Date(o.follow_up_at).getTime() <= Date.now() && 'font-medium text-red-600')}>Call {formatDateTime(o.follow_up_at)}</span>}
        {flag && <span className="font-medium text-amber-600 dark:text-amber-400">{flag.trim()}</span>}
        {/* Approved Orders: the ⋯ menu at the end of the status line, not on a line of its own. */}
        {actions && view !== 'web' && <span className="-my-1.5 ml-auto">{actions}</span>}
      </div>
      {actions && view === 'web' && <div className="flex pt-2">{actions}</div>}
    </div>
  )
}

const DOT: Record<string, string> = {
  neutral: 'bg-zinc-400', info: 'bg-sky-500', violet: 'bg-violet-500', success: 'bg-emerald-500', warning: 'bg-amber-500', danger: 'bg-red-500',
}

function localInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function CallStatusDialog({ open, onOpenChange, ids, initial, statuses, onDone }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  ids: string[]
  initial: string
  statuses: ReviewStatus[]
  onDone: () => void
}) {
  const [code, setCode] = useState(initial)
  const [note, setNote] = useState('')
  const [followUp, setFollowUp] = useState(() => localInput(new Date(Date.now() + 2 * 3600_000)))
  useEffect(() => { setCode(initial) }, [initial])
  const meta = statuses.find((s) => s.code === code)
  const save = useMutation({
    mutationFn: () => setWebOrderStatus(ids, code, note, meta?.needs_follow_up ? new Date(followUp).toISOString() : null),
    onSuccess: (r) => { reportBatch(r.updated, r.failed, 'updated'); onOpenChange(false); onDone() },
  })
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} busy={save.isPending} destructive={meta?.closes_order}
      title={ids.length > 1 ? `Call status for ${ids.length} orders` : 'Call status'}
      submitLabel={meta?.closes_order ? 'Close order' : 'Save'}
      disabled={!code || (meta?.needs_follow_up && !followUp)}
      onSubmit={() => save.mutate()}>
      <Field label="Status" htmlFor="call-status">
        <Select value={code} onValueChange={setCode}>
          <SelectTrigger id="call-status"><SelectValue placeholder="Choose…" /></SelectTrigger>
          <SelectContent>{statuses.map((s) => <SelectItem key={s.code} value={s.code}>{s.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {meta?.closes_order && <p className="rounded-md bg-muted p-2.5 text-sm">This cancels the order and puts its stock back. It stays in Web Orders under {meta.label}.</p>}
      {meta?.needs_follow_up && (
        <Field label="Call back at" htmlFor="call-follow-up">
          <Input id="call-follow-up" type="datetime-local" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
        </Field>
      )}
      <Field label="Note" htmlFor="call-note" hint="What the customer said, for whoever calls next.">
        <Textarea id="call-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  )
}

type LeadItem = { name?: string; variant?: string | null; quantity?: number }

function IncompleteCheckouts({ q }: { q: string }) {
  const queryClient = useQueryClient()
  const { can } = useAuth()
  const [page, setPage] = useState(1)
  const [contact, setContact] = useState<CheckoutLead | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => setPage(1), [q])
  const leads = useQuery({
    queryKey: ['checkout-leads', q, page],
    placeholderData: keepPreviousData,
    queryFn: () => listCheckoutLeads(['OPEN', 'CONTACTED'], q, PAGE_SIZE, (page - 1) * PAGE_SIZE),
  })
  // Incomplete checkouts have no order, so no courier check runs for them by itself (the public price
  // preview never starts a paid lookup). Show what is known for each phone; staff can check the rest.
  const phones = (leads.data?.items ?? []).map((l) => l.phone).filter(Boolean)
  const rates = useQuery({
    queryKey: ['lead-courier-rates', phones],
    enabled: phones.length > 0,
    placeholderData: keepPreviousData,
    queryFn: () => phoneCourierSummaries(phones),
  })
  const mayCheck = can('orders.create') || can('fraud.review')
  const [checking, setChecking] = useState<string | null>(null)
  const checkPhone = useMutation({
    mutationFn: (phone: string) => { setChecking(phone); return phoneCustomerRecord(phone) },
    onSuccess: (r) => {
      if (r.lookup_error) toast.error(r.lookup_error)
      void rates.refetch()
    },
    onError: (e) => toast.error(e),
    onSettled: () => setChecking(null),
  })
  const save = useMutation({
    mutationFn: ({ id, status, text }: { id: string; status: 'CONTACTED' | 'DISMISSED'; text?: string }) => updateCheckoutLead(id, status, text),
    onSuccess: (_d, v) => {
      toast.success(v.status === 'DISMISSED' ? 'Removed from the list' : 'Call logged')
      setContact(null)
      setNote('')
      void queryClient.invalidateQueries({ queryKey: ['checkout-leads'] })
      void queryClient.invalidateQueries({ queryKey: ['orders', 'queue-counts'] })
    },
  })
  const columns: Column<CheckoutLead>[] = [
    {
      key: 'customer', header: 'Customer', primary: true,
      cell: (l) => <div className="max-w-48"><p className="truncate font-medium">{l.customer_name || 'No name yet'}</p><p className="text-xs text-muted-foreground">{l.phone}{l.district ? ` · ${l.district}` : ''}</p></div>,
    },
    {
      key: 'items', header: 'Cart',
      cell: (l) => <p className="line-clamp-2 max-w-56 text-xs">{((l.items ?? []) as LeadItem[]).map((i) => `${i.name ?? 'Item'}${i.variant ? ` · ${i.variant}` : ''} ×${i.quantity ?? 1}`).join(', ') || '—'}</p>,
    },
    {
      key: 'history', header: 'Success Rate',
      cell: (l) => {
        const key = normalizePhone(l.phone)
        const h = rates.data?.[key]
        if (h || !mayCheck) return <SuccessRateCell h={h ?? null} orderId="" phone={l.phone} checking={checking === l.phone || (rates.isLoading && !rates.data)} />
        return (
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={checking !== null} onClick={(e) => { e.stopPropagation(); checkPhone.mutate(l.phone) }}>
            {checking === l.phone ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />} Check
          </Button>
        )
      },
    },
    { key: 'total', header: 'Total', align: 'right', cell: (l) => <Money value={l.total} className="font-medium" /> },
    { key: 'source', header: 'Source', hideOnMobile: true, cell: (l) => <span className="text-xs">{l.source ?? 'Unknown'}</span> },
    { key: 'when', header: 'Last seen', cell: (l) => <span className="text-muted-foreground" title={formatDateTime(l.updated_at)}>{timeAgo(l.updated_at)}</span> },
    {
      key: 'status', header: 'Follow-up',
      cell: (l) => (
        <div className="max-w-44 space-y-0.5 text-xs">
          <Badge variant={l.status === 'CONTACTED' ? 'info' : 'neutral'}>{l.status === 'CONTACTED' ? `Called ${l.contact_count}×` : 'Not called'}</Badge>
          {l.notes && <p className="truncate text-muted-foreground" title={l.notes}>{l.notes.split('\n').pop()}</p>}
        </div>
      ),
    },
    {
      key: 'actions', header: '', align: 'right',
      cell: (l) => {
        const wa = waNumber(l.phone)
        return (
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Button size="icon-sm" variant="ghost" asChild><a href={`tel:${l.phone}`} aria-label="Call"><Phone /></a></Button>
            {wa && <Button size="icon-sm" variant="ghost" asChild><a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" aria-label="WhatsApp"><BrandLogo brand="whatsapp" size={16} decorative /></a></Button>}
            {can('orders.update') && <Button size="sm" variant="outline" className="h-7" onClick={() => setContact(l)}>Log call</Button>}
            {can('orders.create') && <Button size="sm" className="h-7" asChild><Link to={`/admin/orders/new?lead=${l.id}`}><ShoppingBag /> Create order</Link></Button>}
          </div>
        )
      },
    },
  ]
  return (
    <>
      <DataTable
        columns={columns}
        rows={leads.data?.items}
        rowKey={(l) => l.id}
        loading={leads.isFetching}
        error={leads.error}
        onRetry={() => leads.refetch()}
        empty={<EmptyState title="No incomplete checkouts" description="When a visitor types their phone at checkout but doesn't order, they show up here so you can call them." />}
        footer={<Pagination page={page} pageSize={PAGE_SIZE} total={leads.data?.total ?? 0} onPage={setPage} />}
      />
      <Dialog open={contact !== null} onOpenChange={(o) => !o && setContact(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{contact?.customer_name || contact?.phone}</DialogTitle>
            <DialogDescription>Log the call. If they want to order, use Create order — their cart and ad source come with it.</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did they say?" aria-label="Call note" />
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" onClick={() => contact && save.mutate({ id: contact.id, status: 'DISMISSED', text: note })} disabled={save.isPending}>Not interested</Button>
            <Button onClick={() => contact && save.mutate({ id: contact.id, status: 'CONTACTED', text: note })} disabled={save.isPending}>{save.isPending && <Spinner />} Save call</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

const DUPLICATE_DONE = ['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNING', 'RETURNED', 'FAILED_DELIVERY', 'LOST', 'CANCELLED', 'REJECTED_FRAUD']

/**
 * "Maybe duplicate #… · status", or "Already approved #…" when the customer has an order in Approved Orders.
 * When that other order is already delivered, returned or cancelled, it is a repeat order: shown as "Ordered before".
 */
/**
 * Incomplete for a business selling on Shopify or WooCommerce: that store's checkouts with contact details and no order,
 * shown like web orders. `uncalled` (Incomplete): nobody has called yet; `no_response` (Incomplete no response): called,
 * not answered. Open (or the row) opens the checkout on its own page, like a web order: call, then Approve, No response
 * or Cancel.
 */
function ChannelIncomplete({ q, platform, view }: { q: string; platform: string; view: 'uncalled' | 'no_response' }) {
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  useEffect(() => { setPage(1); setSelected(new Set()) }, [q])
  const carts = useQuery({
    queryKey: ['shopify-abandoned', view, q, page - 1, 'incomplete'],
    placeholderData: keepPreviousData,
    queryFn: () => shopifyAbandoned(view, q, page - 1, PAGE_SIZE),
  })
  const phones = (carts.data?.items ?? []).map((c) => c.phone).filter((x): x is string => !!x)
  const rates = useQuery({
    queryKey: ['lead-courier-rates', phones], enabled: phones.length > 0, placeholderData: keepPreviousData,
    queryFn: () => phoneCourierSummaries(phones),
  })

  // Every checkout's number is checked with the couriers by itself (4 Dec 2026), and checked again until there is a
  // result: three at a time, a check from the last half hour reused, a failed one tried again after 15 s, 30 s, 1 min,
  // 2 min, then every 5 min while the list is open. Checks are free up to the monthly limit.
  const mayCheck = can('orders.create') || can('fraud.review')
  const [pending, setPending] = useState<Set<string>>(new Set())
  const alive = useRef(true)
  const queue = useRef<Array<{ p: string; attempt: number }>>([])
  const running = useRef(0)
  useEffect(() => () => {
    alive.current = false
    queue.current.forEach((j) => LEAD_CHECKS_RUNNING.delete(j.p))
  }, [])
  const finish = (p: string) => {
    LEAD_CHECKS_RUNNING.delete(p)
    setPending((s) => { const n = new Set(s); n.delete(p); return n })
  }
  const pump = () => {
    while (alive.current && running.current < 3 && queue.current.length) {
      const job = queue.current.shift()!
      running.current++
      void (async () => {
        let found = false
        try { await phoneCustomerRecord(job.p) } catch { /* tried again below */ }
        try { found = !!(await phoneCourierSummaries([job.p]))[job.p] } catch { /* not yet */ }
        running.current--
        if (found) {
          finish(job.p)
          void queryClient.invalidateQueries({ queryKey: ['lead-courier-rates'] })
        } else if (alive.current) {
          setTimeout(() => {
            if (!alive.current) { LEAD_CHECKS_RUNNING.delete(job.p); return }
            queue.current.push({ p: job.p, attempt: job.attempt + 1 })
            pump()
          }, [15_000, 30_000, 60_000, 120_000][job.attempt] ?? 300_000)
        } else {
          LEAD_CHECKS_RUNNING.delete(job.p)
        }
        pump()
      })()
    }
  }
  useEffect(() => {
    if (!mayCheck || !rates.data) return
    const todo = [...new Set(phones.map((x) => normalizePhone(x)))]
      .filter((p) => /^01[3-9]\d{8}$/.test(p) && !rates.data![p] && !LEAD_CHECKS_RUNNING.has(p))
    if (!todo.length) return
    todo.forEach((p) => LEAD_CHECKS_RUNNING.add(p))
    setPending((s) => new Set([...s, ...todo]))
    queue.current.push(...todo.map((p) => ({ p, attempt: 0 })))
    pump()
  }, [rates.data, mayCheck]) // eslint-disable-line react-hooks/exhaustive-deps

  const rate = (c: ShopifyAbandoned) => {
    if (!c.phone) return null
    const p = normalizePhone(c.phone)
    const h = rates.data?.[p] ?? null
    return <SuccessRateCell h={h} orderId="" phone={c.phone} checking={(!h && (pending.has(p) || LEAD_CHECKS_RUNNING.has(p))) || (rates.isLoading && !rates.data)} />
  }

  const refresh = () => {
    setSelected(new Set())
    void queryClient.invalidateQueries({ queryKey: ['shopify-abandoned'] })
    void queryClient.invalidateQueries({ queryKey: ['abandoned-counts'] })
  }
  const bulk = useMutation({
    mutationFn: (status: 'CONTACTED' | 'DISMISSED' | 'UNCALLED') => bulkShopifyAbandoned([...selected], status),
    onSuccess: (n, status) => {
      toast.success(`${n} checkout${n === 1 ? '' : 's'} ${status === 'DISMISSED' ? 'cancelled' : status === 'UNCALLED' ? 'moved to Incomplete' : 'moved to Incomplete no response'}`)
      refresh()
    },
  })
  // Where the selected checkouts can go (4 Dec 2026): between Incomplete and Incomplete no response, or cancelled. Only
  // Approve, one checkout at a time on its page, makes a real order. Choosing asks once more (Move), so a slip of the
  // finger moves nothing.
  const MOVES = view === 'uncalled'
    ? [{ value: 'CONTACTED', label: 'Incomplete no response' }, { value: 'DISMISSED', label: 'Cancelled' }] as const
    : [{ value: 'UNCALLED', label: 'Incomplete' }, { value: 'DISMISSED', label: 'Cancelled' }] as const
  const [moving, setMoving] = useState<(typeof MOVES)[number] | null>(null)
  const when = (c: ShopifyAbandoned) => c.shop_created_at ?? ''
  const name = (c: ShopifyAbandoned) => c.customer_name || 'No name yet'
  const called = (c: ShopifyAbandoned) => c.contact_count > 0 && (
    <p className="text-amber-700 dark:text-amber-400">Called {c.contact_count}×{c.last_contacted_at ? `, last ${timeAgo(c.last_contacted_at)}` : ''}</p>
  )
  const openButton = (c: ShopifyAbandoned) => (
    <Button size="sm" variant="outline" className="h-7" asChild><Link to={`/admin/orders/incomplete/${c.id}`} onClick={(e) => e.stopPropagation()}>Open</Link></Button>
  )
  const cart = (c: ShopifyAbandoned, max = 3) => (
    <div className="min-w-0 space-y-1.5">
      {c.items.slice(0, max).map((i, k) => (
        <div key={k} className="flex items-center gap-2">
          <ProductThumb src={i.image} size={32} zoom name={`${i.title}${i.variant ? ` · ${i.variant}` : ''}`} />
          <div className="min-w-0 text-xs leading-tight">
            <p className="truncate font-medium" title={i.title}>{i.title}{i.variant ? ` · ${i.variant}` : ''}</p>
            <p className="text-muted-foreground">Qty: {i.quantity}</p>
          </div>
        </div>
      ))}
      {c.items.length > max && <p className="text-[11px] text-muted-foreground">+ {c.items.length - max} more</p>}
    </div>
  )
  const columns: Column<ShopifyAbandoned>[] = [
    {
      key: 'date', header: 'Date',
      cell: (c) => when(c) ? (
        <div className="text-xs whitespace-nowrap">
          <p className="font-medium text-foreground">{formatDateTime(when(c))}</p>
          <p className="text-muted-foreground">Left {timeAgo(when(c))}</p>
          {called(c)}
        </div>
      ) : <span className="text-xs text-muted-foreground">—</span>,
    },
    {
      key: 'customer', header: 'Customer', primary: true,
      cell: (c) => (
        <div className="max-w-60 space-y-0.5 text-xs">
          <p className="truncate text-sm font-medium">{name(c)}</p>
          {c.phone ? <PhoneMenu orderId="" phone={c.phone} name={name(c)} kind="WEB_ORDER" className="font-normal" /> : <p className="text-muted-foreground">{c.email ?? 'No phone'}</p>}
          {(c.address || c.city) && <p className="line-clamp-2 text-muted-foreground">{[c.address, c.city].filter(Boolean).join(', ')}</p>}
        </div>
      ),
    },
    { key: 'items', header: 'Products', cell: (c) => <div className="max-w-64">{cart(c)}</div> },
    { key: 'history', header: 'Success Rate', cell: (c) => rate(c) ?? <span className="text-xs text-muted-foreground">—</span> },
    { key: 'total', header: 'Total', align: 'right', cell: (c) => <Money value={c.total} className="font-medium" /> },
    { key: 'open', header: '', align: 'right', cell: openButton },
  ]
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {view === 'no_response'
          ? `Incomplete ${platform} checkouts you called that did not answer. Open one to call again, then approve it, move it back to Incomplete, or cancel it if they are not interested.`
          : `Customers who gave their phone at your ${platform} checkout but didn't order. Open one to call them, then approve the order, mark No response, or cancel it.`}
      </p>
      <DataTable
        columns={columns}
        rows={carts.data?.items}
        rowKey={(c) => c.id}
        loading={carts.isFetching}
        error={carts.error}
        onRetry={() => carts.refetch()}
        rowHref={(c) => `/admin/orders/incomplete/${c.id}`}
        selected={can('orders.update') ? selected : undefined}
        onSelectedChange={can('orders.update') ? setSelected : undefined}
        mobileRow={(c) => (
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate"><span className="font-medium">{name(c)}</span>{when(c) && <span className="ml-2 text-xs text-muted-foreground" title={formatDateTime(when(c))}>{timeAgo(when(c))}</span>}</p>
              <Money value={c.total} className="shrink-0 font-medium tabular-nums" />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {c.phone ? <PhoneMenu orderId="" phone={c.phone} name={name(c)} kind="WEB_ORDER" className="py-1 text-sm" /> : <span className="text-muted-foreground">{c.email ?? 'No phone'}</span>}
              {c.city && <span className="text-muted-foreground">{c.city}</span>}
            </div>
            {cart(c, 2)}
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">{rate(c)}{called(c)}</div>
              {openButton(c)}
            </div>
          </div>
        )}
        empty={view === 'no_response'
          ? <EmptyState title="No one waiting for a call back" description="When you mark an incomplete checkout No response, it waits here until you approve or cancel it." />
          : <EmptyState title={`No incomplete checkouts on ${platform}`}
            description={`When a customer gives their phone at your ${platform} checkout but doesn't order, it shows up here so you can call them.${platform === 'Shopify' ? ' New ones come every hour; older ones with Abandoned Carts → Import full history.' : ''}`} />}
        footer={<Pagination page={page} pageSize={PAGE_SIZE} total={carts.data?.total ?? 0} onPage={(p) => { setPage(p); setSelected(new Set()) }} />}
      />
      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Select value="" onValueChange={(v) => setMoving(MOVES.find((m) => m.value === v) ?? null)} disabled={bulk.isPending}>
          <SelectTrigger size="sm" className="w-48" aria-label="Move to another status">
            {bulk.isPending ? <span className="flex items-center gap-1.5"><Spinner /> Moving…</span> : <SelectValue placeholder="Move to…" />}
          </SelectTrigger>
          <SelectContent>{MOVES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
        </Select>
      </BulkBar>
      <ConfirmDialog open={moving !== null} onOpenChange={(o) => { if (!o) setMoving(null) }} destructive={moving?.value === 'DISMISSED'}
        title={`Move ${selected.size} checkout${selected.size === 1 ? '' : 's'} to ${moving?.label ?? ''}?`}
        description={moving?.value === 'DISMISSED'
          ? 'Not interested: they leave Incomplete. You can still find them, and reopen them, under Abandoned Carts → Dismissed.'
          : moving?.value === 'UNCALLED' ? 'They go back to Incomplete, to be called again. Their calls so far are kept.'
            : 'For checkouts you called that did not answer. They wait in Incomplete no response until you approve or cancel them.'}
        confirmLabel="Move" onConfirm={() => (moving ? bulk.mutateAsync(moving.value) : undefined)} />
    </div>
  )
}

function DuplicateBadge({ o }: { o: OrderListItem }) {
  if (o.duplicate_status !== 'SUSPECTED') return null
  const approved = o.duplicate_reason === 'APPROVED'
  const st = o.duplicate_of_status ? (ORDER_STATUS[o.duplicate_of_status as OrderStatus]?.label ?? titleCase(o.duplicate_of_status.toLowerCase().replace(/_/g, ' '))) : null
  const num = o.duplicate_of_number ?? ''
  if (o.duplicate_of_status && DUPLICATE_DONE.includes(o.duplicate_of_status)) {
    return (
      <Badge variant="outline" className="max-w-44 gap-0.5 text-[10px]" title={`This customer ordered before: ${num} is ${st?.toLowerCase()}. Most likely a new order.`}>
        <Copy className="size-3 shrink-0" /> <span className="truncate">Ordered before {num} · {st}</span>
      </Badge>
    )
  }
  return (
    <Badge variant="warning" className="max-w-44 gap-0.5 text-[10px]"
      title={approved ? `This customer already has ${num} in Approved Orders${st ? ` (${st.toLowerCase()})` : ''}` : `Possible duplicate of ${num || 'another order'}${st ? ` (${st.toLowerCase()})` : ''}`}>
      <Copy className="size-3 shrink-0" /> <span className="truncate">{approved ? `Already approved ${num}` : `Maybe duplicate${num ? ` ${num}` : ''}`}{st ? ` · ${st}` : ''}</span>
    </Badge>
  )
}

/** Where a store order came from; its store number only when it differs from ours (Shopify #10768 = order 10768). */
function StoreBadge({ o }: { o: OrderListItem }) {
  if (!o.sales_channel) return null
  const n = o.sales_channel.number
  const same = !n || n.replace(/^#+\s*/, '').toUpperCase() === o.order_number
  return (
    <Badge variant="outline" className="gap-1 text-[10px]" title={o.sales_channel.name}>
      <BrandLogoFor value={o.sales_channel.platform} size={12} />{o.sales_channel.platform === 'SHOPIFY' ? 'Shopify' : 'Woo'}{same ? '' : ` ${n}`}
    </Badge>
  )
}

const rowDateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
/** "20 Dec, 3:41"; the year only when it is not this year (the full date is in the tooltip). */
const rowDate = (v: string) => (new Date(v).getFullYear() === new Date().getFullYear() ? rowDateFmt.format(new Date(v)) : formatDateTime(v))

/** An exchange parcel (1046-E1): the order it replaces, read from its number (only exchanges are numbered so). */
const exchangeFor = (o: Pick<OrderListItem, 'order_number'>) => /^(.+)-E\d+$/.exec(o.order_number)?.[1] ?? null

function ExchangeBadge({ o, className }: { o: OrderListItem; className?: string }) {
  const of = exchangeFor(o)
  if (!of) return null
  return (
    <Badge variant="violet" className={cn('gap-0.5 text-[10px]', className)} title={`Exchange for order ${of}: the rider gives the new item and takes back the old one`}>
      <ArrowLeftRight className="size-3" /> Exchange
    </Badge>
  )
}

/**
 * The order number with the store it came from (19 Dec 2026, the owner: "Shopify logo beside the order number", 24 Dec: moved down): our
 * number alone on top, the Shopify or WooCommerce logo with the store's own number under it (no #, no name).
 */
function InvoiceCell({ o }: { o: OrderListItem }) {
  const ch = o.sales_channel
  const storeNo = ch?.number?.replace(/^#+\s*/, '')
  const sameNo = !storeNo || storeNo.toUpperCase() === o.order_number
  const storeName = ch ? (ch.platform === 'SHOPIFY' ? 'Shopify' : 'WooCommerce') : ''
  return (
    <div className="flex max-w-40 flex-wrap items-center gap-1">
      <p className="flex w-full items-center gap-1.5">
        {/* Opens the order (details and activity log); the row's own click would open it a second time. */}
        <Link to={`/admin/orders/${o.id}`} onClick={(e) => e.stopPropagation()} title="Open order"
          className="font-mono font-medium underline-offset-2 hover:text-brand hover:underline">{o.order_number}</Link>
      </p>
      {/* The number alone on top; the store's logo goes down beside its own number (the owner, 24 Dec 2026). */}
      {ch && (
        <p className="flex w-full items-center gap-1 text-xs text-muted-foreground" title={`${storeName} · ${ch.name}`}>
          <BrandLogoFor value={ch.platform} size={12} />{sameNo ? '' : storeNo}
        </p>
      )}
      <ExchangeBadge o={o} />
      {o.source === 'ADMIN' && !exchangeFor(o) && <span className="w-full text-xs text-muted-foreground">Manual</span>}
      <DuplicateBadge o={o} />
      {o.status === 'PENDING_CANCEL' && <Badge variant="warning" className="text-[10px]" title="Cancel asked for, waiting on the courier to confirm">Cancelling</Badge>}
      {o.merged_count > 0 && <Badge variant="info" className="gap-0.5 text-[10px]" title={`${o.merged_count} order(s) merged into this one`}><Layers className="size-3" /> Merged +{o.merged_count}</Badge>}
    </div>
  )
}

/**
 * A web order's number with the store it came from (19 Dec 2026, like Approved Orders): the Shopify or WooCommerce logo
 * beside it, the store's own number in grey when it differs, how long ago it came, and only the signs that need a look.
 */
function WebOrderCell({ o }: { o: OrderListItem }) {
  const ch = o.sales_channel
  const storeNo = ch?.number?.replace(/^#+\s*/, '')
  const sameNo = !storeNo || storeNo.toUpperCase() === o.order_number
  const storeName = ch ? (ch.platform === 'SHOPIFY' ? 'Shopify' : 'WooCommerce') : ''
  return (
    <div className="flex max-w-48 flex-wrap items-center gap-1 text-xs">
      <p className="flex w-full items-center gap-1.5 text-sm">
        <span className="font-mono font-medium">{o.order_number}</span>
      </p>
      <p className="flex w-full flex-wrap items-center gap-x-1 text-muted-foreground">
        <span title={formatDateTime(o.created_at)}>{timeAgo(o.created_at)}</span>
        {ch && <> · <span className="inline-flex items-center gap-1" title={`${storeName} · ${ch.name}`}><BrandLogoFor value={ch.platform} size={12} />{sameNo ? '' : storeNo}</span></>}
        {o.source === 'ADMIN' && !exchangeFor(o) && <> · Manual</>}
      </p>
      <ExchangeBadge o={o} />
      <DuplicateBadge o={o} />
      {o.merged_count > 0 && <Badge variant="info" className="gap-0.5 text-[10px]" title={`${o.merged_count} order(s) merged into this one`}><Layers className="size-3" /> Merged +{o.merged_count}</Badge>}
      {o.status === 'ADVANCE_REQUIRED' && <Badge variant="warning" className="text-[10px]">Advance due</Badge>}
      {o.status === 'FRAUD_REVIEW' && <Badge variant="danger" className="text-[10px]">Fraud review</Badge>}
    </div>
  )
}

/** Name, phone with the delivery success rate, a quick call and the address. WhatsApp and Copy number are in the number's menu. */
function CustomerCell({ o, kind = 'APPROVED_ORDER', rate: showRate = true }: { o: OrderListItem; kind?: 'APPROVED_ORDER' | 'WEB_ORDER'; rate?: boolean }) {
  const h = o.courier_history
  const rate = h ? h.rate ?? h.score ?? (h.completed > 0 ? (100 * h.delivered) / h.completed : null) : null
  const tone = rate !== null && h && (h.total ?? h.completed) > 0 ? rateTone(rate, h.tier) : null
  return (
    <div className="max-w-60 space-y-0.5 text-xs" onClick={(e) => e.stopPropagation()}>
      <p className="flex items-center gap-1 text-sm font-medium">
        <span className="truncate">{o.customer_name}</span>
        <button type="button" className="text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100" aria-label="Copy name"
          onClick={() => void copyText(o.customer_name, 'Name')}><Copy className="size-3" /></button>
      </p>
      <p className="flex items-center gap-1.5">
        {/* Plain text; tapping it also offers Copy number. */}
        <PhoneMenu orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind={kind} className="font-normal" />
        {showRate && tone && rate !== null && <SuccessRateButton orderId={o.id} phone={o.customer_phone} rate={rate} />}
        {showRate && <OrderCallLink orderId={o.id} phone={o.customer_phone} name={o.customer_name} kind={kind} className="text-muted-foreground hover:text-foreground" />}
      </p>
      <OrderCallBadge orderId={o.id} />
      <p className="line-clamp-2 text-muted-foreground" title={o.shipping_address}>{o.shipping_address ?? o.shipping_district}{o.shipping_address && !(o.shipping_district && o.shipping_address.includes(o.shipping_district)) && <AddressDistrict district={o.shipping_district} address={o.shipping_address} prefix=", " />}</p>
    </div>
  )
}

function NoteCell({ o }: { o: OrderListItem }) {
  const note = o.customer_note || o.review_note
  return note
    ? <p className="line-clamp-3 max-w-40 text-xs" title={note}>{note}</p>
    : <span className="text-xs text-muted-foreground/40">—</span>
}

const STAGE_DOT: Record<string, string> = {
  success: 'bg-emerald-500', info: 'bg-sky-500', warning: 'bg-amber-500', danger: 'bg-red-500', violet: 'bg-violet-500', neutral: 'bg-zinc-400',
}

/** Web Orders → Items (4 Dec 2026): each product with its picture (click to see it large), name and quantity; two, then "+ more". */
function WebItemsCell({ o }: { o: OrderListItem }) {
  const lines = o.lines ?? []
  if (!lines.length) return <p className="line-clamp-2 max-w-44 text-xs" title={o.items_preview ?? ''}>{o.items_preview ?? `${o.item_count} item(s)`}</p>
  const shown = lines.slice(0, 2)
  const rest = o.item_count - shown.reduce((a, l) => a + l.quantity, 0)
  return (
    <div className="w-52 max-w-56 space-y-1.5">
      {shown.map((l, i) => (
        <div key={i} className="flex items-center gap-2">
          <ProductThumb src={l.image_url} size={32} zoom name={`${l.name}${l.variant ? ` · ${l.variant}` : ''}`} />
          <div className="min-w-0 text-xs leading-tight">
            <p className="line-clamp-2 font-medium break-words whitespace-normal" title={`${l.name}${l.variant ? ` · ${l.variant}` : ''}`}>{l.name}</p>
            <p className="text-muted-foreground">{[l.variant, `Qty ${l.quantity}`].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
      ))}
      <MoreItems orderId={o.id} more={rest} shown={shown.length} skus={false} buttonClassName="pl-10" />
    </div>
  )
}

function ProductsCell({ o, showStage }: { o: OrderListItem; showStage: boolean }) {
  const stage = o.stage !== 'WEB' ? STAGE[o.stage as OrderStage] : null
  const lines = o.lines ?? []
  const partial = o.status === 'PARTIALLY_DELIVERED'
  const recorded = partialRecorded(lines)
  // On a stage tab the stage is already known; only the finer status (e.g. "In transit") is worth a line.
  const detail = stage && o.stage !== 'PENDING' ? statusBeyondStage(o.stage as OrderStage, o.status) : null
  return (
    <div className="max-w-64 space-y-1.5">
      {stage && showStage && (
        <p className="flex items-center gap-1.5 text-[11px] font-medium">
          <span className={cn('size-1.5 rounded-full', STAGE_DOT[stage.variant] ?? STAGE_DOT.neutral)} />{stage.label}
          {detail && <span className="font-normal text-muted-foreground normal-case">· {detail}</span>}
        </p>
      )}
      {!showStage && detail && <p className="text-[11px] text-muted-foreground">{detail}</p>}
      {lines.length === 0 ? <p className="text-xs text-muted-foreground">{o.items_preview ?? `${o.item_count} item(s)`}</p> : lines.map((l, i) => {
        // Partly delivered or returned: what the customer kept and what came back, item by item.
        const outcome = partial && !recorded ? null : itemOutcome(l.quantity, l.returned, l.damaged, l.expected_back, partial)
        return (
          <div key={i} className="flex items-center gap-2">
            <ProductThumb src={l.image_url} size={32} zoom name={`${l.name}${l.variant ? ` · ${l.variant}` : ''}`} />
            <div className="min-w-0 text-xs leading-tight">
              <p className="truncate font-medium" title={`${l.name}${l.variant ? ` · ${l.variant}` : ''}${l.sku ? ` · SKU ${l.sku}` : ''}`}>{l.name}</p>
              <p className="truncate text-muted-foreground">{[l.variant, `Qty ${l.quantity}`].filter(Boolean).join(' · ')}</p>
              {outcome && <OutcomeTags outcome={outcome} quantity={l.quantity} className="mt-0.5" />}
            </div>
          </div>
        )
      })}
      {partial && !recorded && lines.length > 0 && (
        <p className="text-[11px] text-amber-700">Not recorded yet which item came back: use Partial delivery… on the order, or scan the parcel.</p>
      )}
      <MoreItems orderId={o.id} more={o.item_count - lines.reduce((a, l) => a + l.quantity, 0)} shown={lines.length} skus={false} buttonClassName="pl-10" />
    </div>
  )
}

/** ✓✓ and the tracking link once the parcel is booked with a courier's API. */
function UploadCell({ o }: { o: OrderListItem }) {
  const s = o.shipment
  if (!s) return <span className="text-xs text-muted-foreground/40">—</span>
  const code = s.tracking_number ?? s.consignment_id
  return (
    <div className="max-w-44 text-xs" onClick={(e) => e.stopPropagation()}>
      <p className="flex items-center gap-1">
        {s.uploaded && <CheckCheck className="size-4 shrink-0 text-emerald-600" aria-label="Uploaded to courier" />}
        {code && s.tracking_url
          ? <a href={s.tracking_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 truncate font-mono text-foreground underline-offset-2 hover:text-brand hover:underline" title={`Track on ${s.courier}`}>{code}<ExternalLink className="size-3 shrink-0" /></a>
          : <span className="truncate font-mono">{code ?? 'Not booked'}</span>}
      </p>
      <div className="mt-0.5 flex items-center gap-1.5">
        <span className="truncate text-muted-foreground">{s.courier}</span>
        {code && <CourierJourneyButton orderId={o.id} orderNumber={o.order_number} courier={s.courier} {...parcelShown(o.status, s.status, s.courier_status)} />}
      </div>
    </div>
  )
}

/** The tracking link (or ID) as a message to paste to the customer. */
function trackingMessage(o: OrderListItem): string | null {
  const s = o.shipment
  const code = s ? s.tracking_number ?? s.consignment_id : null
  if (s?.tracking_url) return `Here is the tracking link for your order ${o.order_number}: ${s.tracking_url}`
  return code ? `Your order ${o.order_number} is with ${s?.courier ?? 'the courier'}. Tracking ID: ${code}` : null
}

const TAG_LIMIT = 40

function TagsCell({ tags, known, canEdit, onChange }: { tags: string[]; known: string[]; canEdit: boolean; onChange: (add: string[], remove: string[]) => void }) {
  const [text, setText] = useState('')
  const add = (t: string) => { const v = t.trim().slice(0, TAG_LIMIT); if (v && !tags.includes(v)) onChange([v], []); setText('') }
  return (
    <div className="flex max-w-36 flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
      {tags.slice(0, 2).map((t) => <Badge key={t} variant="secondary" className="px-1.5 text-[10px]">{t}</Badge>)}
      {tags.length > 2 && <Badge variant="outline" className="px-1.5 text-[10px]" title={tags.slice(2).join(', ')}>+{tags.length - 2}</Badge>}
      {canEdit && (
        <Popover>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" className="size-6 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" aria-label="Edit tags"><Plus className="size-3.5" /></Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="grid w-60 gap-2 p-3">
            <form onSubmit={(e) => { e.preventDefault(); add(text) }} className="flex gap-1.5">
              <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={TAG_LIMIT} placeholder="New tag" className="h-8" aria-label="New tag" />
              <Button type="submit" size="sm" className="h-8" disabled={!text.trim()}>Add</Button>
            </form>
            {[...new Set([...tags, ...known])].length > 0 && (
              <div className="flex flex-wrap gap-1">
                {[...new Set([...tags, ...known])].map((t) => {
                  const on = tags.includes(t)
                  return (
                    <button key={t} type="button" aria-pressed={on} onClick={() => (on ? onChange([], [t]) : onChange([t], []))}
                      className={cn('press rounded-[6px] border px-2 py-0.5 text-xs', on ? 'border-foreground/40 bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                      {t}
                    </button>
                  )
                })}
              </div>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}

function BulkTagButton({ known, onAdd }: { known: string[]; onAdd: (tag: string) => void }) {
  const [text, setText] = useState('')
  return (
    <Popover>
      <PopoverTrigger asChild><Button size="sm" variant="outline"><Tag /> Tag</Button></PopoverTrigger>
      <PopoverContent align="start" className="grid w-60 gap-2 p-3">
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onAdd(text.trim().slice(0, TAG_LIMIT)); setText('') } }} className="flex gap-1.5">
          <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={TAG_LIMIT} placeholder="Tag name" className="h-8" aria-label="Tag name" />
          <Button type="submit" size="sm" className="h-8" disabled={!text.trim()}>Add</Button>
        </form>
        <div className="flex flex-wrap gap-1">
          {known.map((t) => <button key={t} type="button" onClick={() => onAdd(t)} className="press rounded-[6px] border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground">{t}</button>)}
        </div>
      </PopoverContent>
    </Popover>
  )
}
