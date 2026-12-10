import type { OrderAssemblyGroup } from '@/lib/assembly/types'
import type { OrderListGroup } from '@/lib/orders/types'
import { addDaysYmd, displayOrderPoNumber, isBillingOnlyOrderItem } from '@/lib/orders/utils'
import {
  addMonthsYmd,
  getMonthStartYmd,
  MONTH_WEEKDAY_LABELS,
} from '@/lib/production-plan/calendar'
import { parseYmdToLocalDate } from '@/lib/smt/plan/utils'
import { matchesDateRange, type DateRangeFilterValue } from '@/lib/ui/date-range'

/** 출하 1건 (차수) */
export type ShipmentRoundEntry = {
  id: string
  /** 거래명세서 묶음번호 */
  shipmentId: string
  recordDate: string
  quantity: number
  round: number
}

/** 출하현황 — 발주서 제품(라인) 1줄 */
export type ShipmentStatusRow = {
  key: string
  orderId: string
  assemblyGroupId: string
  orderDate: string
  deliveryDate: string
  /** 고객 PO 우선, 없으면 내부 발주ID */
  poNumber: string
  customer: string
  productName: string
  productCode: string
  orderQuantity: number
  shippedQuantity: number
  /** 출하일 오름차순 — 1차, 2차… */
  shipments: ShipmentRoundEntry[]
}

export type ShipmentRecordInput = Omit<ShipmentRoundEntry, 'round'> & {
  assemblyGroupId: string
  createdAt: string
}

export function groupShipmentRoundsByAssemblyGroup(records: ShipmentRecordInput[]) {
  const sorted = [...records].sort(
    (a, b) => a.recordDate.localeCompare(b.recordDate) || a.createdAt.localeCompare(b.createdAt),
  )
  const map = new Map<string, ShipmentRoundEntry[]>()
  for (const record of sorted) {
    if (!record.assemblyGroupId || record.quantity <= 0) continue
    const list = map.get(record.assemblyGroupId) ?? []
    list.push({
      id: record.id,
      shipmentId: record.shipmentId,
      recordDate: record.recordDate,
      quantity: record.quantity,
      round: list.length + 1,
    })
    map.set(record.assemblyGroupId, list)
  }
  return map
}

export type ShipmentStatusBucket = 'pending' | 'partial' | 'done'

export type ShipmentStatusFilter = 'open' | ShipmentStatusBucket | 'all'

export function classifyShipmentStatusRow(row: ShipmentStatusRow): ShipmentStatusBucket {
  if (row.orderQuantity > 0 && row.shippedQuantity >= row.orderQuantity) return 'done'
  if (row.shippedQuantity > 0) return 'partial'
  return 'pending'
}

export function matchesShipmentStatusFilter(row: ShipmentStatusRow, filter: ShipmentStatusFilter) {
  if (filter === 'all') return true
  const bucket = classifyShipmentStatusRow(row)
  if (filter === 'open') return bucket !== 'done'
  return bucket === filter
}

export function buildShipmentStatusRows(
  orders: OrderListGroup[],
  assemblyGroups: OrderAssemblyGroup[],
  deliveryCounts: Record<string, number>,
  roundsByAssemblyGroupId: Map<string, ShipmentRoundEntry[]> = new Map(),
): ShipmentStatusRow[] {
  const groupsByOrderId = new Map<string, OrderAssemblyGroup[]>()
  for (const group of assemblyGroups) {
    const list = groupsByOrderId.get(group.orderId) ?? []
    list.push(group)
    groupsByOrderId.set(group.orderId, list)
  }

  const rows: ShipmentStatusRow[] = []

  for (const order of orders) {
    const byParentProductId = new Map<string, OrderAssemblyGroup>()
    const byChildLineId = new Map<string, OrderAssemblyGroup>()
    for (const group of groupsByOrderId.get(order.orderId) ?? []) {
      byParentProductId.set(group.parentProductId, group)
      for (const line of group.lines) byChildLineId.set(line.orderLineId, group)
    }

    order.items.forEach((item, index) => {
      if (isBillingOnlyOrderItem(item)) return
      if (String(item.derivedFromLineId || '').trim()) return

      const productId = String(item.productId || '').trim()
      const lineId = String(item.lineId || '').trim()
      const group = byParentProductId.get(productId) ?? (lineId ? byChildLineId.get(lineId) : undefined)
      const shipped = group ? Math.max(0, Math.floor(Number(deliveryCounts[group.id]) || 0)) : 0

      rows.push({
        key: `${order.orderId}:${lineId || index}`,
        orderId: order.orderId,
        assemblyGroupId: group?.id ?? '',
        orderDate: order.orderDate,
        deliveryDate: String(item.deliveryDate || '').trim() || order.deliveryDate,
        poNumber: displayOrderPoNumber(order.customerPoNumber, order.orderId),
        customer: order.customer,
        productName: item.productName,
        productCode: item.productCode,
        orderQuantity: Math.max(0, Math.floor(Number(item.quantity) || 0)),
        shippedQuantity: shipped,
        shipments: group ? (roundsByAssemblyGroupId.get(group.id) ?? []) : [],
      })
    })
  }

  return rows.sort(
    (a, b) =>
      b.orderDate.localeCompare(a.orderDate) ||
      b.poNumber.localeCompare(a.poNumber) ||
      a.productName.localeCompare(b.productName),
  )
}

export function matchesShipmentStatusSearch(row: ShipmentStatusRow, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const shipmentIds = row.shipments.map((shipment) => shipment.shipmentId)
  return [row.poNumber, row.orderId, row.customer, row.productName, row.productCode, ...shipmentIds]
    .join(' ')
    .toLowerCase()
    .includes(q)
}

export function filterShipmentStatusRowsByDate(rows: ShipmentStatusRow[], range: DateRangeFilterValue) {
  return rows.filter((row) => matchesDateRange(row.deliveryDate, range))
}

export type ShipmentDailyColumn = {
  ymd: string
  day: number
  weekdayIndex: number
  weekdayLabel: string
}

/** 선택한 월의 일자 열 (01일~말일) */
export function getShipmentDailyColumns(monthStartYmd: string): ShipmentDailyColumn[] {
  const start = getMonthStartYmd(monthStartYmd)
  const columns: ShipmentDailyColumn[] = []
  let ymd = start
  const monthKey = start.slice(0, 7)

  while (ymd.startsWith(monthKey)) {
    const date = parseYmdToLocalDate(ymd)
    const weekdayIndex = Number.isNaN(date.getTime()) ? 0 : date.getDay()
    columns.push({
      ymd,
      day: Number.isNaN(date.getTime()) ? Number(ymd.slice(8, 10)) : date.getDate(),
      weekdayIndex,
      weekdayLabel: MONTH_WEEKDAY_LABELS[weekdayIndex] ?? '',
    })
    ymd = addDaysYmd(ymd, 1)
  }

  return columns
}

export function getShipmentMonthRange(monthStartYmd: string) {
  const start = getMonthStartYmd(monthStartYmd)
  const next = addMonthsYmd(start, 1)
  const end = addDaysYmd(next, -1)
  return { start, end }
}

export function remainingShipmentQuantity(row: ShipmentStatusRow) {
  return Math.max(0, row.orderQuantity - row.shippedQuantity)
}

/** 일자별 출하 수량 합계 */
export function sumShipmentsByDate(row: ShipmentStatusRow) {
  const byDate: Record<string, number> = {}
  for (const shipment of row.shipments) {
    const date = String(shipment.recordDate || '').slice(0, 10)
    if (!date) continue
    byDate[date] = (byDate[date] ?? 0) + shipment.quantity
  }
  return byDate
}

/** 상태 필터만 (월 조건 없음) — 검색 시 사용 */
export function matchesShipmentStatusBucket(row: ShipmentStatusRow, filter: ShipmentStatusFilter) {
  if (filter === 'all') return true
  const bucket = classifyShipmentStatusRow(row)
  if (filter === 'open') return bucket !== 'done'
  return bucket === filter
}

/**
 * 출하일보 월 표시 규칙
 * - 진행중/미출하/부분출하: 잔여가 있는 발주 (해당 월 출하 없어도 표시)
 * - 출하완료: 해당 월에 출하 기록이 있는 완료 건만
 * - 전체: 진행중 + 해당 월 출하가 있는 완료 건
 */
export function matchesShipmentDailyMonth(
  row: ShipmentStatusRow,
  monthStartYmd: string,
  filter: ShipmentStatusFilter,
) {
  const { start, end } = getShipmentMonthRange(monthStartYmd)
  const hasMonthShip = row.shipments.some((shipment) => {
    const date = String(shipment.recordDate || '').slice(0, 10)
    return date >= start && date <= end
  })
  const bucket = classifyShipmentStatusRow(row)

  if (filter === 'pending') return bucket === 'pending'
  if (filter === 'partial') return bucket === 'partial'
  if (filter === 'done') return bucket === 'done' && hasMonthShip
  if (filter === 'open') return bucket !== 'done'
  return bucket !== 'done' || hasMonthShip
}

export type ShipmentMonthHit = {
  monthStart: string
  quantity: number
}

/** 검색 결과 행들의 출하월·해당 월 수량 (최신월 우선) */
export function collectShipmentMonthHits(rows: ShipmentStatusRow[]): ShipmentMonthHit[] {
  const byMonth = new Map<string, number>()
  for (const row of rows) {
    for (const shipment of row.shipments) {
      const date = String(shipment.recordDate || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
      const monthStart = getMonthStartYmd(date)
      byMonth.set(monthStart, (byMonth.get(monthStart) ?? 0) + shipment.quantity)
    }
  }
  return [...byMonth.entries()]
    .map(([monthStart, quantity]) => ({ monthStart, quantity }))
    .sort((a, b) => b.monthStart.localeCompare(a.monthStart))
}

export function rowHasShipmentInMonth(row: ShipmentStatusRow, monthStartYmd: string) {
  const { start, end } = getShipmentMonthRange(monthStartYmd)
  return row.shipments.some((shipment) => {
    const date = String(shipment.recordDate || '').slice(0, 10)
    return date >= start && date <= end
  })
}
