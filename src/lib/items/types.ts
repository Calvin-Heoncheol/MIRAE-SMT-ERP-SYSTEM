import type { MaterialCostLine } from './material-cost-lines'
import type { ItemProductionStd } from './production-std'
import type { ItemSmtQuoteParts } from './smt-quote-parts'

export type ItemMaterialType = '' | 'SMD' | 'DIP'

export const ITEM_MATERIAL_TYPES: ItemMaterialType[] = ['', 'SMD', 'DIP']

/** 입력용 — 빈 값(선택 안 함) 제외 */
export const ITEM_MATERIAL_TYPE_OPTIONS: Exclude<ItemMaterialType, ''>[] = ['SMD', 'DIP']

export const ITEM_MATERIAL_TYPE_LABELS: Record<ItemMaterialType, string> = {
  '': '선택 안 함',
  SMD: 'SMD',
  DIP: 'DIP',
}

export type ItemSupplyType = '' | '도급' | '사급'

export const ITEM_SUPPLY_TYPES: ItemSupplyType[] = ['', '도급', '사급']

/** 입력용 — 빈 값(선택 안 함) 제외 */
export const ITEM_SUPPLY_TYPE_OPTIONS: Exclude<ItemSupplyType, ''>[] = ['도급', '사급']

export const ITEM_SUPPLY_TYPE_LABELS: Record<ItemSupplyType, string> = {
  '': '선택 안 함',
  도급: '도급',
  사급: '사급',
}

/** 1=원자재, 2=부자재, 3=반제품, 4=조립제품 */
export type ItemCategory = 1 | 2 | 3 | 4

export const ITEM_CATEGORIES: ItemCategory[] = [1, 2, 3, 4]

export const ITEM_CATEGORY_LABELS: Record<ItemCategory, string> = {
  1: '원자재',
  2: '부자재',
  3: '반제품',
  4: '조립제품',
}

/** 목록 배지용 pastel. 필터 칩은 ERP_FILTER_CHIP_IDLE_CLASS 사용 */
export const ITEM_CATEGORY_BADGE_CLASS: Record<ItemCategory, string> = {
  1: 'bg-sky-100 text-sky-800',
  2: 'bg-violet-100 text-violet-800',
  3: 'bg-amber-100 text-amber-800',
  4: 'bg-emerald-100 text-emerald-800',
}

export function isMaterialItemCategory(category: ItemCategory) {
  return category === 1 || category === 2
}

export function isRawMaterialItemCategory(category: ItemCategory) {
  return category === 1
}

export function isSubMaterialItemCategory(category: ItemCategory) {
  return category === 2
}

export function isProductItemCategory(category: ItemCategory) {
  return category === 3 || category === 4
}

export function isSemiFinishedItemCategory(category: ItemCategory) {
  return category === 3
}

export function isFinishedItemCategory(category: ItemCategory) {
  return category === 4
}

/** 반제품 PCB 면 — single=단면, duo=더블(단면과 동일 생산), double=양면(TOP/BOT) */
export type ItemPcbSideMode = '' | 'single' | 'duo' | 'double'

export const ITEM_PCB_SIDE_MODES = ['single', 'duo', 'double'] as const

export type ItemPcbSideModeValue = (typeof ITEM_PCB_SIDE_MODES)[number]

export const ITEM_PCB_SIDE_MODE_LABELS: Record<ItemPcbSideModeValue, string> = {
  single: '단면',
  duo: '더블',
  double: '양면',
}

/** 양면만 TOP/BOT 분리 */
export function isSplitItemPcbSideMode(mode: string | null | undefined) {
  return mode === 'double'
}

/** 반제품 공정 — 품목에서 직접 선택 (smt=SMD, post=후공정, smt_post=SMD+후공정) */
export type ItemProcessType = '' | 'smt' | 'post' | 'smt_post'

export const ITEM_PROCESS_TYPES = ['smt', 'post', 'smt_post'] as const

export type ItemProcessTypeValue = (typeof ITEM_PROCESS_TYPES)[number]

export const ITEM_PROCESS_TYPE_LABELS: Record<ItemProcessType | '', string> = {
  '': '선택 안 함',
  smt: 'SMD',
  post: '후공정',
  smt_post: 'SMD+후공정',
}

/** SMD/DIP 단가 > 0 여부로 공정 판별 */
export function deriveItemProcessType(smdUnitPrice: number, dipUnitPrice: number): ItemProcessType {
  const hasSmd = smdUnitPrice > 0
  const hasDip = dipUnitPrice > 0
  if (hasSmd && hasDip) return 'smt_post'
  if (hasSmd) return 'smt'
  if (hasDip) return 'post'
  return ''
}

/** 예전: 원자재·조립은 수동 입력 필수. 지금은 전 구분 자동채번(MA/SM/SFG/FG) */
export function isManualItemCodeCategory(_category: ItemCategory) {
  return false
}

/** 예전: 반제품은 비우면 품목명. 지금은 자동채번이라 사용하지 않음 */
export function isOptionalItemCodeCategory(_category: ItemCategory) {
  return false
}

/** 생성 시 품목코드 입력란 편집 가능 (자동값을 직접 바꿔도 됨) */
export function canEditItemCodeOnCreate(_category: ItemCategory) {
  return true
}

/** 표시용 품목코드 자동채번 접두사 */
export const ITEM_CATEGORY_CODE_PREFIX: Record<ItemCategory, string> = {
  1: 'MA-',
  2: 'SM-',
  3: 'SFG-',
  4: 'FG-',
}

/** MA-0001 / SM-0001 / SFG-0001 / FG-0001 */
export const ITEM_CATEGORY_CODE_PAD = 4

export type Item = {
  /** 내부 PK. MR-00001 자동채번, 수정 불가 */
  id: string
  /** 표시용 품목코드 (버전 제외) */
  baseCode: string
  /** 버전 라벨 (A1, V2 등). 없으면 빈 문자열 */
  version: string
  name: string
  specification: string
  package: string
  mpn: string
  /** 같은 자재의 다른 메이커 품번. 다른 부품이 아님 */
  alternateMpns: string[]
  customerId: string
  customerName: string
  materialType: ItemMaterialType
  supplyType: ItemSupplyType
  supplier: string
  pcbSideMode: ItemPcbSideMode
  processType: ItemProcessType
  unitPrice: number
  /** SET-UP */
  setupUnitPrice: number
  smdUnitPrice: number
  dipUnitPrice: number
  materialUnitPrice: number
  /** @deprecated 품목등록 추가비용 제거 — DB other_unit_price 호환 */
  otherUnitPrice: number
  /** 자재비 — 단일 금액. materialCostLines는 레거시 호환용으로 비움 */
  materialCostLines: MaterialCostLine[]
  /** 반제품 생산 기준 — 종수·Tech Time(초) */
  productionStd: ItemProductionStd
  /** @deprecated 미사용 */
  smtQuoteParts: ItemSmtQuoteParts
  /** @deprecated 미사용 */
  baselineQuoteId: string
  itemCategory: ItemCategory
  safetyStock: number
  /** 공정별 분리 청구 — SMD 줄 고객 품목코드 (후공정 코드와 둘 다 있어야 분리) */
  smdBillingCode: string
  /** 공정별 분리 청구 — 후공정 줄 고객 품목코드 */
  postBillingCode: string
  /**
   * 보드 묶음 키 — 고객이 SMD/후공정 코드를 나눈 품목을 같은 보드로 묶을 때 사용.
   * 같은 고객사 안에서 동일 키 = 한 보드 (발주·명세는 코드별 1:1, 생산만 묶음).
   */
  boardGroupKey: string
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export type ItemPayload = {
  id: string
  baseCode: string
  version: string
  name: string
  specification: string
  package: string
  mpn: string
  alternateMpns: string[]
  customerId: string
  materialType: ItemMaterialType
  supplyType: ItemSupplyType
  supplier: string
  pcbSideMode: ItemPcbSideMode
  processType: ItemProcessType
  unitPrice: number
  setupUnitPrice: number
  smdUnitPrice: number
  dipUnitPrice: number
  materialUnitPrice: number
  otherUnitPrice: number
  materialCostLines: MaterialCostLine[]
  productionStd: ItemProductionStd
  smtQuoteParts: ItemSmtQuoteParts
  baselineQuoteId: string
  itemCategory: ItemCategory
  safetyStock: number
  /** 없으면 기존 값 유지 (일괄 단가 수정 등) */
  smdBillingCode?: string
  postBillingCode?: string
  boardGroupKey?: string
}

export type UpdateItemPayload = Omit<ItemPayload, 'id'>

export const ITEM_COLUMN_LABELS = {
  id: '품목ID',
  baseCode: '품목코드',
  customerName: '고객사명',
  version: '버전',
  name: '품목명',
  specification: '사양',
  package: '패키지',
  mpn: 'MPN',
  alternateMpns: '대체 MPN',
  materialType: '공정구분',
  supplyType: '도급/사급',
  supplier: '공급사',
  pcbSideMode: '면',
  processType: '공정구분',
  boardGroupKey: '보드 묶음',
  itemCategory: '품목구분',
  isActive: '사용여부',
} as const
