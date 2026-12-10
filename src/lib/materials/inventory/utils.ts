import type { Material } from '@/lib/materials/types'
import { safetyStockForAtp } from '@/lib/materials/atp'
import { computePurchaseOrderRemainingQuantity } from '@/lib/materials/purchase-orders/utils'
import type {
  InventoryFilterMode,
  MaterialInventoryRow,
  MaterialPurchaseOrderLineAggregateRecord,
  PendingInboundAggregate,
} from './types'

export function computePendingInboundQuantity(quantity: number, inboundQuantity: number) {
  return computePurchaseOrderRemainingQuantity(quantity, inboundQuantity)
}

function normalizeDeliveryYmd(value: string | null | undefined) {
  if (!value) return null
  const match = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

export function aggregatePendingInboundByMaterialId(
  lines: MaterialPurchaseOrderLineAggregateRecord[],
): PendingInboundAggregate {
  const pendingByMaterialId = new Map<string, number>()
  const latestDeliveryDateByMaterialId = new Map<string, string>()

  for (const line of lines) {
    const materialId = line.material_id?.trim()
    if (!materialId) continue

    const pending = computePendingInboundQuantity(line.quantity, line.inbound_quantity)
    if (pending <= 0) continue

    pendingByMaterialId.set(materialId, (pendingByMaterialId.get(materialId) ?? 0) + pending)

    const deliveryDate = normalizeDeliveryYmd(line.delivery_date)
    if (!deliveryDate) continue
    const prev = latestDeliveryDateByMaterialId.get(materialId)
    if (!prev || deliveryDate > prev) {
      latestDeliveryDateByMaterialId.set(materialId, deliveryDate)
    }
  }

  return { pendingByMaterialId, latestDeliveryDateByMaterialId }
}

export type InventoryMovementLine = {
  materialId: string
  quantity: number
  /** 불출만. restock=잔량반납, 그 외=불출 */
  outboundType?: string | null
}

/** 입고·불출·잔량반납을 품목별로 합산 */
export function aggregateInventoryMovements(lines: InventoryMovementLine[]) {
  const inboundByMaterialId = new Map<string, number>()
  const issuedByMaterialId = new Map<string, number>()
  const returnedByMaterialId = new Map<string, number>()

  for (const line of lines) {
    const materialId = line.materialId.trim()
    const quantity = Math.max(0, Math.floor(Number(line.quantity) || 0))
    if (!materialId || quantity <= 0) continue

    if (line.outboundType == null) {
      inboundByMaterialId.set(materialId, (inboundByMaterialId.get(materialId) ?? 0) + quantity)
      continue
    }

    const target =
      line.outboundType === 'restock' ? returnedByMaterialId : issuedByMaterialId
    target.set(materialId, (target.get(materialId) ?? 0) + quantity)
  }

  return { inboundByMaterialId, issuedByMaterialId, returnedByMaterialId }
}

export function mergeMaterialInventoryRows(
  materials: Material[],
  pendingByMaterialId: Map<string, number>,
  onHandByMaterialId: Map<string, number>,
  reservedByMaterialId?: Map<string, number>,
  movements?: {
    inboundByMaterialId: Map<string, number>
    issuedByMaterialId: Map<string, number>
    returnedByMaterialId: Map<string, number>
  },
): MaterialInventoryRow[] {
  return materials.map((material) => {
    const onHandQuantity = onHandByMaterialId.get(material.id) ?? 0
    const reservedQuantity = Math.max(0, reservedByMaterialId?.get(material.id) ?? 0)
    const safety = safetyStockForAtp(material)
    const availableQuantity = Math.max(0, onHandQuantity - safety - reservedQuantity)
    return {
      ...material,
      onHandQuantity,
      expectedInboundQuantity: pendingByMaterialId.get(material.id) ?? 0,
      reservedQuantity,
      availableQuantity,
      inboundQuantity: movements?.inboundByMaterialId.get(material.id) ?? 0,
      issuedQuantity: movements?.issuedByMaterialId.get(material.id) ?? 0,
      returnedQuantity: movements?.returnedByMaterialId.get(material.id) ?? 0,
      note: '',
    }
  })
}

export function inventoryCustomerLabel(row: MaterialInventoryRow) {
  const customer = row.customer.trim()
  if (customer) return customer
  if (row.supplyType === '사급') return row.supplier.trim()
  return ''
}

export function matchesInventoryQuery(row: MaterialInventoryRow, query: string) {
  if (!query) return true

  const haystack = [
    row.id,
    row.baseCode,
    row.materialName,
    inventoryCustomerLabel(row),
    row.specification,
    row.package,
    row.type,
    row.mpn,
    ...row.alternateMpns,
    row.supplyType,
    row.supplier,
  ]
    .join(' ')
    .toLowerCase()

  return haystack.includes(query)
}

export function matchesInventoryFilter(row: MaterialInventoryRow, mode: InventoryFilterMode) {
  if (mode === '도급') return row.supplyType === '도급'
  if (mode === '사급') return row.supplyType === '사급'
  return true
}

export function matchesInventoryCustomer(row: MaterialInventoryRow, customer: string) {
  const selected = customer.trim()
  if (!selected) return true
  return inventoryCustomerLabel(row) === selected
}

export function listInventoryCustomers(rows: MaterialInventoryRow[]) {
  const names = new Set<string>()
  for (const row of rows) {
    const name = inventoryCustomerLabel(row)
    if (name) names.add(name)
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b, 'ko'))
}

export function formatInventoryQuantity(value: number) {
  return value.toLocaleString('ko-KR')
}

export function summarizeInventoryRows(rows: MaterialInventoryRow[]) {
  return {
    total: rows.length,
    contractCount: rows.filter((row) => row.supplyType === '도급').length,
    consignedCount: rows.filter((row) => row.supplyType === '사급').length,
    expectedInboundCount: rows.filter((row) => row.expectedInboundQuantity > 0).length,
    negativeCount: rows.filter((row) => row.onHandQuantity < 0).length,
  }
}
