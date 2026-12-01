import type { OrderCurrency } from './types'
import {
  inferOrderProcessTypeFromPrices,
  normalizeOrderProcessType,
  type OrderProcessType,
} from './process-scope'
import { isBillingOnlyOrderItem, computeOrderLineAmortizedUnitPrice, resolveOrderLineSmdUnitPrice } from './utils'
import type { Product } from '@/lib/products/types'

let orderItemRowKeyCounter = 0

export function createOrderItemRowKey() {
  orderItemRowKeyCounter += 1
  return `order-item-${Date.now()}-${orderItemRowKeyCounter}`
}

export type OrderItemForm = {
  /** React key·행 연결용 (저장하지 않음) */
  rowKey: string
  /** DB order_lines.id — 수정 시 라인 유지용 (신규 행은 빈 문자열) */
  lineId?: string
  productId: string
  productCode: string
  productName: string
  quantity: string | number
  /** 단가 = SET-UP÷수량 + SMD + 후공정 + 자재(대당) */
  unitPrice: string | number
  setupCost: string | number
  smdUnitPrice: string | number
  dipUnitPrice: string | number
  /** 자재 대당 단가 (품목 마스터) */
  materialUnitPrice: string | number
  /** 자재비 총액 = 수량 × materialUnitPrice */
  materialCost: string | number
  /** 이번 작업 공정 범위 */
  processType: OrderProcessType
  /** 제품(라인)별 납기일 YYYY-MM-DD */
  deliveryDate: string
  /** 작업번호 — 사용자가 직접 입력 (자동 채번 없음) */
  workNumber?: string
  /** 추가 작업(금액 전용) — 품목등록 필수, 저장 시 product_id 는 비움 */
  isAdhoc?: boolean
  /** 품목 추가비용 자동 행 — 부모 제품 행 rowKey */
  companionOfRowKey?: string
  /** 단가 출처 견적 (UI용, 저장하지 않음) */
  quoteId?: string
}

export type OrderFormState = {
  orderCode: string
  orderDate: string
  /** 공통 납기일 — 제품 행에 일괄 반영용 */
  deliveryDate: string
  customer: string
  category: '양산' | '샘플' | '자재'
  /** 표시 통화 — 기본 KRW */
  currency: OrderCurrency
  note: string
  /** 발주번호(고객 PO/NO) */
  customerPoNumber: string
}

export function defaultOrderItemForm(deliveryDate = ''): OrderItemForm {
  return {
    rowKey: createOrderItemRowKey(),
    lineId: '',
    productId: '',
    productCode: '',
    productName: '',
    quantity: '0',
    unitPrice: '0',
    setupCost: '0',
    smdUnitPrice: '0',
    dipUnitPrice: '0',
    materialUnitPrice: '0',
    materialCost: '0',
    processType: 'smt_post',
    deliveryDate,
    workNumber: '',
    isAdhoc: false,
    quoteId: '',
  }
}

export function defaultAdhocOrderItemForm(deliveryDate = ''): OrderItemForm {
  return {
    rowKey: createOrderItemRowKey(),
    lineId: '',
    productId: '',
    productCode: '',
    productName: '',
    quantity: '1',
    unitPrice: '0',
    setupCost: '0',
    smdUnitPrice: '0',
    dipUnitPrice: '0',
    materialUnitPrice: '0',
    materialCost: '0',
    processType: 'smt_post',
    deliveryDate,
    workNumber: '',
    isAdhoc: true,
    quoteId: '',
  }
}

export function orderItemsFromDetail(
  items: {
    lineId?: string
    productId?: string | null
    productCode: string
    productName: string
    quantity: number
    unitPrice: number
    setupCost?: number
    smdUnitPrice?: number
    dipUnitPrice?: number
    materialCost?: number
    processType?: string | null
    deliveryDate?: string
    workNumber?: string | null
  }[],
  fallbackDeliveryDate = '',
  options?: { quoteId?: string },
) {
  if (!items.length) return [defaultOrderItemForm(fallbackDeliveryDate)]
  return items.map((item) => {
    const smd = Math.max(0, Math.round(Number(item.smdUnitPrice) || 0))
    const dip = Math.max(0, Math.round(Number(item.dipUnitPrice) || 0))
    const setupCost = Math.max(0, Math.round(Number(item.setupCost) || 0))
    const quantity = Math.max(0, Math.floor(Number(item.quantity) || 0))
    const materialCost = Math.max(0, Math.round(Number(item.materialCost) || 0))
    const materialUnitPrice =
      quantity > 0 && materialCost > 0 ? Math.round(materialCost / quantity) : 0
    const unit =
      smd + dip > 0 || setupCost > 0 || materialUnitPrice > 0
        ? computeOrderLineAmortizedUnitPrice({
            quantity,
            setupCost,
            smdUnitPrice: smd,
            dipUnitPrice: dip,
            materialUnitPrice,
          })
        : Math.max(0, Math.round(Number(item.unitPrice) || 0))
    const processType =
      normalizeOrderProcessType(item.processType) ||
      inferOrderProcessTypeFromPrices({ setupCost, smdUnitPrice: smd, dipUnitPrice: dip })
    return {
      rowKey: createOrderItemRowKey(),
      lineId: String(item.lineId || '').trim(),
      productId: item.productId || '',
      productCode: item.productCode || '',
      productName: item.productName || '',
      quantity: String(item.quantity || 0),
      unitPrice: String(unit),
      setupCost: String(setupCost),
      smdUnitPrice: String(resolveOrderLineSmdUnitPrice(smd, dip, Number(item.unitPrice) || 0)),
      dipUnitPrice: String(dip),
      materialUnitPrice: String(materialUnitPrice),
      materialCost: String(materialCost),
      processType,
      deliveryDate: String(item.deliveryDate || fallbackDeliveryDate || '').trim(),
      workNumber: String(item.workNumber || '').trim(),
      isAdhoc: isBillingOnlyOrderItem(item),
      quoteId: options?.quoteId || '',
    }
  })
}

/**
 * 수정 모달 — 추가작업(companion) 행 연결만 복원.
 * 청구 전용(product_id 없음) 행에 코드로 productId 를 다시 붙이지 않는다.
 * (잘못 붙이면 제품명 스냅샷 검증/저장이 막힐 수 있음)
 */
export function hydrateOrderItemsFromDetail(
  items: OrderItemForm[],
  _products: Product[],
  _customer: string,
): OrderItemForm[] {
  let parentKey = ''
  let parentCode = ''
  let parentProductId = ''
  let parentProductName = ''

  return items.map((item) => {
    if (!item.isAdhoc) {
      parentKey = item.rowKey
      parentCode = item.productCode.trim()
      parentProductId = item.productId.trim()
      parentProductName = item.productName.trim()
      return item
    }

    const sameCode = Boolean(parentKey && parentCode && item.productCode.trim() === parentCode)
    if (!sameCode) {
      parentKey = ''
      parentCode = ''
      parentProductId = ''
      parentProductName = ''
      return item
    }

    return {
      ...item,
      companionOfRowKey: parentKey,
      // companion 표시용 — DB product_id 가 없을 때만 부모 id 를 폼에만 붙임
      ...(item.productId.trim()
        ? {}
        : parentProductId
          ? { productId: parentProductId }
          : {}),
      ...(parentProductName && !item.productName.trim()
        ? { productName: parentProductName }
        : {}),
    }
  })
}
