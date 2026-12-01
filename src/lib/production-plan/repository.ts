import { assertCanWrite } from '@/lib/auth/assert-can-write'
import { resolveCreatedBySnapshot } from '@/lib/auth/created-by'
import { fetchAssemblyGroups } from '@/lib/assembly/repository'
import { fetchDeliveryCumulativeCounts } from '@/lib/delivery/repository'
import {
  buildOrderLineToAssemblyGroupMap,
  excludeDeliveryCompleteProductionOrders,
} from '@/lib/delivery/utils'
import { fetchPendingInboundByMaterialId } from '@/lib/materials/inventory/pending-inbound'
import { fetchOnHandByMaterialId } from '@/lib/materials/inventory/stock'
import {
  buildBomEdgesByParent,
  resolveMaterialInboundStatus,
  type MaterialInboundStatusInfo,
} from '@/lib/materials/material-inbound-status'
import { fetchBomEdges } from '@/lib/materials/outbound/repository'
import { fetchOrders } from '@/lib/orders/repository'
import { fetchProducts } from '@/lib/products/repository'
import type { PostProcessProductionPlan } from '@/lib/post-process/plan/types'
import { upsertPostProcessProductionPlan, deletePostProcessProductionPlan, fetchAllPostProcessProductionPlans } from '@/lib/post-process/plan/repository'
import { buildPostProcessPlanOrderCandidates } from '@/lib/post-process/plan/utils'
import { normalizePostProcessTeam } from '@/lib/post-process/teams'
import { buildPostProcessPlanProgressKey } from '@/lib/post-process/count-keys'
import { fetchPostProcessCumulativeCounts, fetchPostProcessPlanProgressRange } from '@/lib/post-process/repository'
import {
  buildPostProcessAssemblyLines,
  buildProductionOrderLines,
  resolveProductionCount,
  resolveProductionSideCount,
} from '@/lib/production-input/utils'
import { findQuoteUnitPriceOptions } from '@/lib/orders/quote-unit-price'
import type { Product } from '@/lib/products/types'
import { fetchQuotes } from '@/lib/quotes/repository'
import type { QuoteListItem } from '@/lib/quotes/types'
import {
  quoteBoardPlacementPoints,
  splitPointsBySide,
  type SmtOrderLinePoints,
} from './line-efficiency'
import { fetchBomSmdPointsByParent, fetchSmtLineCapacities } from './line-efficiency-data'
import type { SmtProductionPlan } from '@/lib/smt/plan/types'
import { upsertSmtProductionPlan, deleteSmtProductionPlan, fetchAllSmtProductionPlans } from '@/lib/smt/plan/repository'
import { buildSmtPlanOrderCandidates } from '@/lib/smt/plan/utils'
import { buildSmtPlanProgressKey } from '@/lib/smt/count-keys'
import { fetchSmtCumulativeCounts, fetchSmtPlanProgressRange } from '@/lib/smt/repository'
import { createSupabaseClient } from '@/lib/supabase'
import type {
  ConfirmProductionPlanScheduleInput,
  FetchProductionPlanBoardResult,
  ProductionPlanBoardRow,
  ProductionPlanPcbSide,
  ProductionPlanScope,
} from './types'
import {
  computeDaysUntilDelivery,
  productionPlanRemainderRowKey,
  productionPlanRowKey,
  sortProductionPlanRows,
} from './utils'
import { getSmtPlannedEndDate } from './pipeline'
import { addDaysYmd, todayYmdSeoul } from '@/lib/orders/utils'

export type ConfirmProductionPlanResult =
  | { ok: true }
  | { ok: false; reason: 'env' | 'query' | 'auth' | 'validation'; detail: string }

function missingEnv(): FetchProductionPlanBoardResult {
  return {
    ok: false,
    reason: 'env',
    detail: 'NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY 가 없습니다.',
  }
}

export function isMissingProductionPlanBoardTable(detail: string) {
  const lower = detail.toLowerCase()
  return (
    lower.includes('production_plan_board_items') ||
    (lower.includes('schema cache') && lower.includes('production_plan_board'))
  )
}

/** 수동 입고 + BOM 현재고/입고예정을 합쳐 자재 가용 힌트 */
function mergeMaterialHint(
  materialPlannedTotal: number,
  remainingQty: number,
  bomInfo: MaterialInboundStatusInfo | null,
) {
  const manualReady = Math.max(0, materialPlannedTotal)
  const bomReady = Math.max(0, bomInfo?.readyUnits ?? 0)
  const bomScheduled = Math.max(0, bomInfo?.scheduledUnits ?? 0)
  const ready = Math.max(manualReady, bomReady)
  const scheduledExtra = Math.max(0, bomScheduled - ready)

  let status = bomInfo?.status
  if (manualReady > 0 && (status === 'missing' || status === 'no_bom' || !status)) {
    status = ready >= remainingQty ? 'ready' : 'scheduled'
  }
  if (!status) status = ready > 0 ? 'ready' : 'missing'

  return {
    materialReadyQty: ready,
    materialScheduledQty: scheduledExtra,
    materialExpectedReadyDate: bomInfo?.expectedReadyDate || '',
    materialShort: ready > 0 && ready < remainingQty,
    materialUnknown: status === 'no_bom' && manualReady <= 0,
    materialInboundStatus: status,
  }
}

type BoardConfirmRow = {
  id: string
  scope: string
  order_id: string
  order_line_id: string | null
  assembly_group_id: string | null
  confirmed_at: string
  confirmed_by_name: string
  planned_date?: string | null
  planned_end_date?: string | null
  line_no?: number | null
  team?: string | null
  pcb_side?: string | null
  planned_quantity?: number | null
}

function normalizeBoardPcbSide(value: string | null | undefined): ProductionPlanPcbSide {
  const raw = String(value || 'SINGLE').toUpperCase()
  if (raw === 'TOP' || raw === 'BOT' || raw === 'BOTH') return raw
  return 'SINGLE'
}

function scheduleFromConfirm(confirm: BoardConfirmRow | undefined) {
  const plannedDate = String(confirm?.planned_date || '').slice(0, 10)
  return {
    plannedDate,
    plannedEndDate: String(confirm?.planned_end_date || '').slice(0, 10) || plannedDate,
    lineNo:
      confirm?.line_no == null || Number.isNaN(Number(confirm.line_no))
        ? null
        : Math.floor(Number(confirm.line_no)),
    team: String(confirm?.team || '').trim(),
    pcbSide: normalizeBoardPcbSide(confirm?.pcb_side),
    plannedQuantity:
      confirm?.planned_quantity == null || Number.isNaN(Number(confirm.planned_quantity))
        ? null
        : Math.floor(Number(confirm.planned_quantity)),
  }
}

function sumPlannedQuantities(entries: Array<{ plannedQuantity: number | null }>) {
  return entries.reduce((sum, entry) => sum + Math.max(0, entry.plannedQuantity ?? 0), 0)
}

function appendRemainderRow(
  rows: ProductionPlanBoardRow[],
  base: Omit<
    ProductionPlanBoardRow,
    'key' | 'status' | 'rowKind' | 'plannedDate' | 'lineNo' | 'team' | 'pcbSide' | 'plannedQuantity' | 'planId' | 'boardItemId' | 'confirmedAt' | 'confirmedByName'
  >,
  unplannedQty: number,
) {
  if (unplannedQty <= 0) return
  rows.push({
    ...base,
    key: productionPlanRemainderRowKey(base.scope, base.targetId),
    status: 'waiting',
    rowKind: 'remainder',
    confirmedAt: '',
    confirmedByName: '',
    plannedDate: '',
    lineNo: null,
    team: '',
    pcbSide: base.splitPcbSides ? 'TOP' : 'SINGLE',
    plannedQuantity: null,
    unplannedQty,
    planId: undefined,
    boardItemId: undefined,
  })
}

async function fetchConfirmRows(): Promise<
  | { ok: true; rows: BoardConfirmRow[] }
  | { ok: false; reason: 'query'; detail: string }
> {
  const supabase = createSupabaseClient()
  const scheduleSelect =
    'id, scope, order_id, order_line_id, assembly_group_id, confirmed_at, confirmed_by_name, planned_date, line_no, team, pcb_side, planned_quantity'
  const fullSelect = `${scheduleSelect}, planned_end_date`
  const legacySelect =
    'id, scope, order_id, order_line_id, assembly_group_id, confirmed_at, confirmed_by_name'

  let data: BoardConfirmRow[] | null = null
  let error: { message: string } | null = null

  {
    const full = await supabase
      .from('production_plan_board_items')
      .select(fullSelect)
      .eq('status', 'confirmed')
    error = full.error
    data = (full.data || null) as BoardConfirmRow[] | null
  }

  if (error && error.message.includes('planned_end_date')) {
    const withoutEnd = await supabase
      .from('production_plan_board_items')
      .select(scheduleSelect)
      .eq('status', 'confirmed')
    error = withoutEnd.error
    data = (withoutEnd.data || null) as BoardConfirmRow[] | null
  }

  if (
    error &&
    (error.message.includes('planned_date') ||
      error.message.includes('line_no') ||
      error.message.includes('pcb_side') ||
      error.message.includes('planned_quantity') ||
      error.message.includes('team'))
  ) {
    const legacy = await supabase
      .from('production_plan_board_items')
      .select(legacySelect)
      .eq('status', 'confirmed')
    error = legacy.error
    data = (legacy.data || null) as BoardConfirmRow[] | null
  }

  if (error) {
    if (isMissingProductionPlanBoardTable(error.message)) {
      return {
        ok: false,
        reason: 'query',
        detail:
          'production_plan_board_items 테이블이 없습니다. Supabase에서 migrate-production-plan-board.sql 을 실행하세요.',
      }
    }
    return { ok: false, reason: 'query', detail: error.message }
  }

  return { ok: true, rows: data || [] }
}

export async function fetchProductionPlanBoard(
  options: { includeLineEfficiency?: boolean } = {},
): Promise<FetchProductionPlanBoardResult> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return missingEnv()
  }

  let productsResult: Awaited<ReturnType<typeof fetchProducts>>
  let ordersResult: Awaited<ReturnType<typeof fetchOrders>>
  let confirmResult: Awaited<ReturnType<typeof fetchConfirmRows>>
  let quotesResult: Awaited<ReturnType<typeof fetchQuotes>>
  let smtPlansResult: Awaited<ReturnType<typeof fetchAllSmtProductionPlans>>
  let postPlansResult: Awaited<ReturnType<typeof fetchAllPostProcessProductionPlans>>

  try {
    ;[
      productsResult,
      ordersResult,
      confirmResult,
      quotesResult,
      smtPlansResult,
      postPlansResult,
    ] = await Promise.all([
      fetchProducts(false),
      fetchOrders({ includeDerivedLines: true }),
      fetchConfirmRows(),
      fetchQuotes(),
      fetchAllSmtProductionPlans(),
      fetchAllPostProcessProductionPlans(),
    ])
  } catch (error) {
    return {
      ok: false,
      reason: 'query',
      detail: error instanceof Error ? error.message : '생산계획 조회에 실패했습니다.',
    }
  }

  if (!productsResult.ok) return productsResult
  if (!ordersResult.ok) return ordersResult
  if (!confirmResult.ok) return confirmResult
  if (!quotesResult.ok) return quotesResult
  if (!smtPlansResult.ok) return smtPlansResult
  if (!postPlansResult.ok) return postPlansResult

  const productById = Object.fromEntries(productsResult.products.map((p) => [p.id, p]))

  function planProductFields(productId: string) {
    const product = productById[String(productId || '').trim()]
    if (!product) return {}
    return {
      pcbSideMode: product.pcbSideMode,
      productionStd: product.productionStd,
      boardGroupKey: product.boardGroupKey || '',
    }
  }

  const confirmedMaterialByLine = new Map<string, BoardConfirmRow[]>()
  const confirmedSmtBoardByLine = new Map<string, BoardConfirmRow>()
  const confirmedPostBoardByGroup = new Map<string, BoardConfirmRow>()
  for (const row of confirmResult.rows) {
    if (row.scope === 'material' && row.order_line_id) {
      const list = confirmedMaterialByLine.get(row.order_line_id) ?? []
      list.push(row)
      confirmedMaterialByLine.set(row.order_line_id, list)
    }
    if (row.scope === 'smt' && row.order_line_id) {
      confirmedSmtBoardByLine.set(row.order_line_id, row)
    }
    if (row.scope === 'post' && row.assembly_group_id) {
      confirmedPostBoardByGroup.set(row.assembly_group_id, row)
    }
  }

  const smtPlansByLine = new Map<string, SmtProductionPlan[]>()
  for (const plan of smtPlansResult.plans) {
    const list = smtPlansByLine.get(plan.orderLineId) ?? []
    list.push(plan)
    smtPlansByLine.set(plan.orderLineId, list)
  }

  const postPlansByGroup = new Map<string, PostProcessProductionPlan[]>()
  for (const plan of postPlansResult.plans) {
    const list = postPlansByGroup.get(plan.assemblyGroupId) ?? []
    list.push(plan)
    postPlansByGroup.set(plan.assemblyGroupId, list)
  }

  const [smtCountsResult, assemblyFetch, deliveryCountsResult, postCountsResult, onHandResult, pendingResult, bomEdges] =
    await Promise.all([
      fetchSmtCumulativeCounts(),
      fetchAssemblyGroups(productById),
      fetchDeliveryCumulativeCounts(),
      fetchPostProcessCumulativeCounts(),
      fetchOnHandByMaterialId(),
      fetchPendingInboundByMaterialId(),
      fetchBomEdges().catch(() => [] as Awaited<ReturnType<typeof fetchBomEdges>>),
    ])

  if (!smtCountsResult.ok) return smtCountsResult
  if (!assemblyFetch.ok) return assemblyFetch
  if (!deliveryCountsResult.ok) return deliveryCountsResult
  if (!postCountsResult.ok) return postCountsResult

  const onHandByMaterialId = onHandResult.ok ? onHandResult.onHandByMaterialId : new Map<string, number>()
  const pendingByMaterialId = pendingResult.ok
    ? pendingResult.pendingByMaterialId
    : new Map<string, number>()
  const latestDeliveryDateByMaterialId = pendingResult.ok
    ? pendingResult.latestDeliveryDateByMaterialId
    : new Map<string, string>()
  const edgesByParent = buildBomEdgesByParent(bomEdges)

  const bomStatusCache = new Map<string, MaterialInboundStatusInfo>()
  function bomStatusFor(productId: string, remainingQty: number) {
    const id = String(productId || '').trim()
    const key = `${id}:${Math.max(0, Math.floor(remainingQty))}`
    const cached = bomStatusCache.get(key)
    if (cached) return cached
    const info = resolveMaterialInboundStatus(
      id,
      remainingQty,
      edgesByParent,
      onHandByMaterialId,
      pendingByMaterialId,
      latestDeliveryDateByMaterialId,
    )
    bomStatusCache.set(key, info)
    return info
  }

  const todayYmd = todayYmdSeoul()
  const smtPlanBoundDates = smtPlansResult.plans.flatMap((plan) => [
    plan.plannedDate.slice(0, 10),
    (plan.plannedEndDate || plan.plannedDate).slice(0, 10),
  ])
  const postPlanBoundDates = postPlansResult.plans.flatMap((plan) => [
    plan.plannedDate.slice(0, 10),
    (plan.plannedEndDate || plan.plannedDate).slice(0, 10),
  ])
  const smtProgressDates = [...smtPlanBoundDates, todayYmd]
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
  const postProgressDates = [...postPlanBoundDates, todayYmd]
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
  const smtProgressResult =
    smtProgressDates.length > 0
      ? await fetchSmtPlanProgressRange(smtProgressDates[0]!, smtProgressDates[smtProgressDates.length - 1]!)
      : { ok: true as const, progress: {} as Record<string, number> }
  const postProgressResult =
    postProgressDates.length > 0
      ? await fetchPostProcessPlanProgressRange(
          postProgressDates[0]!,
          postProgressDates[postProgressDates.length - 1]!,
        )
      : { ok: true as const, progress: {} as Record<string, number> }
  const smtProgressByKey = smtProgressResult.ok ? smtProgressResult.progress : {}
  const postProgressByKey = postProgressResult.ok ? postProgressResult.progress : {}

  function sumProgressInRange(
    progress: Record<string, number>,
    startDate: string,
    endDate: string,
    buildKey: (ymd: string) => string,
  ) {
    const start = startDate.slice(0, 10)
    const end = (endDate || startDate).slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 0
    let total = 0
    let cursor = start
    let guard = 0
    while (cursor <= end && guard < 370) {
      total += Math.max(0, Math.floor(Number(progress[buildKey(cursor)]) || 0))
      cursor = addDaysYmd(cursor, 1)
      guard += 1
    }
    return total
  }

  const assemblyResult = assemblyFetch

  const allSmtOrderLines = buildProductionOrderLines(
    ordersResult.orders,
    '반제품',
    productById,
    'smt',
    quotesResult.quotes,
  )
  const smtOrders = excludeDeliveryCompleteProductionOrders(
    allSmtOrderLines,
    assemblyResult.groups,
    deliveryCountsResult.counts,
  )

  const postOrders = excludeDeliveryCompleteProductionOrders(
    buildPostProcessAssemblyLines(
      assemblyResult.groups,
      ordersResult.orders,
      productById,
      quotesResult.quotes,
    ),
    assemblyResult.groups,
    deliveryCountsResult.counts,
  )

  const groupIdByOrderLine = buildOrderLineToAssemblyGroupMap(assemblyResult.groups)
  const postGroupIds = new Set(
    postOrders.map((line) => line.assemblyGroupId || line.orderLineId).filter(Boolean),
  )
  const deliveryCounts = deliveryCountsResult.counts
  function shippedQtyForGroup(groupId: string) {
    return Math.max(0, Math.floor(Number(deliveryCounts[groupId]) || 0))
  }

  const productIdByOrderLine = new Map<string, string>()
  for (const order of ordersResult.orders) {
    for (const item of order.items || []) {
      const lineId = String(item.lineId || '').trim()
      if (!lineId) continue
      const productId = String(item.productId || '').trim()
      if (productId) productIdByOrderLine.set(lineId, productId)
    }
  }

  const smtPlanMetricsByLine = new Map(
    buildSmtPlanOrderCandidates(
      ordersResult.orders,
      smtOrders,
      smtCountsResult.counts,
      smtPlansResult.plans,
      { onlyUnplanned: false },
    ).map((candidate) => [candidate.orderLineId, candidate]),
  )

  const postPlanMetricsByGroup = new Map(
    buildPostProcessPlanOrderCandidates(
      ordersResult.orders,
      postOrders,
      postCountsResult.counts,
      postPlansResult.plans,
      { onlyUnplanned: false },
    ).map((candidate) => [candidate.assemblyGroupId, candidate]),
  )

  const rows: ProductionPlanBoardRow[] = []

  for (const line of smtOrders) {
    const productId =
      productIdByOrderLine.get(line.orderLineId) ||
      String(line.productCode || '').trim()
    let producedQty = 0
    let producedQtyTop: number | undefined
    let producedQtyBot: number | undefined
    if (line.splitPcbSides) {
      const top = resolveProductionSideCount(line, smtCountsResult.counts, 'TOP')
      const bot = resolveProductionSideCount(line, smtCountsResult.counts, 'BOT')
      producedQty = Math.min(top, bot)
      producedQtyTop = top
      producedQtyBot = bot
    } else {
      producedQty = resolveProductionSideCount(line, smtCountsResult.counts, 'SINGLE')
    }
    const remainingQty = Math.max(0, Math.floor(line.quantity) - producedQty)
    if (remainingQty <= 0) continue

    const daysUntilDelivery = computeDaysUntilDelivery(line.deliveryDate)

    const materialConfirms = confirmedMaterialByLine.get(line.orderLineId) ?? []
    const materialSchedules = materialConfirms.map((confirm) => ({
      ...scheduleFromConfirm(confirm),
      boardItemId: confirm.id,
    }))
    const materialPlannedTotal = sumPlannedQuantities(materialSchedules)
    const materialUnplanned = Math.max(0, remainingQty - materialPlannedTotal)
    const hint = mergeMaterialHint(
      materialPlannedTotal,
      remainingQty,
      bomStatusFor(productId, remainingQty),
    )

    const smtMetrics = smtPlanMetricsByLine.get(line.orderLineId)
    const shared = {
      orderId: line.orderId,
      orderNumber: line.orderNumber,
      customerPoNumber: line.customerPoNumber,
      customer: line.customer,
      deliveryDate: line.deliveryDate,
      daysUntilDelivery,
      productId,
      productName: line.productName,
      productCode: line.productCode,
      productKindLabel: line.productKindLabel,
      ...planProductFields(productId),
      workNumber: String(line.workNumber || '').trim(),
      targetId: line.orderLineId,
      splitPcbSides: line.splitPcbSides,
      orderQty: Math.floor(line.quantity),
      producedQty,
      ...(line.splitPcbSides
        ? {
            producedQtyTop,
            producedQtyBot,
            unplannedQtyTop: smtMetrics?.unplannedBySide.TOP ?? 0,
            unplannedQtyBot: smtMetrics?.unplannedBySide.BOT ?? 0,
          }
        : {}),
      remainingQty,
      shippedQty: shippedQtyForGroup(
        line.assemblyGroupId || groupIdByOrderLine.get(line.orderLineId) || '',
      ),
      postTargetId: (() => {
        const groupId = line.assemblyGroupId || groupIdByOrderLine.get(line.orderLineId) || ''
        return groupId && postGroupIds.has(groupId) ? groupId : undefined
      })(),
      ...hint,
    }

    if (!materialSchedules.length) {
      rows.push({
        key: productionPlanRowKey('material', line.orderLineId),
        scope: 'material',
        ...shared,
        status: 'waiting',
        rowKind: 'remainder',
        confirmedAt: '',
        confirmedByName: '',
        plannedDate: '',
        lineNo: null,
        team: '',
        pcbSide: 'SINGLE',
        plannedQuantity: null,
        plannedTotalQty: 0,
        unplannedQty: remainingQty,
      })
    } else {
      for (const schedule of materialSchedules) {
        rows.push({
          key: `${productionPlanRowKey('material', line.orderLineId)}:${schedule.boardItemId}`,
          scope: 'material',
          ...shared,
          status: 'confirmed',
          rowKind: 'schedule',
          confirmedAt: materialConfirms.find((entry) => entry.id === schedule.boardItemId)?.confirmed_at || '',
          confirmedByName:
            materialConfirms.find((entry) => entry.id === schedule.boardItemId)?.confirmed_by_name || '',
          plannedDate: schedule.plannedDate,
          plannedEndDate: schedule.plannedEndDate,
          lineNo: schedule.lineNo,
          team: schedule.team,
          pcbSide: schedule.pcbSide,
          plannedQuantity: schedule.plannedQuantity,
          plannedTotalQty: materialPlannedTotal,
          unplannedQty: materialUnplanned,
          boardItemId: schedule.boardItemId,
        })
      }
      appendRemainderRow(
        rows,
        { scope: 'material', ...shared },
        materialUnplanned,
      )
    }

    const smtPlans = smtPlansByLine.get(line.orderLineId) ?? []
    const smtBoardConfirm = confirmedSmtBoardByLine.get(line.orderLineId)
    const smtPlannedTotal = smtMetrics?.plannedTotal ?? 0
    let smtUnplanned = smtMetrics?.unplannedRemaining ?? remainingQty

    if (!smtPlans.length && smtBoardConfirm) {
      const legacySchedule = scheduleFromConfirm(smtBoardConfirm)
      smtUnplanned = Math.max(0, remainingQty - (legacySchedule.plannedQuantity ?? 0))
    }

    if (!smtPlans.length && smtBoardConfirm) {
      const schedule = scheduleFromConfirm(smtBoardConfirm)
      rows.push({
        key: `${productionPlanRowKey('smt', line.orderLineId)}:${smtBoardConfirm.id}`,
        scope: 'smt',
        ...shared,
        status: 'confirmed',
        rowKind: 'schedule',
        confirmedAt: smtBoardConfirm.confirmed_at || '',
        confirmedByName: smtBoardConfirm.confirmed_by_name || '',
        ...schedule,
        plannedTotalQty: schedule.plannedQuantity ?? 0,
        unplannedQty: smtUnplanned,
        boardItemId: smtBoardConfirm.id,
      })
      appendRemainderRow(rows, { scope: 'smt', ...shared }, smtUnplanned)
    } else if (!smtPlans.length) {
      rows.push({
        key: productionPlanRowKey('smt', line.orderLineId),
        scope: 'smt',
        ...shared,
        status: 'waiting',
        rowKind: 'remainder',
        confirmedAt: '',
        confirmedByName: '',
        plannedDate: '',
        lineNo: null,
        team: '',
        pcbSide: line.splitPcbSides ? 'TOP' : 'SINGLE',
        plannedQuantity: null,
        plannedTotalQty: 0,
        unplannedQty: smtUnplanned,
      })
    } else {
      for (const plan of smtPlans) {
        const planEnd = plan.plannedEndDate || plan.plannedDate
        rows.push({
          key: `${productionPlanRowKey('smt', line.orderLineId)}:${plan.id}`,
          scope: 'smt',
          ...shared,
          status: 'confirmed',
          rowKind: 'schedule',
          confirmedAt: plan.createdAt,
          confirmedByName: plan.createdByName,
          plannedDate: plan.plannedDate,
          plannedEndDate: planEnd,
          planStatus: plan.planStatus,
          lineNo: plan.lineNo,
          team: '',
          pcbSide: plan.pcbSide,
          plannedQuantity: plan.plannedQuantity,
          planProducedQty: sumProgressInRange(
            smtProgressByKey,
            plan.plannedDate,
            planEnd > todayYmd ? planEnd : todayYmd,
            (ymd) => buildSmtPlanProgressKey(plan.orderLineId, plan.pcbSide, plan.lineNo, ymd),
          ),
          plannedTotalQty: smtPlannedTotal,
          unplannedQty: smtUnplanned,
          planId: plan.id,
          note: plan.note || '',
        })
      }
      appendRemainderRow(rows, { scope: 'smt', ...shared }, smtUnplanned)
    }
  }

  for (const line of postOrders) {
    const groupId = line.assemblyGroupId || line.orderLineId
    const productId = String(
      assemblyResult.groups.find((g) => g.id === groupId)?.parentProductId ||
        line.productCode ||
        '',
    ).trim()
    const producedQty = resolveProductionCount(line, postCountsResult.counts)
    const remainingQty = Math.max(0, Math.floor(line.quantity) - producedQty)
    if (remainingQty <= 0) continue

    const confirm = confirmedPostBoardByGroup.get(groupId)
    const hint = mergeMaterialHint(0, remainingQty, bomStatusFor(productId, remainingQty))
    const daysUntilDelivery = computeDaysUntilDelivery(line.deliveryDate)

    const shared = {
      orderId: line.orderId,
      orderNumber: line.orderNumber,
      customerPoNumber: line.customerPoNumber,
      customer: line.customer,
      deliveryDate: line.deliveryDate,
      daysUntilDelivery,
      productId,
      productName: line.productName,
      productCode: line.productCode,
      productKindLabel: line.productKindLabel,
      ...planProductFields(productId),
      workNumber: String(line.workNumber || '').trim(),
      targetId: groupId,
      splitPcbSides: false,
      orderQty: Math.floor(line.quantity),
      producedQty,
      remainingQty,
      shippedQty: shippedQtyForGroup(groupId),
      ...hint,
    }

    const postMetrics = postPlanMetricsByGroup.get(groupId)
    const postPlans = postPlansByGroup.get(groupId) ?? []
    const postPlannedTotal = postMetrics?.plannedTotal ?? 0
    let postUnplanned = postMetrics?.unplannedRemaining ?? remainingQty

    if (!postPlans.length && confirm) {
      const legacySchedule = scheduleFromConfirm(confirm)
      postUnplanned = Math.max(0, remainingQty - (legacySchedule.plannedQuantity ?? 0))
    }

    if (!postPlans.length && confirm) {
      const schedule = scheduleFromConfirm(confirm)
      rows.push({
        key: `${productionPlanRowKey('post', groupId)}:${confirm.id}`,
        scope: 'post',
        ...shared,
        status: 'confirmed',
        rowKind: 'schedule',
        confirmedAt: confirm.confirmed_at || '',
        confirmedByName: confirm.confirmed_by_name || '',
        ...schedule,
        plannedTotalQty: schedule.plannedQuantity ?? 0,
        unplannedQty: postUnplanned,
        boardItemId: confirm.id,
      })
      appendRemainderRow(rows, { scope: 'post', ...shared }, postUnplanned)
    } else if (!postPlans.length) {
      rows.push({
        key: productionPlanRowKey('post', groupId),
        scope: 'post',
        ...shared,
        status: 'waiting',
        rowKind: 'remainder',
        confirmedAt: '',
        confirmedByName: '',
        plannedDate: '',
        lineNo: null,
        team: '',
        pcbSide: 'SINGLE',
        plannedQuantity: null,
        plannedTotalQty: 0,
        unplannedQty: postUnplanned,
      })
    } else {
      for (const plan of postPlans) {
        const planEnd = plan.plannedEndDate || plan.plannedDate
        rows.push({
          key: `${productionPlanRowKey('post', groupId)}:${plan.id}`,
          scope: 'post',
          ...shared,
          status: 'confirmed',
          rowKind: 'schedule',
          confirmedAt: plan.createdAt,
          confirmedByName: plan.createdByName,
          plannedDate: plan.plannedDate,
          plannedEndDate: planEnd,
          planStatus: plan.planStatus,
          lineNo: null,
          team: plan.team,
          pcbSide: 'SINGLE',
          plannedQuantity: plan.plannedQuantity,
          planProducedQty: sumProgressInRange(
            postProgressByKey,
            plan.plannedDate,
            planEnd > todayYmd ? planEnd : todayYmd,
            (ymd) => buildPostProcessPlanProgressKey(groupId, ymd, plan.team),
          ),
          plannedTotalQty: postPlannedTotal,
          unplannedQty: postUnplanned,
          planId: plan.id,
          note: plan.note || '',
        })
      }
      appendRemainderRow(rows, { scope: 'post', ...shared }, postUnplanned)
    }
  }

  for (const row of rows) {
    if (row.scope !== 'post') continue
    const smtEnd = getSmtPlannedEndDate(row.orderId, rows)
    if (smtEnd) row.smtPlannedEndDate = smtEnd
  }

  if (!options.includeLineEfficiency) {
    return {
      ok: true,
      data: { rows: sortProductionPlanRows(rows) },
    }
  }

  const [bomPointsByParent, smtLineCapacities] = await Promise.all([
    fetchBomSmdPointsByParent(),
    fetchSmtLineCapacities(),
  ])
  const orderById = new Map(ordersResult.orders.map((order) => [order.orderId, order]))
  const smtPointsByOrderLine: Record<string, SmtOrderLinePoints> = {}
  for (const line of allSmtOrderLines) {
    const order = orderById.get(line.orderId)
    const productId = String(
      productIdByOrderLine.get(line.orderLineId) || line.productId || '',
    ).trim()
    const product = productById[productId]
    const resolved = resolveSmtOrderLinePointsPerUnit({
      bomPoints: bomPointsByParent.get(productId) ?? 0,
      product,
      customer: order?.customer || line.customer,
      quotes: quotesResult.quotes,
    })
    if (!resolved) continue
    smtPointsByOrderLine[line.orderLineId] = {
      ...resolved,
      ...splitPointsBySide(resolved.pointsPerUnit, line.splitPcbSides, product?.productionStd),
    }
  }

  return {
    ok: true,
    data: { rows: sortProductionPlanRows(rows), smtPointsByOrderLine, smtLineCapacities },
  }
}

function normalizeMatchText(value: string | null | undefined) {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s\-_./()[\]]+/g, '')
}

/** BOM 점수 우선, 없으면 고객사+품목의 최신 견적 보드 점수 */
function resolveSmtOrderLinePointsPerUnit(input: {
  bomPoints: number
  product: Product | undefined
  customer: string
  quotes: QuoteListItem[]
}): Pick<SmtOrderLinePoints, 'pointsPerUnit' | 'source'> | null {
  if (input.bomPoints > 0) return { pointsPerUnit: input.bomPoints, source: 'bom' }
  const product = input.product
  if (!product) return null

  const latestQuoteId = findQuoteUnitPriceOptions(input.quotes, input.customer, product)[0]?.quoteId
  if (!latestQuoteId) return null
  const quote = input.quotes.find((entry) => entry.quoteId === latestQuoteId)
  const boards = (quote?.detailInfo?.inputs?.smt?.pcbBoards || []).filter(
    (board) => quoteBoardPlacementPoints(board) > 0,
  )
  if (!boards.length) return null

  const name = normalizeMatchText(product.productName)
  const code = normalizeMatchText(product.productCode)
  const matched = boards.find((board) => {
    const pcbName = normalizeMatchText(board.pcbName)
    if (!pcbName) return false
    return (
      (name && (pcbName.includes(name) || name.includes(pcbName))) ||
      (code && (pcbName.includes(code) || code.includes(pcbName)))
    )
  })
  const board = matched ?? (boards.length === 1 ? boards[0] : null)
  if (!board) return null
  return { pointsPerUnit: quoteBoardPlacementPoints(board), source: 'quote' }
}

export async function confirmProductionPlanItem(
  input: ConfirmProductionPlanScheduleInput,
): Promise<ConfirmProductionPlanResult> {
  const gate = await assertCanWrite({ module: 'production_plan', action: 'create' })
  if (!gate.ok) return gate

  const scope = input.scope
  const orderId = input.orderId.trim()
  const targetId = input.targetId.trim()
  const plannedDate = String(input.plannedDate || '').trim().slice(0, 10)
  const plannedEndDate = String(input.plannedEndDate || plannedDate).trim().slice(0, 10)
  const planStatus = 'confirmed' as const
  const plannedQuantity = Math.floor(Number(input.plannedQuantity) || 0)
  const note = input.note?.trim() || ''

  if (!orderId || !targetId) {
    return { ok: false, reason: 'validation', detail: '발주서·대상이 올바르지 않습니다.' }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) {
    return { ok: false, reason: 'validation', detail: '계획일을 선택하세요.' }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plannedEndDate)) {
    return { ok: false, reason: 'validation', detail: '종료일을 선택하세요.' }
  }
  if (plannedEndDate < plannedDate) {
    return { ok: false, reason: 'validation', detail: '종료일은 시작일 이후여야 합니다.' }
  }
  if (plannedQuantity < 1) {
    return { ok: false, reason: 'validation', detail: '계획 수량은 1 이상이어야 합니다.' }
  }

  if (scope === 'smt') {
    const lineNo = Math.floor(Number(input.lineNo) || 0)
    const pcbSide = normalizeBoardPcbSide(input.pcbSide)
    if (lineNo < 1 || lineNo > 7) {
      return { ok: false, reason: 'validation', detail: 'SMT 라인을 선택하세요 (1~7).' }
    }

    const sides =
      pcbSide === 'BOTH' ? (['TOP', 'BOT'] as const) : ([pcbSide === 'TOP' || pcbSide === 'BOT' ? pcbSide : 'SINGLE'] as const)

    for (const side of sides) {
      const planResult = await upsertSmtProductionPlan({
        id: side === sides[0] ? input.planId : undefined,
        orderId,
        orderLineId: targetId,
        plannedDate,
        plannedEndDate,
        planStatus,
        lineNo,
        pcbSide: side,
        plannedQuantity,
        note,
      })
      if (!planResult.ok) {
        return {
          ok: false,
          reason: planResult.reason === 'auth' ? 'auth' : planResult.reason === 'validation' ? 'validation' : 'query',
          detail: planResult.detail,
        }
      }
    }

    // SMT는 smt_production_plans가 SSoT — board_items 이중 저장 안 함
    return { ok: true }
  }

  if (scope === 'material') {
    return saveBoardConfirmation({
      scope: 'material',
      orderId,
      targetId,
      plannedDate,
      plannedEndDate,
      plannedQuantity,
      lineNo: null,
      team: '',
      pcbSide: 'SINGLE',
      note,
      boardItemId: input.boardItemId,
      createBoardIfMissing: true,
    })
  }

  const team = normalizePostProcessTeam(input.team)
  const planResult = await upsertPostProcessProductionPlan({
    id: input.planId,
    orderId,
    assemblyGroupId: targetId,
    plannedDate,
    plannedEndDate,
    planStatus,
    team,
    plannedQuantity,
    note,
  })
  if (!planResult.ok) {
    return {
      ok: false,
      reason: planResult.reason === 'auth' ? 'auth' : planResult.reason === 'validation' ? 'validation' : 'query',
      detail: planResult.detail,
    }
  }

  // 후공정도 post_process_production_plans가 SSoT
  return { ok: true }
}

async function saveBoardConfirmation(input: {
  scope: ProductionPlanScope
  orderId: string
  targetId: string
  plannedDate: string
  plannedEndDate?: string
  plannedQuantity: number
  lineNo: number | null
  team: string
  pcbSide: ProductionPlanPcbSide
  note: string
  boardItemId?: string
  createBoardIfMissing?: boolean
}): Promise<ConfirmProductionPlanResult> {
  const result = await saveBoardConfirmationOnce(input, true)
  if (!result.ok && result.detail.includes('planned_end_date')) {
    return saveBoardConfirmationOnce(input, false)
  }
  return result
}

async function saveBoardConfirmationOnce(
  input: Parameters<typeof saveBoardConfirmation>[0],
  withEndDate: boolean,
): Promise<ConfirmProductionPlanResult> {
  const createdBy = await resolveCreatedBySnapshot()
  const supabase = createSupabaseClient()
  const scope = input.scope

  const schedulePayload: Record<string, unknown> = {
    ...(withEndDate ? { planned_end_date: input.plannedEndDate || input.plannedDate } : {}),
    status: 'confirmed',
    confirmed_at: new Date().toISOString(),
    confirmed_by: createdBy.createdBy,
    confirmed_by_name: createdBy.createdByName,
    planned_date: input.plannedDate,
    line_no: input.lineNo,
    team: input.team || null,
    pcb_side: input.pcbSide,
    planned_quantity: input.plannedQuantity,
    note: input.note,
  }

  if (input.boardItemId) {
    const { error } = await supabase
      .from('production_plan_board_items')
      .update(schedulePayload)
      .eq('id', input.boardItemId)

    if (
      error &&
      (error.message.includes('planned_date') ||
        error.message.includes('line_no') ||
        error.message.includes('pcb_side'))
    ) {
      return {
        ok: false,
        reason: 'query',
        detail:
          '배정 컬럼이 없습니다. Supabase에서 migrate-production-plan-board-schedule.sql 을 실행하세요.',
      }
    }
    if (error) return { ok: false, reason: 'query', detail: error.message }
    return { ok: true }
  }

  if (scope === 'material') {
    const insertRow = {
      scope: 'material' as const,
      order_id: input.orderId,
      order_line_id: input.targetId,
      assembly_group_id: null,
      ...schedulePayload,
    }
    const { error } = await supabase.from('production_plan_board_items').insert(insertRow)
    if (error) {
      if (isMissingProductionPlanBoardTable(error.message)) {
        return {
          ok: false,
          reason: 'query',
          detail:
            'production_plan_board_items 테이블이 없습니다. Supabase에서 migrate-production-plan-board.sql 을 실행하세요.',
        }
      }
      if (
        error.message.includes('scope') ||
        error.message.toLowerCase().includes('check') ||
        error.message.includes('production_plan_board_scope_ref') ||
        error.code === '23505'
      ) {
        return {
          ok: false,
          reason: 'query',
          detail:
            '자재 분할 배정을 위해 Supabase에서 migrate-production-plan-board-material-split.sql 을 실행하세요.',
        }
      }
      return { ok: false, reason: 'query', detail: error.message }
    }
    return { ok: true }
  }

  if (!input.createBoardIfMissing) {
    return { ok: true }
  }

  const existingQuery =
    scope === 'post'
      ? supabase
          .from('production_plan_board_items')
          .select('id')
          .eq('scope', 'post')
          .eq('assembly_group_id', input.targetId)
          .maybeSingle()
      : supabase
          .from('production_plan_board_items')
          .select('id')
          .eq('scope', scope)
          .eq('order_line_id', input.targetId)
          .maybeSingle()

  const existing = await existingQuery
  if (existing.error) {
    if (isMissingProductionPlanBoardTable(existing.error.message)) {
      return {
        ok: false,
        reason: 'query',
        detail:
          'production_plan_board_items 테이블이 없습니다. Supabase에서 migrate-production-plan-board.sql 을 실행하세요.',
      }
    }
    return { ok: false, reason: 'query', detail: existing.error.message }
  }

  if (existing.data?.id) {
    return { ok: true }
  }

  const insertRow: Record<string, unknown> =
    scope === 'post'
      ? {
          scope: 'post',
          order_id: input.orderId,
          order_line_id: null,
          assembly_group_id: input.targetId,
          ...schedulePayload,
        }
      : {
          scope,
          order_id: input.orderId,
          order_line_id: input.targetId,
          assembly_group_id: null,
          ...schedulePayload,
        }

  const { error } = await supabase.from('production_plan_board_items').insert(insertRow)
  if (error) {
    if (isMissingProductionPlanBoardTable(error.message)) {
      return {
        ok: false,
        reason: 'query',
        detail:
          'production_plan_board_items 테이블이 없습니다. Supabase에서 migrate-production-plan-board.sql 을 실행하세요.',
      }
    }
    if (error.code === '23505' || error.message.toLowerCase().includes('duplicate')) {
      return { ok: true }
    }
    return { ok: false, reason: 'query', detail: error.message }
  }

  return { ok: true }
}

async function cleanupOrphanBoardRow(
  scope: ProductionPlanScope,
  targetId: string,
): Promise<void> {
  const supabase = createSupabaseClient()

  if (scope === 'smt') {
    const { count } = await supabase
      .from('smt_production_plans')
      .select('id', { count: 'exact', head: true })
      .eq('order_line_id', targetId)
    if ((count ?? 0) === 0) {
      await supabase
        .from('production_plan_board_items')
        .delete()
        .eq('scope', 'smt')
        .eq('order_line_id', targetId)
    }
    return
  }

  if (scope === 'post') {
    const { count } = await supabase
      .from('post_process_production_plans')
      .select('id', { count: 'exact', head: true })
      .eq('assembly_group_id', targetId)
    if ((count ?? 0) === 0) {
      await supabase
        .from('production_plan_board_items')
        .delete()
        .eq('scope', 'post')
        .eq('assembly_group_id', targetId)
    }
  }
}

export async function unconfirmProductionPlanItem(input: {
  scope: ProductionPlanScope
  targetId: string
  planId?: string
  boardItemId?: string
}): Promise<ConfirmProductionPlanResult> {
  const gate = await assertCanWrite({ module: 'production_plan', action: 'update' })
  if (!gate.ok) return gate

  const targetId = input.targetId.trim()
  if (!targetId) {
    return { ok: false, reason: 'validation', detail: '대상이 올바르지 않습니다.' }
  }

  const supabase = createSupabaseClient()

  if (input.planId) {
    if (input.scope === 'smt') {
      const result = await deleteSmtProductionPlan(input.planId)
      if (!result.ok) {
        return {
          ok: false,
          reason: result.reason === 'auth' ? 'auth' : 'query',
          detail: result.detail,
        }
      }
    } else if (input.scope === 'post') {
      const result = await deletePostProcessProductionPlan(input.planId)
      if (!result.ok) {
        return {
          ok: false,
          reason: result.reason === 'auth' ? 'auth' : 'query',
          detail: result.detail,
        }
      }
    }

    if (input.boardItemId) {
      await supabase.from('production_plan_board_items').delete().eq('id', input.boardItemId)
    }

    await cleanupOrphanBoardRow(input.scope, targetId)
    return { ok: true }
  }

  if (input.boardItemId) {
    const { error } = await supabase
      .from('production_plan_board_items')
      .delete()
      .eq('id', input.boardItemId)
    if (error) {
      if (isMissingProductionPlanBoardTable(error.message)) {
        return {
          ok: false,
          reason: 'query',
          detail:
            'production_plan_board_items 테이블이 없습니다. Supabase에서 migrate-production-plan-board.sql 을 실행하세요.',
        }
      }
      return { ok: false, reason: 'query', detail: error.message }
    }
    return { ok: true }
  }

  // 레거시: planId·boardItemId 없이 targetId만으로 삭제
  const boardSelect =
    input.scope === 'post'
      ? await supabase
          .from('production_plan_board_items')
          .select('planned_date, team')
          .eq('scope', 'post')
          .eq('assembly_group_id', targetId)
          .maybeSingle()
      : await supabase
          .from('production_plan_board_items')
          .select('planned_date, line_no, pcb_side')
          .eq('scope', input.scope)
          .eq('order_line_id', targetId)
          .maybeSingle()

  if (boardSelect.error && !isMissingProductionPlanBoardTable(boardSelect.error.message)) {
    // schedule columns missing — still delete board row
  } else if (boardSelect.data) {
    const plannedDate = String(boardSelect.data.planned_date || '').slice(0, 10)
    if (input.scope === 'smt' && plannedDate) {
      const lineNo = Math.floor(Number((boardSelect.data as { line_no?: number }).line_no) || 0)
      let del = supabase
        .from('smt_production_plans')
        .delete()
        .eq('order_line_id', targetId)
        .eq('planned_date', plannedDate)
      if (lineNo >= 1) del = del.eq('line_no', lineNo)
      await del
    }
    if (input.scope === 'post' && plannedDate) {
      const team = normalizePostProcessTeam((boardSelect.data as { team?: string }).team)
      await supabase
        .from('post_process_production_plans')
        .delete()
        .eq('assembly_group_id', targetId)
        .eq('planned_date', plannedDate)
        .eq('team', team)
    }
  }

  const query =
    input.scope === 'post'
      ? supabase
          .from('production_plan_board_items')
          .delete()
          .eq('scope', 'post')
          .eq('assembly_group_id', targetId)
      : supabase
          .from('production_plan_board_items')
          .delete()
          .eq('scope', input.scope)
          .eq('order_line_id', targetId)

  const { error } = await query
  if (error) {
    if (isMissingProductionPlanBoardTable(error.message)) {
      return {
        ok: false,
        reason: 'query',
        detail:
          'production_plan_board_items 테이블이 없습니다. Supabase에서 migrate-production-plan-board.sql 을 실행하세요.',
      }
    }
    return { ok: false, reason: 'query', detail: error.message }
  }

  return { ok: true }
}
