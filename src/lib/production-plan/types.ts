import type { MaterialInboundStatus } from '@/lib/materials/material-inbound-status'
import type { ItemProductionStd } from '@/lib/items/production-std'
import type { ProductPcbSideMode } from '@/lib/products/types'
import type { SmtLineCapacity, SmtOrderLinePoints } from './line-efficiency'

export type ProductionPlanScope = 'material' | 'smt' | 'post'

/** 표 입력 목록 필터 — 지금 배정 / 이번 달 확정 / 미완료 전체 */
export type ProductionPlanSheetFilter = 'actionable' | 'month' | 'all_pending'

export type ProductionPlanBoardStatus = 'waiting' | 'confirmed'

export type ProductionPlanPcbSide = 'SINGLE' | 'TOP' | 'BOT' | 'BOTH'

export type ProductionPlanBoardRow = {
  key: string
  scope: ProductionPlanScope
  orderId: string
  orderNumber: string
  /** 고객 발주번호(PO) — 화면 표시용 */
  customerPoNumber?: string
  customer: string
  deliveryDate: string
  daysUntilDelivery: number | null
  productId: string
  productName: string
  productCode: string
  productKindLabel: string
  /** 같은 보드 SMD·후공정 묶음 키 — 생산 화면에서 한 보드로 표시 */
  boardGroupKey?: string
  /** 발주 작업번호 — 보드 페어(접두) 규칙용 */
  workNumber?: string
  /** 품목 면모드 — 부하(Tech Time) 해석용 */
  pcbSideMode?: ProductPcbSideMode
  /** 반제품 종수·Tech Time — 부하 계산용 */
  productionStd?: ItemProductionStd
  /** SMT·자재: order_line_id / 후공정: assembly_group_id */
  targetId: string
  splitPcbSides: boolean
  orderQty: number
  producedQty: number
  /** SMT 양면 — 면별 누적 실적 */
  producedQtyTop?: number
  producedQtyBot?: number
  remainingQty: number
  /** 연결된 조립 그룹 누적 출하 수량 */
  shippedQty?: number
  /** SMT·자재 행 — 후공정 계획 대상 조립 그룹 id (후공정 없는 품목은 비어 있음) */
  postTargetId?: string
  materialReadyQty: number
  materialScheduledQty?: number
  /** 입고예정 병목일(YYYY-MM-DD) */
  materialExpectedReadyDate?: string
  materialShort: boolean
  /** (레거시) 자재 자동 계산 불가 — 수동 입고 사용 시 false */
  materialUnknown: boolean
  materialInboundStatus?: MaterialInboundStatus
  /** 후공정 행 — 같은 발주 SMD 계획 종료일 */
  smtPlannedEndDate?: string
  status: ProductionPlanBoardStatus
  confirmedAt: string
  confirmedByName: string
  plannedDate: string
  /** 계획 종료일 (없으면 plannedDate와 동일) */
  plannedEndDate?: string
  /** DB 호환용 — 통합 보드는 항상 confirmed로 저장 */
  planStatus?: 'draft' | 'confirmed'
  lineNo: number | null
  team: string
  pcbSide: ProductionPlanPcbSide
  plannedQuantity: number | null
  /** 이 계획 건에 매칭된 실적 수량 */
  planProducedQty?: number
  /** 확정된 계획 수량 합계 (분할 배정) */
  plannedTotalQty?: number
  /** 아직 계획되지 않은 수량 */
  unplannedQty?: number
  /** SMT 양면 — 면별 미계획(실적·계획 반영) */
  unplannedQtyTop?: number
  unplannedQtyBot?: number
  /** schedule=확정 일정, remainder=미계획 잔량 대기 */
  rowKind?: 'schedule' | 'remainder'
  /** smt/post 생산계획 테이블 id */
  planId?: string
  /** material 등 보드 테이블 id */
  boardItemId?: string
  /** 계획 메모 */
  note?: string
}

export type ConfirmProductionPlanScheduleInput = {
  scope: ProductionPlanScope
  orderId: string
  targetId: string
  plannedDate: string
  /** 미입력 시 plannedDate와 동일 */
  plannedEndDate?: string
  /** 미사용 — 저장 시 항상 confirmed */
  planStatus?: 'draft' | 'confirmed'
  plannedQuantity: number
  /** SMT */
  lineNo?: number
  pcbSide?: ProductionPlanPcbSide
  /** 후공정 */
  team?: string
  note?: string
  planId?: string
  boardItemId?: string
}

export type ProductionPlanBoardPageData = {
  rows: ProductionPlanBoardRow[]
  /** includeLineEfficiency 일 때만 — SMT 주문라인별 1대당 실장 점수 */
  smtPointsByOrderLine?: Record<string, SmtOrderLinePoints>
  /** includeLineEfficiency 일 때만 — 설비등록 라인별 사양 CPH */
  smtLineCapacities?: SmtLineCapacity[]
}

export type FetchProductionPlanBoardResult =
  | { ok: true; data: ProductionPlanBoardPageData }
  | { ok: false; reason: 'env' | 'query'; detail: string }

export const PRODUCTION_PLAN_SCOPE_LABELS: Record<ProductionPlanScope, string> = {
  material: '자재',
  smt: 'SMT',
  post: '후공정',
}

export const PRODUCTION_PLAN_STATUS_LABELS: Record<ProductionPlanBoardStatus, string> = {
  waiting: '대기',
  confirmed: '확정',
}
