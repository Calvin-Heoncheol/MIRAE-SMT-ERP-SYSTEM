import type { Product, ProductKind, ProductPcbSideMode, ProductProcessType } from './types'
import { deriveItemProcessType } from '@/lib/items/types'
import { normalizeMaterialCostLines, sumMaterialCostLines } from '@/lib/items/material-cost-lines'
import {
  EMPTY_ITEM_PRODUCTION_STD,
  normalizeItemProductionStd,
} from '@/lib/items/production-std'
import { EMPTY_SMT_QUOTE_PARTS, normalizeItemSmtQuoteParts } from '@/lib/items/smt-quote-parts'
import { normalizeVersionLabel, parseItemVersionCode } from '@/lib/items/version-code'

export function normalizeProductKind(value: string | null | undefined): ProductKind {
  return String(value || '').trim().toLowerCase() === 'assembly' ? 'assembly' : 'pcb'
}

export function normalizeProductPcbSideMode(value: string | null | undefined): ProductPcbSideMode {
  const mode = String(value || '').trim().toLowerCase()
  if (mode === 'duo') return 'duo'
  // 레거시 dual = 양면 → double
  if (mode === 'double' || mode === 'dual') return 'double'
  return 'single'
}

export function normalizeProductProcessType(value: string | null | undefined): ProductProcessType {
  const raw = String(value || '').trim().toLowerCase().replace(/\s+/g, '')
  if (raw === 'smt' || raw === 'smd') return 'smt'
  if (raw === 'post' || raw === '후공정') return 'post'
  if (
    raw === 'smt_post' ||
    raw === 'smd_post' ||
    raw === 'smt+post' ||
    raw === 'smd+post' ||
    raw === 'smd+후공정' ||
    raw === 'smt+후공정'
  ) {
    return 'smt_post'
  }
  return ''
}

export function formatProductPcbSideModeLabel(mode: ProductPcbSideMode) {
  if (mode === 'double') return '양면'
  if (mode === 'duo') return '더블'
  return '단면'
}

/**
 * 면 종류 3종: 단면(single) / 더블(duo) / 양면(double).
 * TOP·BOT 실적·계획 분리는 양면(double)만.
 */
export function pcbSideChipClass(side: string | null | undefined) {
  const normalized = String(side || '').toUpperCase()
  if (normalized === 'TOP') return 'bg-sky-100 text-sky-800 ring-sky-200'
  if (normalized === 'BOT') return 'bg-indigo-100 text-indigo-800 ring-indigo-200'
  if (normalized === 'BOTH' || normalized === 'TOP·BOT') return 'bg-violet-100 text-violet-800 ring-violet-200'
  return 'bg-slate-100 text-slate-600 ring-slate-200'
}

export function pcbSideModeChipClass(mode: ProductPcbSideMode | string | null | undefined) {
  if (mode === 'double') return 'bg-sky-100 text-sky-800'
  if (mode === 'duo') return 'bg-amber-100 text-amber-800'
  return 'bg-slate-100 text-slate-500'
}

/** 양면만 true — 더블(duo)은 단면처럼 SINGLE로 취급 */
export function isSplitProductPcbSideMode(mode: ProductPcbSideMode | string | null | undefined) {
  return mode === 'double'
}

/**
 * 생산계획 표시용 면 라벨
 * - 양면: TOP / BOT
 * - 더블: DOUBLE
 * - 단면: SINGLE
 */
export function formatPlanPcbSideBadge(input: {
  pcbSideMode?: ProductPcbSideMode | string | null
  pcbSide?: string | null
  splitPcbSides?: boolean
}): string | null {
  const side = String(input.pcbSide || '').toUpperCase()
  if (side === 'TOP' || side === 'BOT') return side
  if (side === 'BOTH') return 'TOP·BOT'
  if (input.splitPcbSides || input.pcbSideMode === 'double') return null
  if (input.pcbSideMode === 'duo') return 'DOUBLE'
  return 'SINGLE'
}

export function mapProductRecord(row: {
  id: string
  customer: string | null
  product_name: string
  default_unit_price: number | null
  pcb_side_mode?: string | null
  process_type?: string | null
  product_kind?: string | null
  is_active: boolean | null
}): Product {
  const parsed = parseItemVersionCode(row.id)
  return {
    id: row.id,
    customer: row.customer || '',
    productCode: parsed.base || row.id,
    version: normalizeVersionLabel(parsed.version || ''),
    productName: row.product_name || '',
    defaultUnitPrice: Number(row.default_unit_price) || 0,
    setupUnitPrice: 0,
    smdUnitPrice: 0,
    dipUnitPrice: 0,
    materialUnitPrice: 0,
    additionalUnitPrice: 0,
    materialCostLines: [],
    pcbSideMode: normalizeProductPcbSideMode(row.pcb_side_mode),
    processType: normalizeProductProcessType(row.process_type),
    productKind: normalizeProductKind(row.product_kind),
    productionStd: { ...EMPTY_ITEM_PRODUCTION_STD },
    smtQuoteParts: { ...EMPTY_SMT_QUOTE_PARTS },
    baselineQuoteId: '',
    boardGroupKey: '',
    isActive: row.is_active !== false,
  }
}

export function mapItemRowToProduct(row: {
  id: string
  base_code?: string | null
  version?: string | null
  name: string
  specification?: string | null
  mpn?: string | null
  pcb_side_mode?: string | null
  process_type?: string | null
  unit_price?: number | null
  smd_unit_price?: number | null
  dip_unit_price?: number | null
  material_unit_price?: number | null
  other_unit_price?: number | null
  material_cost_lines?: unknown
  setup_unit_price?: number | null
  production_std?: unknown
  smt_quote_parts?: unknown
  baseline_quote_id?: string | null
  board_group_key?: string | null
  customer_id?: string | null
  customer_name?: string | null
  item_category: number | string
  is_active: boolean | null
}): Product {
  const itemCategory = Number(row.item_category)
  const parsed = parseItemVersionCode(row.id)
  const baseCode = String(row.base_code || '').trim() || parsed.base || row.id
  const version = normalizeVersionLabel(row.version || parsed.version || '')

  let processType: ProductProcessType = ''
  const smdUnitPrice = Number(row.smd_unit_price) || 0
  const dipUnitPrice = Number(row.dip_unit_price) || 0
  const materialUnitPrice = Number(row.material_unit_price) || 0
  const otherUnitPrice = Number(row.other_unit_price) || 0
  const setupRaw = row.setup_unit_price
  const setupUnitPrice = Math.max(0, Math.round(Number(setupRaw) || 0))
  const unitPrice = Number(row.unit_price) || 0
  const breakdownTotal = setupUnitPrice + smdUnitPrice + dipUnitPrice + materialUnitPrice
  const materialCostLines =
    itemCategory === 3 || itemCategory === 4
      ? normalizeMaterialCostLines(row.material_cost_lines)
      : []
  const resolvedMaterialUnitPrice =
    materialUnitPrice > 0 ? materialUnitPrice : sumMaterialCostLines(materialCostLines)

  if (itemCategory === 3 || itemCategory === 4) {
    processType = normalizeProductProcessType(row.process_type)
    if (!processType) {
      processType = deriveItemProcessType(smdUnitPrice, dipUnitPrice)
    }
  }

  return {
    id: row.id,
    customer: String(row.customer_name || '').trim(),
    productCode: baseCode,
    version,
    productName: row.name || '',
    defaultUnitPrice: unitPrice > 0 ? unitPrice : smdUnitPrice + dipUnitPrice,
    setupUnitPrice: itemCategory === 3 || itemCategory === 4 ? setupUnitPrice : 0,
    smdUnitPrice,
    dipUnitPrice,
    materialUnitPrice: resolvedMaterialUnitPrice,
    additionalUnitPrice: itemCategory === 3 || itemCategory === 4 ? otherUnitPrice : 0,
    materialCostLines: [],
    pcbSideMode: normalizeProductPcbSideMode(row.pcb_side_mode),
    processType,
    productKind: itemCategory === 4 ? 'assembly' : 'pcb',
    productionStd:
      itemCategory === 3 || itemCategory === 4
        ? normalizeItemProductionStd(row.production_std)
        : { ...EMPTY_ITEM_PRODUCTION_STD },
    smtQuoteParts:
      itemCategory === 3 || itemCategory === 4
        ? normalizeItemSmtQuoteParts(row.smt_quote_parts)
        : { ...EMPTY_SMT_QUOTE_PARTS },
    baselineQuoteId:
      itemCategory === 3 || itemCategory === 4 ? String(row.baseline_quote_id || '').trim() : '',
    boardGroupKey:
      itemCategory === 3 || itemCategory === 4 ? String(row.board_group_key || '').trim() : '',
    isActive: row.is_active !== false,
  }
}

export function normalizeSearchText(value: string) {
  return value.trim().toLowerCase()
}

export function productMatchesCustomer(product: Product, customer: string) {
  const orderCustomer = customer.trim()
  if (!orderCustomer) return true
  const productCustomer = product.customer.trim()
  if (!productCustomer) return true
  return productCustomer === orderCustomer
}

/** 품목등록 고객사와 정확히 일치하는 활성 품목만 (출하 등록 등) */
export function filterProductsForCustomerStrict(products: Product[], customer: string) {
  const name = customer.trim()
  if (!name) return [] as Product[]
  return products.filter((product) => product.isActive && product.customer.trim() === name)
}

export function productSearchHaystack(product: Product) {
  return [
    product.productCode,
    product.version,
    product.productName,
    product.customer,
    product.boardGroupKey,
    product.id,
  ]
    .join(' ')
    .toLowerCase()
}

export function filterProductsForOrder(products: Product[], customer: string, query: string) {
  const q = normalizeSearchText(query)
  return products.filter((product) => {
    if (!product.isActive) return false
    if (!productMatchesCustomer(product, customer)) return false
    if (!q) return true
    return productSearchHaystack(product).includes(q)
  })
}

export function findProductsByCode(products: Product[], code: string, customer: string) {
  const want = code.trim()
  if (!want) return [] as Product[]
  const active = products.filter(
    (product) => product.isActive && productMatchesCustomer(product, customer),
  )
  const byId = active.find((product) => product.id === want)
  if (byId) return [byId]

  return active.filter(
    (product) =>
      product.productCode === want || product.productCode.toUpperCase() === want.toUpperCase(),
  )
}

export function findProductByCode(products: Product[], code: string, customer: string) {
  const matches = findProductsByCode(products, code, customer)
  return matches.length === 1 ? matches[0] : null
}

export function findProductById(products: Product[], id: string) {
  const want = id.trim()
  if (!want) return null
  return products.find((product) => product.isActive && product.id === want) ?? null
}

export function uniqueProductNames(products: Product[]) {
  const seen = new Set<string>()
  const names: string[] = []
  for (const product of products) {
    const name = product.productName.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

export function findProductsByName(products: Product[], name: string, customer: string) {
  const want = name.trim()
  if (!want) return [] as Product[]
  return products.filter(
    (product) =>
      product.isActive &&
      productMatchesCustomer(product, customer) &&
      product.productName === want,
  )
}

export function findProductByName(products: Product[], name: string, customer: string) {
  const matches = findProductsByName(products, name, customer)
  return matches.length === 1 ? matches[0] : null
}

/**
 * 발주 라인 ↔ 품목 연결.
 * productId 가 있으면 마스터 제품명과 달라도 연결을 유지한다.
 * (발주서 제품명은 고객 문서 스냅샷으로 수정 가능)
 */
export function resolveOrderLineProduct(
  products: Product[],
  customer: string,
  line: { productId: string | null; productName: string },
): Product | null {
  const productName = line.productName.trim()
  if (!productName) return null

  const productId = line.productId?.trim() || ''
  if (productId) {
    const byId = findProductById(products, productId)
    if (!byId) return null
    if (!productMatchesCustomer(byId, customer)) return null
    return byId
  }

  return findProductByName(products, productName, customer)
}

export type ProductInputResolveResult =
  | { status: 'resolved'; product: Product }
  | { status: 'ambiguous'; products: Product[] }
  | { status: 'none' }

/**
 * 제품코드/제품명 입력 확정.
 * - 일치 품목이 1개(버전 없음 포함)면 자동 확정
 * - 같은 코드·이름에 버전이 2개 이상이면 ambiguous (드롭다운 선택 필요)
 */
export function resolveProductInput(
  products: Product[],
  customer: string,
  codeRaw: string,
  nameRaw: string,
): ProductInputResolveResult {
  const code = codeRaw.trim()
  const name = nameRaw.trim()

  if (code) {
    const byCode = findProductsByCode(products, code, customer)
    if (byCode.length === 1) return { status: 'resolved', product: byCode[0] }
    if (byCode.length > 1) return { status: 'ambiguous', products: byCode }
  }

  if (name) {
    const byName = findProductsByName(products, name, customer)
    if (byName.length === 1) return { status: 'resolved', product: byName[0] }
    if (byName.length > 1) return { status: 'ambiguous', products: byName }
  }

  return { status: 'none' }
}

export function resolveProductFromInput(
  products: Product[],
  customer: string,
  codeRaw: string,
  nameRaw: string,
): Product | null {
  const result = resolveProductInput(products, customer, codeRaw, nameRaw)
  return result.status === 'resolved' ? result.product : null
}

export function formatProductOptionLabel(product: Product) {
  const name = product.productName || product.productCode
  if (product.version) return `${name} (${product.version})`
  return name
}

/** 버전 선택용 — 버전 유무를 분명히 표시 */
export function formatProductVersionChoiceLabel(product: Product) {
  const code = product.productCode || product.id
  const name = product.productName || '—'
  const version = product.version.trim() || '버전 없음'
  return `${code} · ${name} · ${version}`
}

export function isAutoGeneratedProductCode(code: string) {
  return /^MRP-\d+$/.test(code.trim())
}
