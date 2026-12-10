import { describe, expect, it } from 'vitest'
import { aggregateInventoryMovements } from '@/lib/materials/inventory/utils'

describe('aggregateInventoryMovements', () => {
  it('입고·불출·잔량반납을 품목별로 나눈다', () => {
    const totals = aggregateInventoryMovements([
      { materialId: 'A', quantity: 100 },
      { materialId: 'A', quantity: 20 },
      { materialId: 'A', quantity: 30, outboundType: 'production' },
      { materialId: 'A', quantity: 5, outboundType: 'restock' },
      { materialId: 'B', quantity: 8, outboundType: 'scrap' },
    ])

    expect(totals.inboundByMaterialId.get('A')).toBe(120)
    expect(totals.issuedByMaterialId.get('A')).toBe(30)
    expect(totals.returnedByMaterialId.get('A')).toBe(5)
    expect(totals.issuedByMaterialId.get('B')).toBe(8)
    expect(totals.returnedByMaterialId.has('B')).toBe(false)
  })
})
