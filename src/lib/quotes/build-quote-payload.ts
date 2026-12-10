import type {
  DipPcbBoard,
  EstimateResult,
  PostProcessLine,
  QuoteDetailInfo,
  QuoteStatus,
  QuoteType,
  SmtPcbBoard,
} from './types'
import {
  normalizePostProcessOrder,
  postProcessLinesToModels,
  parsePostProcessBufferPercent,
  sumPostProcessLineMinutes,
} from './post-process-lines'
import type { PostProcessCategory, PostProcessLineForm } from './post-process-lines'
import { normalizeSetupRoundUnit, normalizeUnitPriceRoundUnit } from './calculate-estimate'
import { getActiveQuoteRates, getPostRate, withQuoteRates, type QuoteRates } from './constants'

export type QuoteFormSnapshot = {
  customer: string
  productName: string
  /** 화면 입력·미등록 제품코드 (settings에 저장) */
  productCode?: string
  /** 품목마스터에서 고른 경우 품목 id */
  productId?: string
  /** 견적일 (YYYY-MM-DD) */
  quoteDate?: string
  quoteStatus?: QuoteStatus
  boardQty: string
  pcbBoardCount: string
  materialCost: string
  metalMaskCost?: string
  /** @deprecated 합계는 카테고리 라인에서 산출 */
  postAssembly?: string
  postDownload?: string
  postTest?: string
  postPacking?: string
  specialDiscount: string
  productionKind?: '샘플' | '양산'
  /** true = VAT 포함 표시 */
  includeVat?: boolean
  includeSmd?: boolean
  includeDip?: boolean
  /** false = 원자재·관리비 제외 */
  includeMaterialCosts?: boolean
  includeMetalMask?: boolean
  metalMaskSide?: 'single' | 'double'
  /** @deprecated 카테고리별 배열 사용 */
  postProcessLines?: PostProcessLineForm[]
  assemblyLines?: PostProcessLineForm[]
  downloadLines?: PostProcessLineForm[]
  testLines?: PostProcessLineForm[]
  packingLines?: PostProcessLineForm[]
  /** 후공정 시간 여유 % (수동, 비우면 수량 기본) */
  postProcessBufferPercent?: string
  /** 조립·다운로드·테스트·포장 순서 */
  postProcessOrder?: PostProcessCategory[]
  /** 견적에 적용할 단가표. 미설정이면 현재 적용 중인 단가표 */
  rates?: QuoteRates
  ratesVersionId?: string
  /** 대당단가 반올림 단위(원) */
  unitPriceRoundUnit?: number
  setupRoundUnit?: number
}

export type QuoteRowPayload = {
  quote_date: string
  customer: string
  product_name: string
  board_qty: number
  total_amount: number
  detail_info: QuoteDetailInfo
  status?: QuoteStatus
}

export function buildQuoteDetailInfo(
  form: QuoteFormSnapshot,
  pcbBoards: SmtPcbBoard[],
  dipBoards: DipPcbBoard[],
  result: EstimateResult,
  quoteType: QuoteType,
  quoteStatus: QuoteStatus = 'draft',
): QuoteDetailInfo {
  return withQuoteRates(form.rates, () =>
    buildQuoteDetailInfoWithActiveRates(form, pcbBoards, dipBoards, result, quoteType, quoteStatus),
  )
}

function buildQuoteDetailInfoWithActiveRates(
  form: QuoteFormSnapshot,
  pcbBoards: SmtPcbBoard[],
  dipBoards: DipPcbBoard[],
  result: EstimateResult,
  quoteType: QuoteType,
  quoteStatus: QuoteStatus,
): QuoteDetailInfo {
  const sanitizedPcbBoards = pcbBoards.map((board) => ({
    ...board,
    aoiEnabled: board.aoiEnabled !== false,
    pcbWashEnabled: board.pcbWashEnabled === true,
  }))
  const b0 = sanitizedPcbBoards[0]
  const d0 = dipBoards[0]
  const qty = result.qty || 0
  const includeMaterialCosts = form.includeMaterialCosts !== false
  const materialCostPerUnit = includeMaterialCosts ? Number(form.materialCost) || 0 : 0
  const metalMaskCost = Math.max(0, Math.round(result.common.subMaterial || 0))
  const sampleCost = Math.max(0, Math.round(result.common.sampleCost || 0))
  const postRate = getPostRate(quoteType)
  const boardQty = form.boardQty
  const bufferPercent = form.postProcessBufferPercent
  const savedBufferPercent = parsePostProcessBufferPercent(bufferPercent)

  const assemblyLines: PostProcessLine[] = form.assemblyLines
    ? postProcessLinesToModels(form.assemblyLines, boardQty, bufferPercent)
    : form.postProcessLines
      ? postProcessLinesToModels(form.postProcessLines, boardQty, bufferPercent)
      : []
  const downloadLines: PostProcessLine[] = form.downloadLines
    ? postProcessLinesToModels(form.downloadLines, boardQty, bufferPercent)
    : []
  const testLines: PostProcessLine[] = form.testLines
    ? postProcessLinesToModels(form.testLines, boardQty, bufferPercent)
    : []
  const packingLines: PostProcessLine[] = form.packingLines
    ? postProcessLinesToModels(form.packingLines, boardQty, bufferPercent)
    : []

  const postAssembly =
    form.assemblyLines || form.postProcessLines
      ? sumPostProcessLineMinutes(assemblyLines)
      : Number(form.postAssembly) || 0
  const postDownload = form.downloadLines
    ? sumPostProcessLineMinutes(downloadLines)
    : Number(form.postDownload) || 0
  const postTest = form.testLines
    ? sumPostProcessLineMinutes(testLines)
    : Number(form.postTest) || 0
  const postPacking = form.packingLines
    ? sumPostProcessLineMinutes(packingLines)
    : Number(form.postPacking) || 0

  const postProcessOrder = normalizePostProcessOrder(form.postProcessOrder)
  const linesByCategory: Record<PostProcessCategory, PostProcessLine[]> = {
    assembly: assemblyLines,
    download: downloadLines,
    test: testLines,
    packing: packingLines,
  }
  const mergedLines = postProcessOrder.flatMap((category) => linesByCategory[category])

  return {
    amounts: {
      smt: result.values.smt,
      dip: result.values.dip,
      assembly: postAssembly * postRate * qty,
      download: postDownload * postRate * qty,
      test: postTest * postRate * qty,
      packing: postPacking * postRate * qty,
      materialCost: materialCostPerUnit * qty,
      materialManagementCost: includeMaterialCosts ? result.common.materialManagement : 0,
      setupCost: result.common.smtSetup,
      subMaterialCost: metalMaskCost,
      sampleCost,
    },
    inputs: {
      smt: {
        pcbBoards: sanitizedPcbBoards,
        ...(b0
          ? {
              aoiEnabled: b0.aoiEnabled,
              pcbWashEnabled: b0.pcbWashEnabled,
              chip: b0.chip,
              icPin: b0.icPin,
              bga: b0.bga,
              smtOdd: b0.smtOdd,
              smtSpecial: b0.smtSpecial,
              smtSide: b0.smtSide,
              smtTopCount: b0.smtTopCount,
              smtBotCount: b0.smtBotCount,
            }
          : {}),
      },
      dip: {
        dipBoards,
        ...(d0
          ? {
              dipGeneral: d0.dipGeneral,
              dipConnector: d0.dipConnector,
              dipWire: d0.dipWire,
              dipXLarge: d0.dipXLarge,
            }
          : {}),
      },
      postProcess: {
        postAssembly,
        postDownload,
        postTest,
        postPacking,
        ...(savedBufferPercent != null ? { timeBufferPercent: savedBufferPercent } : {}),
        order: postProcessOrder,
        assemblyLines,
        downloadLines,
        testLines,
        packingLines,
        lines: mergedLines,
      },
    },
    settings: {
      materialCostPerUnit,
      metalMaskCost,
      smtIncludesSetup: true,
      pcbBoardCount: Number(form.pcbBoardCount) || pcbBoards.length,
      specialDiscount: Number(form.specialDiscount) || 0,
      productionKind: form.productionKind === '샘플' ? '샘플' : '양산',
      includeVat: form.includeVat === true,
      quoteType,
      quoteStatus: quoteStatus === 'confirmed' ? 'confirmed' : 'draft',
      includeSmd: Boolean(form.includeSmd),
      includeDip: Boolean(form.includeDip),
      includeMaterialCosts,
      includeMetalMask: form.includeMetalMask !== false,
      ...(form.metalMaskSide ? { metalMaskSide: form.metalMaskSide } : {}),
      ...(form.productId?.trim() ? { productId: form.productId.trim() } : {}),
      ...(form.productCode?.trim() ? { productCode: form.productCode.trim() } : {}),
      rates: getActiveQuoteRates(),
      ...(form.ratesVersionId ? { ratesVersionId: form.ratesVersionId } : {}),
      ...(normalizeUnitPriceRoundUnit(form.unitPriceRoundUnit) > 1
        ? { unitPriceRoundUnit: normalizeUnitPriceRoundUnit(form.unitPriceRoundUnit) }
        : {}),
      ...(normalizeSetupRoundUnit(form.setupRoundUnit) > 1
        ? { setupRoundUnit: normalizeSetupRoundUnit(form.setupRoundUnit) }
        : {}),
    },
  }
}

export function buildQuoteRowPayload(
  form: QuoteFormSnapshot,
  pcbBoards: SmtPcbBoard[],
  dipBoards: DipPcbBoard[],
  result: EstimateResult,
  quoteType: QuoteType,
  quoteStatus: QuoteStatus = 'draft',
): QuoteRowPayload {
  const status = quoteStatus === 'confirmed' ? 'confirmed' : 'draft'
  const productName = form.productName.trim() || form.productCode?.trim() || ''
  const quoteDate = String(form.quoteDate || '').trim() || result.date
  return {
    quote_date: quoteDate,
    customer: form.customer.trim(),
    product_name: productName,
    board_qty: result.qty || 0,
    total_amount: result.values.grandTotal,
    detail_info: buildQuoteDetailInfo(
      { ...form, productName },
      pcbBoards,
      dipBoards,
      result,
      quoteType,
      status,
    ),
    status,
  }
}
