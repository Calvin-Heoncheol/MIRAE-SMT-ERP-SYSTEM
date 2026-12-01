import { describe, expect, it } from 'vitest'
import { defaultOrderItemForm } from '@/lib/orders/form-state'
import { validateOrderItems } from '@/lib/orders/build-order-payload'
import type { Product } from '@/lib/products/types'

const sampleProduct = {
  id: 'p1',
  customer: 'ACME',
  productCode: 'ABC-1',
  productName: '보드A',
  version: 'A',
  isActive: true,
  smdUnitPrice: 1000,
  dipUnitPrice: 0,
  setupUnitPrice: 0,
  materialUnitPrice: 0,
  defaultUnitPrice: 1000,
  processType: 'smt_post',
  materialCostLines: [],
  boardGroupKey: '',
} as unknown as Product

describe('validateOrderItems', () => {
  it('품목등록에 없는 제품도 코드·명·수량·단가로 저장할 수 있다', () => {
    const item = {
      ...defaultOrderItemForm(),
      productCode: 'FREE-01',
      productName: '수동입력 제품',
      quantity: '10',
      unitPrice: '2500',
      isAdhoc: true,
    }
    const result = validateOrderItems([item], [sampleProduct], 'ACME')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      productId: null,
      productCode: 'FREE-01',
      productName: '수동입력 제품',
      quantity: 10,
      unitPrice: 2500,
      isAdhoc: true,
    })
  })

  it('품목등록 제품은 기존처럼 product_id 로 연결된다', () => {
    const item = {
      ...defaultOrderItemForm(),
      productId: 'p1',
      productCode: 'ABC-1',
      productName: '보드A',
      quantity: '5',
      unitPrice: '1000',
      smdUnitPrice: '1000',
    }
    const result = validateOrderItems([item], [sampleProduct], 'ACME')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]).toMatchObject({
      productId: 'p1',
      productCode: 'ABC-1',
      isAdhoc: false,
    })
  })

  it('연결된 품목의 제품명만 바꿔도 저장할 수 있다', () => {
    const item = {
      ...defaultOrderItemForm(),
      productId: 'p1',
      productCode: 'ABC-1',
      productName: '고객문서용 이름',
      quantity: '5',
      unitPrice: '1000',
      smdUnitPrice: '1000',
    }
    const result = validateOrderItems([item], [sampleProduct], 'ACME')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]).toMatchObject({
      productId: 'p1',
      productCode: 'ABC-1',
      productName: '고객문서용 이름',
      isAdhoc: false,
    })
  })

  it('기존 라인에서 품목 연결이 끊겼어도 코드로 복구한다', () => {
    const item = {
      ...defaultOrderItemForm(),
      lineId: 'line-1',
      productId: '',
      productCode: 'ABC-1',
      productName: '고객문서용 이름',
      quantity: '5',
      unitPrice: '1000',
      isAdhoc: true,
    }
    const result = validateOrderItems([item], [sampleProduct], 'ACME')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]).toMatchObject({
      productId: 'p1',
      productName: '고객문서용 이름',
      isAdhoc: false,
    })
  })

  it('신규 미등록 입력은 같은 코드가 있어도 청구전용으로 둔다', () => {
    const item = {
      ...defaultOrderItemForm(),
      productId: '',
      productCode: 'ABC-1',
      productName: '다른이름',
      quantity: '3',
      unitPrice: '900',
      isAdhoc: true,
    }
    const result = validateOrderItems([item], [sampleProduct], 'ACME')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.items[0]).toMatchObject({
      productId: null,
      productName: '다른이름',
      isAdhoc: true,
    })
  })
})
