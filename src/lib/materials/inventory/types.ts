import type { Material } from '@/lib/materials/types'

export type MaterialInventoryRow = Material & {
  onHandQuantity: number
  expectedInboundQuantity: number
  /** MTO 소프트 예약 합 */
  reservedQuantity: number
  /** 미예약 가용 = max(0, onHand - safety(소모품) - reserved) */
  availableQuantity: number
  /** 입고 전표 수량 합 */
  inboundQuantity: number
  /** 생산·폐기·조정 불출 합 (잔량반납 제외) */
  issuedQuantity: number
  /** 잔량반납 합 */
  returnedQuantity: number
  /** 표시용 비고. 품목 마스터에 비고가 없으면 빈 문자열 */
  note: string
}

export type MaterialPurchaseOrderLineAggregateRecord = {
  material_id: string | null
  quantity: number
  inbound_quantity: number
  /** 라인 입고예정일 (없으면 null) */
  delivery_date?: string | null
}

export type PendingInboundAggregate = {
  pendingByMaterialId: Map<string, number>
  /** 미입고 잔량이 있는 라인 중 자재별 최만기 납기 (YYYY-MM-DD) */
  latestDeliveryDateByMaterialId: Map<string, string>
}

export const INVENTORY_FILTER_MODES = ['all', '도급', '사급'] as const
export type InventoryFilterMode = (typeof INVENTORY_FILTER_MODES)[number]
