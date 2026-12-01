'use client'

import { EmptyListState } from '@/components/ui/empty-list-state'
import { StatusBadge } from '@/components/ui/status-badge'
import {
  ERP_TABLE_HEAD_CLASS,
  ERP_TABLE_SCROLL_CLASS,
  ERP_TABLE_TD_WRAP_CLASS,
  ERP_TABLE_WRAP_CLASS,
} from '@/lib/ui/tokens'
import {
  type Item,
  type ItemCategory,
  isProductItemCategory,
} from '@/lib/items/types'
import {
  displayItemDipUnitPrice,
  displayItemProcessingUnitPrice,
  displayItemSmdUnitPrice,
  formatItemDisplayCode,
  formatItemPcbSideModeLabel,
  formatItemProductionProcessLabel,
  formatItemUnitPrice,
} from '@/lib/items/utils'

type ItemListTableProps = {
  items: Item[]
  emptyMessage: string
  onSelectItem?: (item: Item) => void
  /** BOM 배지 클릭 — 반제품·조립제품 */
  onSelectBom?: (item: Item) => void
  /** parentProductId → BOM 등록 여부 */
  bomRegisteredByItemId?: Map<string, boolean>
  /** 반제품·조립제품 — 버전·생산공정 표시, 패키지·사양·MPN 숨김 */
  categoryFilter?: ItemCategory | 'all'
}

function cell(value: string) {
  const trimmed = value.trim()
  return trimmed || '-'
}

function productionProcessCell(item: Item) {
  return cell(formatItemProductionProcessLabel(item))
}

function moneyCell(amount: number) {
  return (
    <td className="whitespace-nowrap px-3 py-2.5 text-right text-sm tabular-nums text-slate-800">
      {amount > 0 ? formatItemUnitPrice(amount) : '-'}
    </td>
  )
}

export function ItemListTable({
  items,
  emptyMessage,
  onSelectItem,
  onSelectBom,
  bomRegisteredByItemId,
  categoryFilter = 'all',
}: ItemListTableProps) {
  const showProductColumns =
    categoryFilter !== 'all' && isProductItemCategory(categoryFilter)
  const hideMaterialDetailColumns = showProductColumns
  /** 반제품·조립제품 탭 — 사용여부 왼쪽에 BOM 상태 */
  const showBomColumn = showProductColumns && Boolean(bomRegisteredByItemId)
  /** 반제품은 SMD·후공정 단가로 공정 파악 가능 — 목록에서 생산 공정 컬럼 생략 */
  const showProductionProcessColumn = categoryFilter === 'all' || categoryFilter === 4
  const showPcbSideColumn = categoryFilter === 'all' || categoryFilter === 3

  const showBoardGroupColumn = showProductColumns

  const tableMinWidth = showProductColumns
    ? showPcbSideColumn
      ? showBomColumn
        ? 'min-w-[1396px]'
        : 'min-w-[1308px]'
      : showBomColumn
        ? 'min-w-[1296px]'
        : 'min-w-[1208px]'
    : showProductionProcessColumn
      ? 'min-w-[1380px]'
      : 'min-w-[1180px]'

  if (!items.length) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <EmptyListState message={emptyMessage} />
      </div>
    )
  }

  return (
    <div className={ERP_TABLE_WRAP_CLASS}>
      <div className={ERP_TABLE_SCROLL_CLASS}>
        <table className={`erp-data-table w-full table-fixed border-collapse ${tableMinWidth}`}>
          <colgroup>
            <col className="w-[120px]" />
            <col className="w-[120px]" />
            <col className="w-[200px]" />
            {showProductColumns ? <col className="w-[88px]" /> : null}
            {showProductColumns ? (
              <>
                {showProductionProcessColumn ? <col className="w-[108px]" /> : null}
                {showPcbSideColumn ? <col className="w-[72px]" /> : null}
                {showBoardGroupColumn ? <col className="w-[100px]" /> : null}
                <col className="w-[88px]" />
                <col className="w-[88px]" />
                <col className="w-[88px]" />
              </>
            ) : null}
            {hideMaterialDetailColumns ? null : (
              <>
                <col className="w-[100px]" />
                <col className="w-[120px]" />
                <col className="w-[180px]" />
                <col className="w-[160px]" />
              </>
            )}
            {!showProductColumns && showProductionProcessColumn ? (
              <>
                <col className="w-[108px]" />
                {showPcbSideColumn ? <col className="w-[72px]" /> : null}
                <col className="w-[88px]" />
                <col className="w-[88px]" />
                <col className="w-[88px]" />
              </>
            ) : null}
            {showBomColumn ? <col className="w-[88px]" /> : null}
            <col className="w-[88px]" />
          </colgroup>
          <thead className={ERP_TABLE_HEAD_CLASS}>
            <tr>
              <th className="px-3 py-2.5 text-left">고객사명</th>
              <th className="px-3 py-2.5 text-left">품목코드</th>
              <th className="px-3 py-2.5 text-left">품목명</th>
              {showProductColumns ? (
                <th className="px-3 py-2.5 text-center">버전</th>
              ) : null}
              {showProductColumns ? (
                <>
                  {showProductionProcessColumn ? (
                    <th className="px-3 py-2.5 text-center">생산 공정</th>
                  ) : null}
                  {showPcbSideColumn ? <th className="px-3 py-2.5 text-center">면</th> : null}
                  {showBoardGroupColumn ? (
                    <th className="px-3 py-2.5 text-left">보드 묶음</th>
                  ) : null}
                  <th className="px-3 py-2.5 text-right">SMD</th>
                  <th className="px-3 py-2.5 text-right">후공정</th>
                  <th className="px-3 py-2.5 text-right">가공비</th>
                </>
              ) : null}
              {hideMaterialDetailColumns ? null : (
                <>
                  <th className="px-3 py-2.5 text-center">공정구분</th>
                  <th className="px-3 py-2.5 text-left">패키지</th>
                  <th className="px-3 py-2.5 text-left">사양</th>
                  <th className="px-3 py-2.5 text-left">MPN</th>
                </>
              )}
              {!showProductColumns && showProductionProcessColumn ? (
                <>
                  <th className="px-3 py-2.5 text-center">생산 공정</th>
                  {showPcbSideColumn ? <th className="px-3 py-2.5 text-center">면</th> : null}
                  <th className="px-3 py-2.5 text-right">SMD</th>
                  <th className="px-3 py-2.5 text-right">후공정</th>
                  <th className="px-3 py-2.5 text-right">가공비</th>
                </>
              ) : null}
              {showBomColumn ? <th className="px-3 py-2.5 text-center">BOM</th> : null}
              <th className="px-3 py-2.5 text-center">사용여부</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr
                key={item.id}
                onClick={() => onSelectItem?.(item)}
                className={`border-t border-slate-100 hover:bg-slate-50/80 ${
                  onSelectItem ? 'cursor-pointer' : ''
                }`}
              >
                <td className={`px-3 py-2.5 text-sm text-slate-800 ${ERP_TABLE_TD_WRAP_CLASS}`}>
                  {cell(item.customerName)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm font-semibold text-slate-800">
                  {cell(formatItemDisplayCode(item))}
                </td>
                <td className={`px-3 py-2.5 text-sm font-medium text-slate-900 ${ERP_TABLE_TD_WRAP_CLASS}`}>
                  {cell(item.name)}
                </td>
                {showProductColumns ? (
                  <td className="whitespace-nowrap px-3 py-2.5 text-center font-mono text-sm text-slate-700">
                    {cell(item.version)}
                  </td>
                ) : null}
                {showProductColumns ? (
                  <>
                    {showProductionProcessColumn ? (
                      <td className="whitespace-nowrap px-3 py-2.5 text-center text-sm text-slate-700">
                        {productionProcessCell(item)}
                      </td>
                    ) : null}
                    {showPcbSideColumn ? (
                      <td className="whitespace-nowrap px-3 py-2.5 text-center text-sm text-slate-700">
                        {cell(formatItemPcbSideModeLabel(item.pcbSideMode))}
                      </td>
                    ) : null}
                    {showBoardGroupColumn ? (
                      <td
                        className={`px-3 py-2.5 font-mono text-xs text-slate-700 ${ERP_TABLE_TD_WRAP_CLASS}`}
                      >
                        {cell(item.boardGroupKey)}
                      </td>
                    ) : null}
                    {moneyCell(displayItemSmdUnitPrice(item))}
                    {moneyCell(displayItemDipUnitPrice(item))}
                    {moneyCell(displayItemProcessingUnitPrice(item))}
                  </>
                ) : null}
                {hideMaterialDetailColumns ? null : (
                  <>
                    <td className="whitespace-nowrap px-3 py-2.5 text-center text-sm text-slate-700">
                      {cell(item.materialType)}
                    </td>
                    <td className={`px-3 py-2.5 text-sm text-slate-700 ${ERP_TABLE_TD_WRAP_CLASS}`}>
                      {cell(item.package)}
                    </td>
                    <td className={`px-3 py-2.5 text-sm text-slate-700 ${ERP_TABLE_TD_WRAP_CLASS}`}>
                      {cell(item.specification)}
                    </td>
                    <td className={`px-3 py-2.5 font-mono text-sm text-slate-700 ${ERP_TABLE_TD_WRAP_CLASS}`}>
                      {cell(item.mpn)}
                    </td>
                  </>
                )}
                {!showProductColumns && showProductionProcessColumn ? (
                  <>
                    <td className="whitespace-nowrap px-3 py-2.5 text-center text-sm text-slate-700">
                      {productionProcessCell(item)}
                    </td>
                    {showPcbSideColumn ? (
                      <td className="whitespace-nowrap px-3 py-2.5 text-center text-sm text-slate-700">
                        {cell(formatItemPcbSideModeLabel(item.pcbSideMode))}
                      </td>
                    ) : null}
                    {moneyCell(displayItemSmdUnitPrice(item))}
                    {moneyCell(displayItemDipUnitPrice(item))}
                    {moneyCell(displayItemProcessingUnitPrice(item))}
                  </>
                ) : null}
                {showBomColumn ? (
                  <td className="whitespace-nowrap px-3 py-2.5 text-center">
                    {(() => {
                      const registered = bomRegisteredByItemId?.get(item.id) === true
                      return (
                        <button
                          type="button"
                          title={registered ? 'BOM 수정' : 'BOM 등록'}
                          onClick={(event) => {
                            event.stopPropagation()
                            onSelectBom?.(item)
                          }}
                          className="inline-flex rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                        >
                          <StatusBadge
                            label={registered ? '등록완료' : '미등록'}
                            tone={registered ? 'success' : 'warning'}
                          />
                        </button>
                      )
                    })()}
                  </td>
                ) : null}
                <td className="whitespace-nowrap px-3 py-2.5 text-center">
                  <StatusBadge
                    label={item.isActive === false ? '사용중지' : '사용중'}
                    tone={item.isActive === false ? 'neutral' : 'success'}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
