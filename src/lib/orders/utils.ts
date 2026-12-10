import { paymentTermSnapshotFromDbRow } from '@/lib/partners/payment-term-snapshot'
import {
  inferOrderProcessTypeFromPrices,
  normalizeOrderProcessType,
} from './process-scope'
import type { OrderCategory, OrderCurrency, OrderLineItem, OrderListGroup, OrderRecord } from './types'
import { ORDER_CATEGORIES } from './types'

export function normalizeOrderCurrency(value: string | null | undefined): OrderCurrency {
  return String(value || '').trim().toUpperCase() === 'USD' ? 'USD' : 'KRW'
}

export function formatOrderMoney(amount: number, currency: OrderCurrency = 'KRW') {
  const value = Math.round(Number(amount) || 0).toLocaleString('ko-KR')
  return currency === 'USD' ? `$${value}` : `₩${value}`
}

export function orderCurrencySymbol(currency: OrderCurrency = 'KRW') {
  return currency === 'USD' ? '$' : '₩'
}

/**
 * 금액 전용(추가작업) 라인.
 * product_id 가 없으면 생산·조립·출하가능·실적 집계에서 제외한다.
 * 폼의 isAdhoc 과 동일 규칙 — 판별은 항상 이 헬퍼를 쓴다.
 */
export function isBillingOnlyOrderItem(item: {
  productId?: string | null
}) {
  return !String(item.productId || '').trim()
}

/** DB order_lines 행용 (snake_case) */
export function isBillingOnlyOrderLine(line: {
  product_id?: string | null
}) {
  return !String(line.product_id || '').trim()
}

/** 추가작업 행 품목명 입력란 — 박스 안에 붙는 접미사 */
export function formatAdditionalWorkProductNameLabel(productName: string) {
  const base = String(productName || '').trim()
  if (!base) return ''
  if (base.includes('(추가 작업)')) return base
  return `${base} (추가 작업)`
}

/** 발주수량 집계 — 금액전용(추가작업)·BOM 파생 라인 제외 */
export function sumCommercialOrderQuantity(
  items: Array<{ productId?: string | null; quantity: number; derivedFromLineId?: string | null }>,
) {
  return items
    .filter(
      (item) => !isBillingOnlyOrderItem(item) && !String(item.derivedFromLineId || '').trim(),
    )
    .reduce((sum, item) => sum + Math.max(0, Math.floor(Number(item.quantity) || 0)), 0)
}

export function formatOrderDate(value: string | null | undefined) {
  if (!value) return ''
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : String(value)
}

export function todayYmdSeoul() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())
}

export function addDaysYmd(baseYmd: string, days: number) {
  const match = baseYmd.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return baseYmd
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  date.setDate(date.getDate() + days)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function normalizeOrderCategory(value: string | null | undefined): OrderCategory {
  const cat = String(value || '').trim()
  if (ORDER_CATEGORIES.includes(cat as OrderCategory)) return cat as OrderCategory
  if (cat === '확정') return '양산'
  return '양산'
}

export function parseOrderDateForSort(orderDate: string) {
  if (!orderDate) return 0
  const match = orderDate.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime()
  }
  const parsed = Date.parse(orderDate)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function sortOrderGroupsNewestFirst(groups: OrderListGroup[]) {
  return [...groups].sort((a, b) => {
    const dateDiff = parseOrderDateForSort(b.orderDate) - parseOrderDateForSort(a.orderDate)
    if (dateDiff !== 0) return dateDiff
    return b.createdAt.localeCompare(a.createdAt)
  })
}

export function mapOrderLineRecord(
  line: {
    id?: string
    product_id?: string | null
    product_code: string
    product_name: string
    quantity: number
    unit_price: number
    order_amount: number
    setup_cost?: number | null
    smd_unit_price?: number | null
    dip_unit_price?: number | null
    material_cost?: number | null
    process_type?: string | null
    delivery_date?: string | null
    derived_from_line_id?: string | null
    work_number?: string | null
  },
  fallbackDeliveryDate = '',
): OrderLineItem {
  const smd = Math.max(0, Math.round(Number(line.smd_unit_price) || 0))
  const dip = Math.max(0, Math.round(Number(line.dip_unit_price) || 0))
  const quantity = Number(line.quantity) || 0
  const setupCost = Math.max(0, Math.round(Number(line.setup_cost) || 0))
  const materialCost = Math.max(0, Math.round(Number(line.material_cost) || 0))
  const materialUnitPrice =
    quantity > 0 && materialCost > 0 ? Math.round(materialCost / quantity) : 0
  const unitPrice =
    smd + dip > 0 || setupCost > 0 || materialUnitPrice > 0
      ? computeOrderLineAmortizedUnitPrice({
          quantity,
          setupCost,
          smdUnitPrice: smd,
          dipUnitPrice: dip,
          materialUnitPrice,
        })
      : Math.max(0, Math.round(Number(line.unit_price) || 0))
  const processType =
    normalizeOrderProcessType(line.process_type) ||
    inferOrderProcessTypeFromPrices({ setupCost, smdUnitPrice: smd, dipUnitPrice: dip })
  return {
    lineId: line.id,
    productId: line.product_id || null,
    productCode: line.product_code || line.product_id || '',
    productName: line.product_name || '',
    quantity,
    unitPrice,
    orderAmount: Number(line.order_amount) || 0,
    setupCost,
    smdUnitPrice: resolveOrderLineSmdUnitPrice(smd, dip, Number(line.unit_price) || 0),
    dipUnitPrice: dip,
    materialCost,
    processType,
    deliveryDate: formatOrderDate(line.delivery_date) || fallbackDeliveryDate,
    derivedFromLineId: line.derived_from_line_id || null,
    workNumber: String(line.work_number || '').trim() || null,
  }
}

export function earliestDeliveryDate(dates: Array<string | null | undefined>) {
  const valid = dates
    .map((value) => formatOrderDate(value))
    .filter(Boolean)
    .sort()
  return valid[0] || ''
}

export function formatOrderDeliverySummary(order: Pick<OrderListGroup, 'deliveryDate' | 'items'>) {
  const dates = [
    ...new Set(
      order.items
        .map((item) => formatOrderDate(item.deliveryDate) || formatOrderDate(order.deliveryDate))
        .filter(Boolean),
    ),
  ].sort()
  if (!dates.length) return order.deliveryDate || '-'
  if (dates.length === 1) return dates[0]!
  return `${dates[0]} 외 ${dates.length - 1}`
}

export function mapOrderRecord(
  record: OrderRecord,
  options?: { includeDerivedLines?: boolean },
): OrderListGroup {
  const headerDeliveryDate = formatOrderDate(record.delivery_date)
  const lines = [...(record.order_lines || [])]
    .filter((line) => options?.includeDerivedLines || !line.derived_from_line_id)
    .sort((a, b) => a.line_seq - b.line_seq)
  const items = lines.map((line) => mapOrderLineRecord(line, headerDeliveryDate))
  return {
    orderId: record.id,
    orderNumber: record.id,
    orderDate: formatOrderDate(record.order_date),
    deliveryDate: earliestDeliveryDate(items.map((item) => item.deliveryDate)) || headerDeliveryDate,
    customer: record.customer || '',
    category: normalizeOrderCategory(record.category),
    currency: normalizeOrderCurrency(record.currency),
    note: record.note || '',
    customerPoNumber: record.customer_po_number || '',
    source: record.source || 'manual',
    sourceQuoteId: record.source_quote_id,
    paymentTerms: paymentTermSnapshotFromDbRow(record),
    createdBy: record.created_by ?? null,
    createdByName: String(record.created_by_name || '').trim(),
    createdAt: record.created_at,
    items,
    totalQuantity: sumCommercialOrderQuantity(items),
    totalAmount: items.reduce((sum, item) => sum + item.orderAmount, 0),
  }
}

export function groupOrdersFromRecords(
  records: OrderRecord[],
  options?: { includeDerivedLines?: boolean },
): OrderListGroup[] {
  return sortOrderGroupsNewestFirst(records.map((record) => mapOrderRecord(record, options)))
}

/** includeDerivedLines: true 조회 결과에서 derived 라인만 제거한 뷰 */
export function stripDerivedOrderLines(orders: OrderListGroup[]): OrderListGroup[] {
  return orders.map((order) => {
    const items = order.items.filter((item) => !String(item.derivedFromLineId || '').trim())
    return {
      ...order,
      items,
      totalQuantity: sumCommercialOrderQuantity(items),
      totalAmount: items.reduce((sum, item) => sum + item.orderAmount, 0),
    }
  })
}

export function formatProductSummary(group: OrderListGroup) {
  if (!group.items.length) return '-'
  const first = group.items[0]?.productName.trim() || '-'
  if (group.items.length === 1) return first
  return `${first} 외 ${group.items.length - 1}건`
}

export function formatProductCodeSummary(group: OrderListGroup) {
  if (!group.items.length) return '-'
  const first = group.items[0]?.productCode.trim() || '-'
  if (group.items.length === 1) return first
  return `${first} 외 ${group.items.length - 1}건`
}

export function computeLineAmount(quantity: number, unitPrice: number) {
  const qty = Math.max(0, Math.floor(Number(quantity) || 0))
  const price = Math.max(0, Math.round(Number(unitPrice) || 0))
  return qty * price
}

/** 발주 라인 단가 = SET-UP÷수량 + SMD + 후공정 + 자재(대당) */
export function computeOrderLineAmortizedUnitPrice(input: {
  quantity: number
  setupCost: number
  smdUnitPrice: number
  dipUnitPrice: number
  materialUnitPrice?: number
}) {
  const qty = Math.max(0, Math.floor(Number(input.quantity) || 0))
  const setup = Math.max(0, Math.round(Number(input.setupCost) || 0))
  const smd = Math.max(0, Math.round(Number(input.smdUnitPrice) || 0))
  const dip = Math.max(0, Math.round(Number(input.dipUnitPrice) || 0))
  const material = Math.max(0, Math.round(Number(input.materialUnitPrice) || 0))
  const setupPerUnit = qty > 0 ? Math.round(setup / qty) : 0
  return setupPerUnit + smd + dip + material
}

/** 발주 라인 자재비 총액 = 수량 × 자재(대당) */
export function computeOrderLineMaterialCost(quantity: number, materialUnitPrice: number) {
  return computeLineAmount(quantity, materialUnitPrice)
}

/** 발주 라인 금액 = 단가 × 수량 */
export function computeOrderLineBreakdownAmount(input: {
  quantity: number
  setupCost: number
  smdUnitPrice: number
  dipUnitPrice: number
  materialUnitPrice?: number
}) {
  const unitPrice = computeOrderLineAmortizedUnitPrice(input)
  return computeLineAmount(input.quantity, unitPrice)
}

/** 대당 가공 단가 (SMD + 후공정, SET-UP 제외) */
export function orderLinePerUnitPrice(smdUnitPrice: number, dipUnitPrice: number) {
  return Math.max(0, Math.round(Number(smdUnitPrice) || 0) + Math.round(Number(dipUnitPrice) || 0))
}

/**
 * SMD/후공정 breakdown이 있으면 SMD는 0이어도 유지.
 * 둘 다 0일 때만 레거시 unit_price를 SMD로 사용 (후공정만 있는 품목에서 이중합산 방지).
 */
export function resolveOrderLineSmdUnitPrice(
  smdUnitPrice: number,
  dipUnitPrice: number,
  legacyUnitPrice = 0,
) {
  const smd = Math.max(0, Math.round(Number(smdUnitPrice) || 0))
  const dip = Math.max(0, Math.round(Number(dipUnitPrice) || 0))
  if (smd > 0 || dip > 0) return smd
  return Math.max(0, Math.round(Number(legacyUnitPrice) || 0))
}

export function formatInternalCodeLabel(code: string) {
  const value = code.trim()
  if (!value) return '—'
  if (value.length <= 14) return value
  return `${value.slice(0, 8)}…${value.slice(-4)}`
}

/** 화면 표시용 발주번호 — 고객 PO 우선, 없으면 내부 발주ID */
export function displayOrderPoNumber(
  customerPoNumber: string | undefined | null,
  orderId: string | undefined | null,
) {
  return String(customerPoNumber || '').trim() || String(orderId || '').trim()
}

/** 작업번호 포맷 헬퍼 (레거시·표시용). 발주 저장 시 자동 채번에는 쓰지 않음. */
export function formatOrderWorkNumber(workNumberBase: string, workSeq: number) {
  const base = String(workNumberBase || '').trim()
  const seq = Math.max(1, Math.floor(Number(workSeq) || 0))
  if (!base) return ''
  return `${base}-${String(seq).padStart(2, '0')}`
}

/**
 * @deprecated 작업번호는 발주 모달에서 직접 입력. 미리보기 자동 채번은 사용하지 않음.
 */
export function previewOrderLineWorkNumbers(
  items: Array<{
    rowKey: string
    productId?: string | null
    isAdhoc?: boolean
    companionOfRowKey?: string | null
  }>,
  workNumberBase: string | null | undefined,
): Record<string, string> {
  const base = String(workNumberBase || '').trim()
  if (!base) return {}

  const result: Record<string, string> = {}
  let workSeq = 0
  for (const item of items) {
    if (item.isAdhoc || String(item.companionOfRowKey || '').trim()) continue
    if (!String(item.productId || '').trim()) continue
    workSeq += 1
    result[item.rowKey] = formatOrderWorkNumber(base, workSeq)
  }
  return result
}

/** 작업번호 끝 순번 파싱 (접두사 무관, `-NN` 형태) */
export function parseOrderWorkSeq(workNumber: string | null | undefined) {
  const value = String(workNumber || '').trim()
  const match = value.match(/-(\d+)$/)
  if (!match) return null
  return Number(match[1])
}

export function nextOrderWorkSeq(existingWorkNumbers: Array<string | null | undefined>) {
  let max = 0
  for (const value of existingWorkNumbers) {
    const seq = parseOrderWorkSeq(value)
    if (seq != null && seq > max) max = seq
  }
  return max + 1
}

export function filterOrdersForSearch(orders: OrderListGroup[], query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return orders
  return orders.filter((order) => {
    const haystack = [
      order.orderNumber,
      order.customerPoNumber,
      order.customer,
      order.category,
      order.orderDate,
      order.deliveryDate,
      order.note,
      ...order.items.flatMap((item) => [item.productCode, item.productName]),
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
}
