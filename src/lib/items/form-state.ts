import type { MaterialCostLine } from './material-cost-lines'
import { sumMaterialCostLines } from './material-cost-lines'
import {
  EMPTY_ITEM_PRODUCTION_STD,
  normalizeItemProductionStd,
  type ItemProductionStd,
} from './production-std'
import type {
  Item,
  ItemPayload,
  ItemCategory,
  ItemProcessType,
  UpdateItemPayload,
} from './types'
import {
  isProductItemCategory,
  isRawMaterialItemCategory,
  isSemiFinishedItemCategory,
  deriveItemProcessType,
} from './types'
import { normalizeBoardGroupKey } from './board-group'
import { EMPTY_SMT_QUOTE_PARTS } from './smt-quote-parts'
import { normalizeItemCategory, normalizeAlternateMpns } from './utils'
import {
  normalizeVersionLabel,
  parseItemVersionCode,
  resolveItemBaseAndVersion,
  versionToFormValue,
} from './version-code'

export type ItemFormState = {
  /** 표시용 품목코드 (버전 제외). 내부 PK(MR-00001)와는 별개 */
  id: string
  name: string
  version: string
  itemCategory: ItemCategory | ''
  specification: string
  package: string
  mpn: string
  alternateMpns: string[]
  customerId: string
  customerName: string
  processType: ItemProcessType
  materialType: Item['materialType']
  supplyType: Item['supplyType']
  supplier: string
  pcbSideMode: Item['pcbSideMode']
  unitPrice: number
  setupUnitPrice: number
  smdUnitPrice: number
  dipUnitPrice: number
  materialUnitPrice: number
  /** @deprecated 자재비는 materialUnitPrice 단일 금액만 사용. 저장 시 항상 [] */
  materialCostLines: MaterialCostLine[]
  /** 반제품 생산 기준 — 종수·Tech Time */
  productionStd: ItemProductionStd
  /** 연결된 기준 견적 ID */
  baselineQuoteId: string
  /** 표시용 (저장하지 않음) */
  baselineQuoteLabel: string
  /** 공정별 분리 청구 — 고객 SMD 코드 */
  smdBillingCode: string
  /** 공정별 분리 청구 — 고객 후공정 코드 */
  postBillingCode: string
  /** 같은 보드 SMD·후공정 품목 묶음 키 */
  boardGroupKey: string
}

function money(value: unknown) {
  return Math.max(0, Math.round(Number(value) || 0))
}

export function resolveItemCodeParts(input: {
  codeOrId: string
  version: string
  name: string
  isRawMaterial: boolean
}): { baseCode: string; version: string } {
  const rawCode = String(input.codeOrId || '').trim()

  if (input.isRawMaterial) {
    return { baseCode: rawCode, version: '' }
  }

  const versionField = normalizeVersionLabel(input.version)
  const parsed = parseItemVersionCode(rawCode)

  let baseCode: string
  let version: string

  if (versionField) {
    version = versionField
    if (
      parsed.version &&
      normalizeVersionLabel(parsed.version) === versionField
    ) {
      baseCode = parsed.base
    } else {
      baseCode = parsed.version ? parsed.base : rawCode
    }
  } else if (parsed.version) {
    baseCode = parsed.base
    version = normalizeVersionLabel(parsed.version)
  } else {
    baseCode = rawCode
    version = ''
  }

  return { baseCode: baseCode.trim(), version }
}

export function emptyItemForm(): ItemFormState {
  return {
    id: '',
    name: '',
    version: '',
    itemCategory: '',
    specification: '',
    package: '',
    mpn: '',
    alternateMpns: [],
    customerId: '',
    customerName: '',
    processType: '',
    materialType: '',
    supplyType: '',
    supplier: '',
    pcbSideMode: '',
    unitPrice: 0,
    setupUnitPrice: 0,
    smdUnitPrice: 0,
    dipUnitPrice: 0,
    materialUnitPrice: 0,
    materialCostLines: [],
    productionStd: { ...EMPTY_ITEM_PRODUCTION_STD },
    baselineQuoteId: '',
    baselineQuoteLabel: '',
    smdBillingCode: '',
    postBillingCode: '',
    boardGroupKey: '',
  }
}

export function itemToForm(item: Item): ItemFormState {
  const { base, version } = resolveItemBaseAndVersion(item)
  return {
    id: base || item.id,
    name: item.name,
    version: versionToFormValue(version),
    itemCategory: item.itemCategory,
    specification: item.specification,
    package: item.package,
    mpn: item.mpn,
    alternateMpns: item.alternateMpns || [],
    customerId: item.customerId,
    customerName: item.customerName,
    processType: item.processType,
    materialType: item.materialType,
    supplyType: item.supplyType,
    supplier: item.supplier,
    pcbSideMode: item.pcbSideMode,
    unitPrice: item.unitPrice,
    setupUnitPrice: item.setupUnitPrice,
    smdUnitPrice:
      item.smdUnitPrice > 0
        ? item.smdUnitPrice
        : item.dipUnitPrice > 0
          ? 0
          : item.unitPrice,
    dipUnitPrice: item.dipUnitPrice,
    materialUnitPrice:
      item.materialUnitPrice > 0
        ? item.materialUnitPrice
        : sumMaterialCostLines(item.materialCostLines),
    materialCostLines: [],
    productionStd: normalizeItemProductionStd(item.productionStd),
    baselineQuoteId: item.baselineQuoteId || '',
    baselineQuoteLabel: '',
    smdBillingCode: item.smdBillingCode || '',
    postBillingCode: item.postBillingCode || '',
    boardGroupKey: item.boardGroupKey || '',
  }
}

export function validateItemForm(form: ItemFormState, options?: { isCreate?: boolean }): string | null {
  const category = normalizeItemCategory(form.itemCategory)
  if (!form.name.trim()) return '품목명을 입력해 주세요.'
  if (!category) return '품목구분을 선택해 주세요.'
  if (!form.customerId.trim()) {
    return '고객사를 거래처 목록에서 선택해 주세요.'
  }
  if (!options?.isCreate && !form.id.trim()) {
    return '품목코드를 찾을 수 없습니다.'
  }
  if (isRawMaterialItemCategory(category) && !form.materialType) {
    return '공정구분을 선택해 주세요.'
  }
  if (isSemiFinishedItemCategory(category)) {
    const processType = deriveItemProcessType(form.smdUnitPrice, form.dipUnitPrice)
    if (!processType) {
      return 'SMD 또는 후공정 단가를 입력해 주세요.'
    }
    if ((processType === 'smt' || processType === 'smt_post') && !form.pcbSideMode) {
      return '면(단면/더블/양면)을 선택해 주세요.'
    }
    if (processType === 'smt_post') {
      const smdCode = form.smdBillingCode.trim()
      const postCode = form.postBillingCode.trim()
      if (Boolean(smdCode) !== Boolean(postCode)) {
        return '공정별 분리 청구는 SMD 코드와 후공정 코드를 모두 입력해 주세요.'
      }
      if (smdCode && smdCode === postCode) {
        return '공정별 분리 청구의 SMD 코드와 후공정 코드가 같습니다.'
      }
    }
    if (normalizeBoardGroupKey(form.boardGroupKey) && processType === 'smt_post') {
      return '보드 묶음을 쓸 때는 품목을 SMD용·후공정용으로 나누세요. (공정은 SMD 또는 후공정)'
    }
  }
  return null
}

export function formToItemPayload(form: ItemFormState): ItemPayload {
  const itemCategory = normalizeItemCategory(form.itemCategory)
  if (!itemCategory) {
    throw new Error('품목구분이 올바르지 않습니다.')
  }

  const isRawMaterial = isRawMaterialItemCategory(itemCategory)
  const isProduct = isProductItemCategory(itemCategory)
  const setup = money(form.setupUnitPrice)
  const smd = money(form.smdUnitPrice)
  const dip = money(form.dipUnitPrice)
  const material = isSemiFinishedItemCategory(itemCategory) ? money(form.materialUnitPrice) : 0
  const baseCodeInput = form.id.trim()
  const splitBilling =
    isSemiFinishedItemCategory(itemCategory) && deriveItemProcessType(smd, dip) === 'smt_post'
  const { baseCode, version } = resolveItemCodeParts({
    codeOrId: baseCodeInput,
    version: form.version,
    name: form.name.trim(),
    isRawMaterial,
  })

  return {
    id: '',
    baseCode,
    version,
    name: form.name.trim(),
    specification: form.specification.trim(),
    package: form.package.trim(),
    mpn: isProduct ? '' : form.mpn.trim(),
    alternateMpns: isProduct ? [] : normalizeAlternateMpns(form.alternateMpns, form.mpn),
    customerId: form.customerId.trim(),
    materialType: isRawMaterial ? form.materialType : '',
    supplyType: '',
    supplier: form.supplier.trim(),
    pcbSideMode: isSemiFinishedItemCategory(itemCategory) ? form.pcbSideMode || 'single' : '',
    processType: isSemiFinishedItemCategory(itemCategory)
      ? deriveItemProcessType(smd, dip)
      : isProduct
        ? form.processType
        : '',
    unitPrice: isSemiFinishedItemCategory(itemCategory)
      ? smd + dip > 0
        ? smd + dip
        : money(form.unitPrice)
      : 0,
    setupUnitPrice: isSemiFinishedItemCategory(itemCategory) ? setup : 0,
    smdUnitPrice: isSemiFinishedItemCategory(itemCategory) ? smd : 0,
    dipUnitPrice: isSemiFinishedItemCategory(itemCategory) ? dip : 0,
    materialUnitPrice: material,
    otherUnitPrice: 0,
    materialCostLines: [],
    productionStd: isSemiFinishedItemCategory(itemCategory)
      ? normalizeItemProductionStd(form.productionStd)
      : { ...EMPTY_ITEM_PRODUCTION_STD },
    smtQuoteParts: { ...EMPTY_SMT_QUOTE_PARTS },
    baselineQuoteId: form.baselineQuoteId.trim(),
    itemCategory,
    safetyStock: 0,
    smdBillingCode: splitBilling ? form.smdBillingCode.trim() : '',
    postBillingCode: splitBilling ? form.postBillingCode.trim() : '',
    boardGroupKey: isProduct ? normalizeBoardGroupKey(form.boardGroupKey) : '',
  }
}

export function formToItemUpdatePayload(form: ItemFormState): UpdateItemPayload {
  const payload = formToItemPayload(form)
  const { id: _id, ...rest } = payload
  return rest
}

export type ItemPriceField =
  | 'setupUnitPrice'
  | 'smdUnitPrice'
  | 'dipUnitPrice'
  | 'materialUnitPrice'

export function itemToUpdatePayload(item: Item): UpdateItemPayload {
  return formToItemUpdatePayload(itemToForm(item))
}

export function itemPriceUpdatePayload(
  item: Item,
  field: ItemPriceField,
  value: number,
): UpdateItemPayload {
  const form = itemToForm(item)
  form[field] = Math.max(0, Math.round(Number(value) || 0))
  return formToItemUpdatePayload(form)
}
