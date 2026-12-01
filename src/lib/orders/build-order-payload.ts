import type { OrderItemForm } from './form-state'
import {
  findProductsByCode,
  findProductsByName,
  resolveOrderLineProduct,
  uniqueProductNames,
} from '@/lib/products/utils'
import type { Product } from '@/lib/products/types'
import { computeLineAmount, computeOrderLineAmortizedUnitPrice, computeOrderLineMaterialCost, isBillingOnlyOrderItem, orderLinePerUnitPrice } from './utils'

export function orderItemFormToModel(item: OrderItemForm) {
  const quantity = Math.max(0, Math.floor(Number(item.quantity) || 0))
  const setupCost = Math.max(0, Math.round(Number(item.setupCost) || 0))
  const smdUnitPrice = Math.max(0, Math.round(Number(item.smdUnitPrice) || 0))
  const dipUnitPrice = Math.max(0, Math.round(Number(item.dipUnitPrice) || 0))
  const materialUnitPrice = Math.max(0, Math.round(Number(item.materialUnitPrice) || 0))
  const productId = String(item.productId || '').trim()
  const isAdhoc = Boolean(item.isAdhoc) || isBillingOnlyOrderItem({ productId })
  const processType = item.processType || 'smt_post'
  const computedUnit =
    computeOrderLineAmortizedUnitPrice({
      quantity,
      setupCost,
      smdUnitPrice,
      dipUnitPrice,
      materialUnitPrice,
    }) || orderLinePerUnitPrice(smdUnitPrice, dipUnitPrice) + materialUnitPrice
  /** 화면 단가 우선 (수동 수정 반영). 비어 있으면 breakdown 합산 */
  const formUnit = Math.max(0, Math.round(Number(item.unitPrice) || 0))
  const unitPrice = isAdhoc ? formUnit : formUnit > 0 ? formUnit : computedUnit
  const materialCost = isAdhoc ? 0 : computeOrderLineMaterialCost(quantity, materialUnitPrice)
  const orderAmount = computeLineAmount(quantity, unitPrice)
  return {
    lineId: String(item.lineId || '').trim() || undefined,
    // 추가작업은 저장 시 product_id 를 비워 생산·조립·출하가능에서 제외 (금액 전용)
    productId: isAdhoc ? null : productId || null,
    productCode: String(item.productCode || '').trim(),
    productName: String(item.productName || '').trim(),
    quantity,
    unitPrice,
    setupCost: isAdhoc ? 0 : setupCost,
    smdUnitPrice: isAdhoc ? unitPrice : smdUnitPrice,
    dipUnitPrice: isAdhoc ? 0 : dipUnitPrice,
    materialCost: isAdhoc ? 0 : materialCost,
    processType: isAdhoc ? null : processType,
    orderAmount,
    deliveryDate: String(item.deliveryDate || '').trim(),
    workNumber: isAdhoc ? '' : String(item.workNumber || '').trim(),
    isAdhoc,
    /** 폼 선택용 id (추가작업 검증용, 저장하지 않음) */
    formProductId: productId || null,
  }
}

function matchRegisteredProduct(
  item: {
    productId: string | null
    productCode: string
    productName: string
  },
  products: Product[],
  customer: string,
  rowLabel: string,
) {
  const matched = resolveOrderLineProduct(products, customer, {
    productId: item.productId,
    productName: item.productName,
  })

  if (matched) return { ok: true as const, product: matched }

  if (item.productId) {
    return {
      ok: false as const,
      message: `${rowLabel} 연결된 품목을 찾을 수 없습니다. 목록에서 다시 선택하세요.`,
    }
  }

  const sameCodeProducts = findProductsByCode(products, item.productCode, customer)
  // 코드가 품목등록에 1개만 있으면 제품명이 달라도 연결 복구 (발주 스냅샷명 허용)
  if (sameCodeProducts.length === 1) {
    return { ok: true as const, product: sameCodeProducts[0]! }
  }

  const sameCodeNames = uniqueProductNames(sameCodeProducts)
  if (sameCodeNames.length > 1 && !item.productName) {
    return {
      ok: false as const,
      message: `${rowLabel} 같은 제품코드에 제품명이 ${sameCodeNames.length}개 있습니다. 드롭다운에서 제품명을 선택하세요.`,
    }
  }

  if (sameCodeProducts.length > 1) {
    const narrowed = sameCodeProducts.filter(
      (product) => product.productName === item.productName.trim(),
    )
    if (narrowed.length === 1) {
      return { ok: true as const, product: narrowed[0]! }
    }
    return {
      ok: false as const,
      message: `${rowLabel} 같은 제품코드에 버전이 여러 개 있습니다. 드롭다운에서 버전을 선택하세요.`,
    }
  }

  const sameNameVersions = findProductsByName(products, item.productName, customer)
  if (sameNameVersions.length > 1) {
    return {
      ok: false as const,
      message: `${rowLabel} 같은 제품명에 버전이 ${sameNameVersions.length}개 있습니다. 드롭다운에서 버전을 선택하세요.`,
    }
  }

  return {
    ok: false as const,
    message: `${rowLabel} 품목등록에 없는 제품입니다. 제품코드·제품명을 확인해 주세요.`,
  }
}

/** 신규 발주 — 제품 행에서 고객사를 추출한다. */
export function resolveOrderCustomerFromItems(items: OrderItemForm[], products: Product[]): string {
  for (const item of items) {
    if (item.isAdhoc) continue
    const productId = String(item.productId || '').trim()
    if (productId) {
      const byId = products.find((product) => product.isActive && product.id === productId)
      const customer = byId?.customer.trim()
      if (customer) return customer
    }
    const code = item.productCode.trim()
    if (code) {
      const matches = findProductsByCode(products, code, '')
      if (matches.length === 1) {
        const customer = matches[0]!.customer.trim()
        if (customer) return customer
      }
    }
  }
  return ''
}

export function validateOrderItems(
  items: OrderItemForm[],
  products: Product[],
  customer: string,
  headerDeliveryDate = '',
) {
  const parsed = items
    .map(orderItemFormToModel)
    .filter(
      (item) =>
        item.productName ||
        item.productCode ||
        item.quantity > 0 ||
        item.orderAmount > 0,
    )

  if (!parsed.length) {
    return { ok: false as const, message: '제품을 1개 이상 입력하세요.' }
  }

  const validated: Array<{
    lineId?: string
    productId: string | null
    productCode: string
    productName: string
    quantity: number
    unitPrice: number
    setupCost: number
    smdUnitPrice: number
    dipUnitPrice: number
    materialCost: number
    processType?: 'smt' | 'post' | 'smt_post' | null
    orderAmount: number
    deliveryDate: string
    workNumber: string
    isAdhoc: boolean
  }> = []

  for (let index = 0; index < parsed.length; index += 1) {
    const item = parsed[index]!
    const rowLabel = `${index + 1}행`
    if (!item.productCode) {
      return { ok: false as const, message: `${rowLabel} 제품코드를 입력하세요.` }
    }
    if (!item.productName) {
      return { ok: false as const, message: `${rowLabel} 제품명을 입력하세요.` }
    }
    if (item.quantity <= 0) {
      return { ok: false as const, message: `${rowLabel} 수량은 0보다 커야 합니다.` }
    }
    if (item.unitPrice < 0) {
      return { ok: false as const, message: `${rowLabel} 단가는 0 이상이어야 합니다.` }
    }

    const matched = matchRegisteredProduct(
      {
        productId: item.formProductId || item.productId,
        productCode: item.productCode,
        productName: item.productName,
      },
      products,
      customer,
      rowLabel,
    )

    // 품목등록에 없어도 코드·명·수량·단가만으로 발주 등록 가능 (생산 연동은 product_id 있을 때만)
    if (!matched.ok) {
      if (item.formProductId || item.productId) {
        return matched
      }
      validated.push({
        lineId: item.lineId,
        productId: null,
        productCode: item.productCode,
        productName: item.productName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        setupCost: 0,
        smdUnitPrice: item.unitPrice,
        dipUnitPrice: 0,
        materialCost: 0,
        processType: null,
        orderAmount: item.orderAmount,
        deliveryDate: headerDeliveryDate || item.deliveryDate,
        workNumber: '',
        isAdhoc: true,
      })
      continue
    }

    // 추가작업·신규 미등록 입력은 product_id 없이 저장.
    // 기존 라인(lineId)이 품목코드로 유일하게 매칭되면 연결을 복구한다.
    const shouldKeepAdhoc =
      item.isAdhoc && !(item.lineId && matched.product && !item.formProductId)

    if (shouldKeepAdhoc) {
      validated.push({
        lineId: item.lineId,
        productId: null,
        productCode: item.productCode || matched.product.productCode,
        productName: item.productName || matched.product.productName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        setupCost: 0,
        smdUnitPrice: item.unitPrice,
        dipUnitPrice: 0,
        materialCost: 0,
        processType: null,
        orderAmount: item.orderAmount,
        deliveryDate: headerDeliveryDate || item.deliveryDate,
        workNumber: '',
        isAdhoc: true,
      })
      continue
    }

    validated.push({
      lineId: item.lineId,
      productId: matched.product.id,
      // 발주 문서 스냅샷 — 화면에서 고친 코드·명을 그대로 저장 (품목 연결은 productId)
      productCode: item.productCode || matched.product.productCode,
      productName: item.productName || matched.product.productName,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      setupCost: item.setupCost,
      smdUnitPrice: item.smdUnitPrice,
      dipUnitPrice: item.dipUnitPrice,
      materialCost: item.materialCost,
      processType: item.processType || 'smt_post',
      orderAmount: item.orderAmount,
      deliveryDate: headerDeliveryDate || item.deliveryDate,
      workNumber: item.workNumber,
      isAdhoc: false,
    })
  }

  return { ok: true as const, items: validated }
}
