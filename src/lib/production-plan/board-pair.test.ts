import { describe, expect, it } from 'vitest'
import {
  productionPlanBoardLabel,
  sumProductionPlanBoardOrderQty,
} from '@/lib/production-plan/board-pair'
import type { ProductionPlanBoardRow } from '@/lib/production-plan/types'

function row(partial: Partial<ProductionPlanBoardRow>): ProductionPlanBoardRow {
  return {
    key: 'k',
    scope: 'smt',
    orderId: 'o1',
    orderNumber: 'ORD-1',
    customer: 'ACME',
    deliveryDate: '',
    daysUntilDelivery: null,
    productId: 'p1',
    productName: '보드',
    productCode: 'A',
    productKindLabel: '',
    targetId: 't1',
    splitPcbSides: false,
    orderQty: 0,
    producedQty: 0,
    remainingQty: 0,
    materialReadyQty: 0,
    materialShort: false,
    materialUnknown: false,
    status: 'waiting',
    confirmedAt: '',
    confirmedByName: '',
    plannedDate: '',
    lineNo: null,
    team: '',
    pcbSide: 'SINGLE',
    plannedQuantity: null,
    ...partial,
  }
}

describe('production-plan board-pair', () => {
  it('보드 묶음 키를 우선 표시한다', () => {
    expect(productionPlanBoardLabel({ boardGroupKey: 'MINI', workNumber: 'W-01' })).toBe('MINI')
    expect(productionPlanBoardLabel({ boardGroupKey: '', workNumber: 'W-01' })).toBe('W-01')
  })

  it('같은 보드 페어 수량을 이중집계하지 않는다', () => {
    const total = sumProductionPlanBoardOrderQty([
      row({ targetId: 'smd', orderQty: 100, boardGroupKey: 'MINI' }),
      row({ targetId: 'post', orderQty: 100, boardGroupKey: 'MINI', scope: 'post' }),
      row({ targetId: 'other', orderQty: 40, boardGroupKey: '' }),
    ])
    expect(total).toBe(140)
  })
})
