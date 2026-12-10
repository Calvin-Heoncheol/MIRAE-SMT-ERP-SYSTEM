import { createSupabaseClient } from '@/lib/supabase'
import { fetchMaterialOrderAllocations } from '@/lib/materials/allocations/repository'
import { isMissingMaterialInboundTable } from '@/lib/materials/inbound/repository'
import { isMissingMaterialOutboundTable } from '@/lib/materials/outbound/repository'
import { isMissingMaterialsTable } from '@/lib/materials/repository'
import { mapItemRowToMaterial } from '@/lib/materials/utils'
import { isMissingMaterialPurchaseOrdersTable } from '@/lib/materials/purchase-orders/repository'
import type { MaterialInventoryRow, MaterialPurchaseOrderLineAggregateRecord } from './types'
import {
  aggregateInventoryMovements,
  aggregatePendingInboundByMaterialId,
  mergeMaterialInventoryRows,
  type InventoryMovementLine,
} from './utils'
import { fetchOnHandByMaterialId } from './stock'

export type FetchMaterialInventoryResult =
  | { ok: true; rows: MaterialInventoryRow[] }
  | { ok: false; reason: 'env' | 'query'; detail: string }

function missingEnvResult(): Extract<FetchMaterialInventoryResult, { ok: false }> {
  return {
    ok: false,
    reason: 'env',
    detail: 'NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY 가 없습니다.',
  }
}

export function isMissingMaterialInventoryTables(detail: string) {
  return (
    isMissingMaterialsTable(detail) ||
    isMissingMaterialPurchaseOrdersTable(detail) ||
    isMissingMaterialInboundTable(detail) ||
    isMissingMaterialOutboundTable(detail)
  )
}

async function fetchCustomerNamesById(
  supabase: ReturnType<typeof createSupabaseClient>,
  customerIds: string[],
) {
  const names = new Map<string, string>()
  const ids = [...new Set(customerIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) return names

  const chunkSize = 100
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize)
    const { data, error } = await supabase
      .from('business_partners')
      .select('id, name')
      .in('id', chunk)
    if (error) break
    for (const row of data || []) {
      const id = String(row.id || '').trim()
      if (id) names.set(id, String(row.name || '').trim())
    }
  }

  return names
}

const MOVEMENT_PAGE_SIZE = 1000

async function fetchInventoryMovementLines(
  supabase: ReturnType<typeof createSupabaseClient>,
): Promise<{ ok: true; lines: InventoryMovementLine[] } | { ok: false; detail: string }> {
  const lines: InventoryMovementLine[] = []

  for (let from = 0; ; from += MOVEMENT_PAGE_SIZE) {
    const to = from + MOVEMENT_PAGE_SIZE - 1
    const { data, error } = await supabase
      .from('material_inbound_lines')
      .select('material_id, quantity')
      .order('id', { ascending: true })
      .range(from, to)
    if (error) return { ok: false, detail: error.message }
    const rows = data || []
    for (const row of rows) {
      lines.push({
        materialId: String(row.material_id || ''),
        quantity: Number(row.quantity) || 0,
      })
    }
    if (rows.length < MOVEMENT_PAGE_SIZE) break
  }

  const outboundLines: { materialId: string; quantity: number; outboundId: string }[] = []
  for (let from = 0; ; from += MOVEMENT_PAGE_SIZE) {
    const to = from + MOVEMENT_PAGE_SIZE - 1
    const { data, error } = await supabase
      .from('material_outbound_lines')
      .select('material_id, quantity, outbound_id')
      .order('id', { ascending: true })
      .range(from, to)
    if (error) return { ok: false, detail: error.message }
    const rows = data || []
    for (const row of rows) {
      outboundLines.push({
        materialId: String(row.material_id || ''),
        quantity: Number(row.quantity) || 0,
        outboundId: String(row.outbound_id || '').trim(),
      })
    }
    if (rows.length < MOVEMENT_PAGE_SIZE) break
  }

  const outboundTypeById = new Map<string, string>()
  const outboundIds = [...new Set(outboundLines.map((line) => line.outboundId).filter(Boolean))]
  for (let offset = 0; offset < outboundIds.length; offset += 100) {
    const chunk = outboundIds.slice(offset, offset + 100)
    const { data, error } = await supabase
      .from('material_outbound_records')
      .select('id, outbound_type')
      .in('id', chunk)
    if (error) return { ok: false, detail: error.message }
    for (const row of data || []) {
      outboundTypeById.set(String(row.id || '').trim(), String(row.outbound_type || ''))
    }
  }

  for (const line of outboundLines) {
    lines.push({
      materialId: line.materialId,
      quantity: line.quantity,
      outboundType: outboundTypeById.get(line.outboundId) || 'production',
    })
  }

  return { ok: true, lines }
}

export async function fetchMaterialInventoryStatus(): Promise<FetchMaterialInventoryResult> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return missingEnvResult()
  }

  try {
    const supabase = createSupabaseClient()

    const [materialsResult, linesResult, onHandResult, allocationsResult, movementsResult] =
      await Promise.all([
      supabase
        .from('items')
        .select('*')
        .in('item_category', [1, 2])
        .order('name', { ascending: true }),
      supabase
        .from('material_purchase_order_lines')
        .select('material_id, quantity, inbound_quantity')
        .not('material_id', 'is', null),
      fetchOnHandByMaterialId(),
      fetchMaterialOrderAllocations(),
      fetchInventoryMovementLines(supabase),
    ])

    if (materialsResult.error) {
      return { ok: false, reason: 'query', detail: materialsResult.error.message }
    }

    if (linesResult.error) {
      return { ok: false, reason: 'query', detail: linesResult.error.message }
    }

    if (!onHandResult.ok) {
      return { ok: false, reason: 'query', detail: onHandResult.detail }
    }

    if (!movementsResult.ok) {
      return { ok: false, reason: 'query', detail: movementsResult.detail }
    }

    const itemRows = materialsResult.data || []
    const customerNames = await fetchCustomerNamesById(
      supabase,
      itemRows.map((row) => String(row.customer_id || '')),
    )

    const materials = itemRows.map((row) => {
      const material = mapItemRowToMaterial(row)
      const customerId = String(row.customer_id || '').trim()
      const customerName = customerNames.get(customerId) || material.customer
      return { ...material, customer: customerName }
    })
    const { pendingByMaterialId } = aggregatePendingInboundByMaterialId(
      (linesResult.data || []) as MaterialPurchaseOrderLineAggregateRecord[],
    )

    const reservedByMaterialId = new Map<string, number>()
    if (allocationsResult.ok) {
      for (const row of allocationsResult.allocations) {
        reservedByMaterialId.set(
          row.materialId,
          (reservedByMaterialId.get(row.materialId) ?? 0) + row.reservedQty,
        )
      }
    }

    const rows = mergeMaterialInventoryRows(
      materials,
      pendingByMaterialId,
      onHandResult.onHandByMaterialId,
      reservedByMaterialId,
      aggregateInventoryMovements(movementsResult.lines),
    )

    return { ok: true, rows }
  } catch (error) {
    return {
      ok: false,
      reason: 'query',
      detail: error instanceof Error ? error.message : String(error),
    }
  }
}
