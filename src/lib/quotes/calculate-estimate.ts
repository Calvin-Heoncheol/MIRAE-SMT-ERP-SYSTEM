import {
  computeMetalMaskCostTotal,
  normalizeMetalMaskSide,
  computeSampleCostTotal,
  foldLegacyWaveCounts,
  getDipUnitRates,
  getAoiUnit,
  getPostRate,
  getFirstArticleSecondsPerPart,
  getMaterialManagementRate,
  getSmtSetupBaseMinutes,
  getSmtSetupMinutesPerPart,
  getSmtSetupRate,
  getSmtUnitRates,
  isMultiSideSmt,
  normalizeSmtSide,
  toBillingSmtSide,
  withQuoteRates,
} from './constants'
import type {
  DipBoardDetail,
  DipPcbBoard,
  EstimateInput,
  EstimateResult,
  LegacyWaveCounts,
  QuoteType,
  SmtBoardDetail,
  SmtPcbBoard,
  SmtSide,
} from './types'

type SmtComponentFields = Pick<SmtPcbBoard, 'chip' | 'icPin' | 'bga' | 'smtOdd' | 'smtSpecial'>

function readSmtBoardComponentFields(board: Partial<SmtPcbBoard>): SmtComponentFields {
  return {
    chip: Number(board.chip) || 0,
    icPin: Number(board.icPin) || 0,
    bga: Number(board.bga) || 0,
    smtOdd: Number(board.smtOdd) || 0,
    smtSpecial: Number(board.smtSpecial) || 0,
  }
}

/** SMD 항목(CHIP·ODD 등) 대당 금액 — 견적서 행 표시와 합계가 일치하도록 항목별 원 단위 반올림 */
export function smtLineAmount(count: number, rate: number) {
  return Math.round((Number(count) || 0) * rate)
}

function computeSmtChipOddLabor(
  input: SmtComponentFields,
  quoteType: QuoteType = 'export',
) {
  const rates = getSmtUnitRates(quoteType)
  return smtLineAmount(input.chip, rates.chip) + smtLineAmount(input.smtOdd, rates.odd)
}

function computeSmtOtherLabor(
  input: SmtComponentFields,
  quoteType: QuoteType = 'export',
) {
  const rates = getSmtUnitRates(quoteType)
  return (
    smtLineAmount(input.smtSpecial, rates.special) +
    smtLineAmount(input.icPin, rates.icPin) +
    smtLineAmount(input.bga, rates.bgaBall)
  )
}

function computeBoardInspection(board: SmtPcbBoard, quoteType: QuoteType = 'export') {
  const smtSide = toBillingSmtSide(board.smtSide)
  const comp = readSmtBoardComponentFields(board)
  const aoiInspectionUnit = hasSmtComponentInputs(comp) ? getAoiUnit(smtSide, quoteType) : 0

  return {
    aoiInspectionUnit,
    xrayInspectionUnit: 0,
    visualInspectionUnit: 0,
    pcbWashUnit: 0,
    inspectionUnit: aoiInspectionUnit,
  }
}

function computeSmtChipTotal(
  input: SmtComponentFields,
  quoteType: QuoteType = 'export',
) {
  return computeSmtChipOddLabor(input, quoteType) + computeSmtOtherLabor(input, quoteType)
}

function hasSmtComponentInputs(input: SmtComponentFields) {
  return (
    (Number(input.chip) || 0) +
      (Number(input.smtOdd) || 0) +
      (Number(input.smtSpecial) || 0) +
      (Number(input.icPin) || 0) +
      (Number(input.bga) || 0) >
    0
  )
}

export function getSmtSetupPartCount(board: Pick<SmtPcbBoard, 'smtSide' | 'smtTopCount' | 'smtBotCount'>) {
  const top = Number(board.smtTopCount) || 0
  const bot = Number(board.smtBotCount) || 0
  return isMultiSideSmt(board.smtSide) ? top + bot : top
}

export type SmtSetupBillingBreakdown = {
  partCount: number
  baseMinutes: number
  firstArticleMinutes: number
  settingMinutes: number
  totalMinutes: number
}

/** SET-UP 청구 분 = 기본시간 + 초품검사(종당 20초) + SETTING(종당 2분, 국내·해외 동일) */
export function computeSmtSetupBillingBreakdown(
  partCount: number,
  smtSide: SmtSide | 'single' | 'double',
  quoteType: QuoteType = 'export',
): SmtSetupBillingBreakdown {
  const count = Math.max(0, Math.floor(Number(partCount) || 0))
  if (count <= 0) {
    return { partCount: 0, baseMinutes: 0, firstArticleMinutes: 0, settingMinutes: 0, totalMinutes: 0 }
  }

  const baseMinutes = getSmtSetupBaseMinutes(smtSide, quoteType)
  const firstArticleMinutes = (count * getFirstArticleSecondsPerPart()) / 60
  const settingMinutes = count * getSmtSetupMinutesPerPart(quoteType)
  return {
    partCount: count,
    baseMinutes,
    firstArticleMinutes,
    settingMinutes,
    totalMinutes: baseMinutes + firstArticleMinutes + settingMinutes,
  }
}

export function computeSmtSetupBillingMinutes(
  partCount: number,
  smtSide: SmtSide | 'single' | 'double',
  quoteType: QuoteType = 'export',
): number {
  return computeSmtSetupBillingBreakdown(partCount, smtSide, quoteType).totalMinutes
}

/** 발주 1회 금액의 대당(원) — 견적서 행 표시와 동일한 반올림 */
export function orderLevelPerUnit(amount: number, qty: number) {
  return Math.round((Number(amount) || 0) / (qty || 1))
}

/**
 * SET-UP 금액 = (기본시간·초품검사·SETTING 항목별 대당 원 반올림 합) × 수량.
 * 견적서에 보이는 항목별 대당 금액의 합이 대당단가·합계와 1원도 어긋나지 않게 한다.
 */
function computeSmtSetup(
  partCount: number,
  quoteType: QuoteType,
  smtSide: SmtSide | 'single' | 'double',
  qty: number,
) {
  const count = Math.max(0, Math.floor(Number(partCount) || 0))
  if (count <= 0) {
    return { setupMinutes: 0, setupAmount: 0, setupMinApplied: false, setupRate: 0 }
  }

  const breakdown = computeSmtSetupBillingBreakdown(count, smtSide, quoteType)
  const setupRate = getSmtSetupRate(quoteType)
  const safeQty = qty || 1
  const setupPerUnit =
    orderLevelPerUnit(breakdown.baseMinutes * setupRate, safeQty) +
    orderLevelPerUnit(breakdown.firstArticleMinutes * setupRate, safeQty) +
    orderLevelPerUnit(breakdown.settingMinutes * setupRate, safeQty)
  return {
    setupMinutes: breakdown.totalMinutes,
    setupAmount: setupPerUnit * safeQty,
    setupMinApplied: true,
    setupRate,
  }
}

export function computeSmtPlacementScore(input: SmtComponentFields) {
  return (
    (Number(input.chip) || 0) +
    (Number(input.smtOdd) || 0) +
    (Number(input.smtSpecial) || 0) +
    (Number(input.icPin) || 0) +
    (Number(input.bga) || 0)
  )
}

/** 최소 실장비 없음 — 항목별 단가 합계만 청구. smtLaborMin* 필드는 저장 데이터 호환용(항상 false/0) */
function computeSmtLaborPerUnit(board: SmtPcbBoard, quoteType: QuoteType) {
  const comp = readSmtBoardComponentFields(board)
  const chipTotal = computeSmtChipTotal(comp, quoteType)
  const chipOddLabor = computeSmtChipOddLabor(comp, quoteType)
  const otherLabor = computeSmtOtherLabor(comp, quoteType)
  const smtLaborRaw = chipOddLabor + otherLabor

  return {
    smtLaborUnit: smtLaborRaw,
    smtLaborRaw,
    smtLaborMinApplied: false,
    smtLaborMinAdjustment: 0,
    chipTotal,
  }
}

export function normalizeSmtPcbBoards(data: EstimateInput): SmtPcbBoard[] {
  const src = data.pcbBoards?.length ? data.pcbBoards : null
  if (src) {
    return src.map((board, index) => {
      const comp = readSmtBoardComponentFields(board)
      return {
        pcbName: String(board.pcbName || `PCB ${index + 1}`).trim() || `PCB ${index + 1}`,
        smtSide: normalizeSmtSide(board.smtSide),
        aoiEnabled: board.aoiEnabled !== false,
        pcbWashEnabled: false,
        smtTopCount: Number(board.smtTopCount) || 0,
        smtBotCount: Number(board.smtBotCount) || 0,
        ...comp,
      }
    })
  }

  return [
    {
      pcbName: 'PCB 1',
      smtSide: normalizeSmtSide(data.smtSide),
      aoiEnabled: true,
      pcbWashEnabled: false,
      smtTopCount: Number(data.smtTopCount) || 0,
      smtBotCount: Number(data.smtBotCount) || 0,
      ...readSmtBoardComponentFields(data),
    },
  ]
}

export function normalizeDipPcbBoards(data: EstimateInput): DipPcbBoard[] {
  const src = data.dipBoards?.length ? data.dipBoards : null
  if (src) {
    return src.map((board, index) => ({
      pcbName: String(board.pcbName || `PCB ${index + 1}`).trim() || `PCB ${index + 1}`,
      ...foldLegacyWaveCounts(board as DipPcbBoard & LegacyWaveCounts),
    }))
  }

  return [
    {
      pcbName: 'PCB 1',
      ...foldLegacyWaveCounts(data as EstimateInput & LegacyWaveCounts),
    },
  ]
}

function computeDipBoardUnit(board: DipPcbBoard, quoteType: QuoteType) {
  const rates = getDipUnitRates(quoteType)
  return (
    (Number(board.dipGeneral) || 0) * rates.dipGeneral +
    (Number(board.dipConnector) || 0) * rates.dipConnector +
    (Number(board.dipWire) || 0) * rates.dipWire +
    (Number(board.dipXLarge) || 0) * rates.dipXLarge
  )
}

export function aggregateSmtFromPcbBoards(
  pcbBoards: SmtPcbBoard[],
  quoteType: QuoteType = 'export',
  qty = 1,
) {
  let laborUnit = 0
  let laborRaw = 0
  let laborMinAdj = 0
  let anyLaborMin = false
  let setupTotal = 0
  let setupPartCountTotal = 0
  let inspectionUnit = 0
  const boardDetails: SmtBoardDetail[] = []

  for (const board of pcbBoards) {
    const lab = computeSmtLaborPerUnit(board, quoteType)
    const inspection = computeBoardInspection(board, quoteType)
    laborUnit += lab.smtLaborUnit
    laborRaw += lab.smtLaborRaw
    laborMinAdj += lab.smtLaborMinAdjustment
    if (lab.smtLaborMinApplied) anyLaborMin = true
    inspectionUnit += inspection.inspectionUnit

    const smtSide = toBillingSmtSide(board.smtSide)
    const partCount = getSmtSetupPartCount(board)
    const setup = computeSmtSetup(partCount, quoteType, smtSide, qty)
    const setupMinutes = setup.setupMinutes
    const setupAmt = setup.setupAmount
    const setupMinApplied = setup.setupMinApplied
    setupPartCountTotal += partCount

    setupTotal += setupAmt

    boardDetails.push({
      ...board,
      pcbWashEnabled: false,
      setupPartCount: partCount,
      setupMinutes,
      setupMinApplied,
      setupAmount: setupAmt,
      setupRate: setup.setupRate,
      laborUnit: lab.smtLaborUnit,
      laborRaw: lab.smtLaborRaw,
      laborMinApplied: lab.smtLaborMinApplied,
      laborMinAdjustment: lab.smtLaborMinAdjustment,
      chipTotal: lab.chipTotal,
      aoiInspectionUnit: inspection.aoiInspectionUnit,
      xrayInspectionUnit: inspection.xrayInspectionUnit,
      visualInspectionUnit: inspection.visualInspectionUnit,
      inspectionUnit: inspection.inspectionUnit,
      pcbWashUnit: inspection.pcbWashUnit,
    })
  }

  return {
    smtLaborUnit: laborUnit,
    smtLaborRaw: laborRaw,
    smtLaborMinApplied: anyLaborMin,
    smtLaborMinAdjustment: laborMinAdj,
    smtSetupAmount: setupTotal,
    setupPartCount: setupPartCountTotal,
    smtInspectionPerUnit: inspectionUnit,
    boardDetails,
  }
}

export function aggregateDipFromPcbBoards(dipBoards: DipPcbBoard[], quoteType: QuoteType = 'export') {
  let unit = 0
  const boardDetails: DipBoardDetail[] = []

  for (const board of dipBoards) {
    const boardUnit = computeDipBoardUnit(board, quoteType)
    unit += boardUnit
    boardDetails.push({ ...board, boardUnit })
  }

  return { dipUnit: unit, boardDetails }
}

function formatSeoulDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)

  const year = parts.find((part) => part.type === 'year')?.value ?? '1970'
  const month = parts.find((part) => part.type === 'month')?.value ?? '01'
  const day = parts.find((part) => part.type === 'day')?.value ?? '01'
  return `${year}-${month}-${day}`
}

/** 신규·복사 견적의 대당단가 반올림 단위(원). 저장된 견적은 저장 당시 단위 유지 */
export const NEW_QUOTE_UNIT_PRICE_ROUND_UNIT = 10

/** 신규·수정 견적의 SET-UP 합계 반올림 단위(원). 구 견적(미저장)은 1원 */
export const NEW_QUOTE_SETUP_ROUND_UNIT = 10_000

export function normalizeUnitPriceRoundUnit(value: unknown) {
  const unit = Math.floor(Number(value) || 0)
  return unit > 1 ? unit : 1
}

export function normalizeSetupRoundUnit(value: unknown) {
  const unit = Math.floor(Number(value) || 0)
  return unit > 1 ? unit : 1
}

/** SET-UP 합계를 지정 단위로 반올림 (예: 1,229,240 → 1,230,000) */
export function roundSetupAmount(amount: number, roundUnit: unknown) {
  const unit = normalizeSetupRoundUnit(roundUnit)
  const raw = Math.max(0, Math.round(Number(amount) || 0))
  if (unit <= 1) return raw
  return Math.round(raw / unit) * unit
}

export function calculateEstimate(data: EstimateInput): EstimateResult {
  return withQuoteRates(data.rates, () => calculateEstimateWithActiveRates(data))
}

function calculateEstimateWithActiveRates(data: EstimateInput): EstimateResult {
  const qty = Number(data.boardQty) || 0
  const today = formatSeoulDate()
  const quoteType = data.quoteType === 'domestic' ? 'domestic' : 'export'
  const quoteNumber = data.existingQuoteNumber
    ? String(data.existingQuoteNumber)
    : '저장 시 MRQ-YYMMDD-NN 자동 발급'

  const pcbBoards = normalizeSmtPcbBoards(data)
  const smtAgg = aggregateSmtFromPcbBoards(pcbBoards, quoteType, qty || 1)
  const smtUnit = smtAgg.smtLaborUnit
  const setupRoundUnit = normalizeSetupRoundUnit(data.setupRoundUnit)
  const smtSetupAmountRaw = smtAgg.smtSetupAmount
  const smtSetupAmount = roundSetupAmount(smtSetupAmountRaw, setupRoundUnit)
  const setupPartCount = smtAgg.setupPartCount
  const smtInspectionPerUnit = smtAgg.smtInspectionPerUnit
  const pcbBoardDetails =
    smtSetupAmount === smtSetupAmountRaw || smtAgg.boardDetails.length === 0
      ? smtAgg.boardDetails
      : (() => {
          const details = smtAgg.boardDetails.map((board) => ({ ...board }))
          const last = details[details.length - 1]!
          last.setupAmount = Math.max(0, last.setupAmount + (smtSetupAmount - smtSetupAmountRaw))
          return details
        })()

  const dipBoards = normalizeDipPcbBoards(data)
  const dipAgg = aggregateDipFromPcbBoards(dipBoards, quoteType)
  const dipUnit = dipAgg.dipUnit

  const postAssembly = Number(data.postAssembly) || 0
  const postDownload = Number(data.postDownload) || 0
  const postTest = Number(data.postTest) || 0
  const postPacking = Number(data.postPacking) || 0
  const postProcessUnit =
    (postAssembly + postDownload + postTest + postPacking) * getPostRate(quoteType)
  const matUnit =
    data.includeMaterialCosts === false ? 0 : Number(data.materialCost) || 0
  const includeMetalMask = data.includeMetalMask !== false
  const metalMaskTotal = includeMetalMask
    ? Math.max(
        0,
        Math.round(Number(data.metalMaskCost) || 0) ||
          computeMetalMaskCostTotal(pcbBoards, true, normalizeMetalMaskSide(data.metalMaskSide)),
      )
    : 0
  const sampleCostTotal =
    orderLevelPerUnit(computeSampleCostTotal(qty, pcbBoards, data.productionKind), qty || 1) *
    (qty || 1)

  const matTotalRaw = matUnit * qty
  const smtPlacementTotal = smtUnit * qty + smtInspectionPerUnit * qty
  const smtTotal = smtPlacementTotal + smtSetupAmount
  /** SET-UP 섹션 합계 — 메탈마스크는 별도 표시라 제외 */
  const orderLevelTotal = smtSetupAmount + sampleCostTotal
  const dipTotal = dipUnit * qty
  const postProcessTotal = postProcessUnit * qty
  const laborFinal = smtTotal + dipTotal + postProcessTotal
  const materialManagementTotal =
    data.includeMaterialCosts === false || matTotalRaw <= 0
      ? 0
      : matTotalRaw * getMaterialManagementRate()

  const subtotalBeforeDiscount =
    laborFinal +
    matTotalRaw +
    materialManagementTotal +
    metalMaskTotal +
    sampleCostTotal
  let specialDiscount = Math.max(0, Number(data.specialDiscount) || 0)
  if (specialDiscount > subtotalBeforeDiscount) specialDiscount = subtotalBeforeDiscount
  const rawGrandTotal = subtotalBeforeDiscount - specialDiscount
  const safeQty = qty || 1
  /** 대당(원) 반올림 × 수량 + 메탈마스크(일회성, 대당단가 미포함) = 합계 */
  const metalMaskInTotal = Math.min(metalMaskTotal, Math.max(0, rawGrandTotal))
  const roundUnit = normalizeUnitPriceRoundUnit(data.unitPriceRoundUnit)
  const unitTotal =
    Math.round((rawGrandTotal - metalMaskInTotal) / safeQty / roundUnit) * roundUnit
  const grandTotal = unitTotal * safeQty + metalMaskInTotal

  return {
    estNo: quoteNumber,
    date: today,
    qty,
    values: {
      smt: smtTotal,
      dip: dipTotal,
      postProcess: postProcessTotal,
      assy: postProcessTotal,
      laborMarkup: 0,
      specialDiscount,
      subtotalBeforeDiscount,
      grandTotal,
      unitPrice: unitTotal,
      metalMask: metalMaskInTotal,
    },
    common: {
      smtSetup: smtSetupAmount,
      smtSetupPartCount: setupPartCount,
      smtInspectionPerUnit,
      smtLaborPerUnit: smtAgg.smtLaborUnit,
      smtLaborRawPerUnit: smtAgg.smtLaborRaw,
      smtLaborMinApplied: smtAgg.smtLaborMinApplied,
      smtLaborMinAdjustment: smtAgg.smtLaborMinAdjustment,
      pcbBoardCount: Number(data.pcbBoardCount) || pcbBoards.length,
      pcbBoardDetails,
      dipBoardDetails: dipAgg.boardDetails,
      subMaterial: metalMaskTotal,
      sampleCost: sampleCostTotal,
      orderLevelTotal,
      smtPlacementTotal,
      materialManagement: materialManagementTotal,
      specialDiscount,
      subtotalBeforeDiscount,
      unitTotal: formatEstimateNumber(unitTotal),
      grandTotal: formatEstimateNumber(grandTotal),
    },
  }
}

function formatEstimateNumber(value: number) {
  const isWhole = Math.abs(value - Math.round(value)) < 1e-9
  return value.toLocaleString('ko-KR', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  })
}
