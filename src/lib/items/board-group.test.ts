import { describe, expect, it } from 'vitest'
import {
  boardGroupKeyEquals,
  boardGroupProcessHint,
  groupByBoardGroupKey,
  normalizeBoardGroupKey,
  resolveBoardPairKey,
  sumBoardQuantitiesWithoutDoubleCount,
  workNumberBoardPrefix,
  workNumbersShareBoardPrefix,
} from '@/lib/items/board-group'

describe('board-group', () => {
  it('키를 정규화한다', () => {
    expect(normalizeBoardGroupKey('  MINI  BOARD  ')).toBe('MINI BOARD')
    expect(normalizeBoardGroupKey('')).toBe('')
  })

  it('같은 키를 비교한다', () => {
    expect(boardGroupKeyEquals('MINI', 'MINI')).toBe(true)
    expect(boardGroupKeyEquals('MINI', 'OTHER')).toBe(false)
    expect(boardGroupKeyEquals('', 'MINI')).toBe(false)
  })

  it('고객·키로 품목을 묶는다', () => {
    const grouped = groupByBoardGroupKey([
      { boardGroupKey: 'BOARD-A', customerName: 'ACME', id: '1' },
      { boardGroupKey: 'BOARD-A', customerName: 'ACME', id: '2' },
      { boardGroupKey: 'BOARD-B', customerName: 'ACME', id: '3' },
      { boardGroupKey: '', customerName: 'ACME', id: '4' },
    ])
    expect(grouped.get('ACME::BOARD-A')).toHaveLength(2)
    expect(grouped.get('ACME::BOARD-B')).toHaveLength(1)
    expect(grouped.has('ACME::')).toBe(false)
  })

  it('작업번호 접두로 페어를 찾는다', () => {
    expect(workNumberBoardPrefix('WO-2501-01')).toBe('WO-2501')
    expect(workNumberBoardPrefix('WO-2501')).toBe('WO-2501')
    expect(workNumbersShareBoardPrefix('WO-2501-01', 'WO-2501-02')).toBe(true)
    expect(workNumbersShareBoardPrefix('WO-2501-01', 'WO-9999-01')).toBe(false)
  })

  it('보드 묶음·작업번호 페어는 수량을 이중집계하지 않는다', () => {
    expect(
      sumBoardQuantitiesWithoutDoubleCount([
        { orderQty: 100, boardGroupKey: 'MINI', customer: 'ACME', orderId: 'o1' },
        { orderQty: 100, boardGroupKey: 'MINI', customer: 'ACME', orderId: 'o1' },
        { orderQty: 50, boardGroupKey: '', customer: 'ACME', orderId: 'o1' },
      ]),
    ).toBe(150)

    expect(
      sumBoardQuantitiesWithoutDoubleCount([
        { quantity: 80, workNumber: 'JOB-01', customer: 'ACME', orderId: 'o2' },
        { quantity: 80, workNumber: 'JOB-02', customer: 'ACME', orderId: 'o2' },
      ]),
    ).toBe(80)
  })

  it('보드 키 페어 키를 만든다', () => {
    expect(
      resolveBoardPairKey({
        boardGroupKey: 'MINI',
        customer: 'ACME',
        orderId: 'o1',
      }),
    ).toBe('board:ACME:o1:MINI')
    expect(resolveBoardPairKey({ workNumber: 'A-01', customer: 'ACME' })).toContain('work:')
    expect(resolveBoardPairKey({})).toBe('')
  })

  it('SMD+후공정 단품에는 페어 모델 힌트를 준다', () => {
    expect(boardGroupProcessHint('smt_post')).toContain('SMD용·후공정용')
    expect(boardGroupProcessHint('smt')).toBe('')
  })
})
