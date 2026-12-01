import { normalizeBoardGroupKey, sumBoardQuantitiesWithoutDoubleCount } from '@/lib/items/board-group'
import type { ProductionPlanBoardRow } from '@/lib/production-plan/types'

/** 생산계획 행의 보드 표시 라벨 (묶음 키 우선, 없으면 작업번호) */
export function productionPlanBoardLabel(row: Pick<ProductionPlanBoardRow, 'boardGroupKey' | 'workNumber'>) {
  const boardKey = normalizeBoardGroupKey(row.boardGroupKey)
  if (boardKey) return boardKey
  const work = String(row.workNumber || '').trim()
  return work || ''
}

/**
 * 보드 단위 목표 수량 합 — SMD/후공정 페어를 합치지 않고 max로 본다.
 * 생산 현황·요약 집계에 사용.
 */
export function sumProductionPlanBoardOrderQty(rows: ProductionPlanBoardRow[]) {
  return sumBoardQuantitiesWithoutDoubleCount(
    rows.map((row) => ({
      orderQty: row.orderQty,
      boardGroupKey: row.boardGroupKey,
      workNumber: row.workNumber,
      customer: row.customer,
      orderId: row.orderId,
      targetId: row.targetId,
    })),
  )
}
