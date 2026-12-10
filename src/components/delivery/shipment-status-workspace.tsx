'use client'

import { useEffect, useMemo, useState } from 'react'
import { EmptyListState } from '@/components/ui/empty-list-state'
import { FetchErrorBanner } from '@/components/ui/fetch-error-banner'
import { PageShell } from '@/components/ui/page-shell'
import { WorkspaceHeader } from '@/components/ui/workspace-header'
import {
  classifyShipmentStatusRow,
  collectShipmentMonthHits,
  getShipmentDailyColumns,
  matchesShipmentDailyMonth,
  matchesShipmentStatusSearch,
  remainingShipmentQuantity,
  sumShipmentsByDate,
  type ShipmentStatusRow,
} from '@/lib/delivery/shipment-status'
import type { FetchShipmentStatusResult } from '@/lib/delivery/shipment-status-repository'
import { todayYmdSeoul } from '@/lib/orders/utils'
import {
  addMonthsYmd,
  formatMonthLabel,
  getMonthStartYmd,
} from '@/lib/production-plan/calendar'
import { ERP_CODE_TEXT_CLASS, ERP_MODULE_ACCENT, formatEmptyListMessage } from '@/lib/ui/tokens'

type ShipmentStatusWorkspaceProps = {
  result: FetchShipmentStatusResult
}

function MonthNav({
  monthStart,
  onChange,
}: {
  monthStart: string
  onChange: (next: string) => void
}) {
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => onChange(addMonthsYmd(monthStart, -1))}
        aria-label="이전 달"
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-base font-semibold text-slate-600 hover:bg-slate-50"
      >
        ‹
      </button>
      <p className="min-w-[7.5rem] px-1 text-center text-sm font-bold tabular-nums text-slate-900">
        {formatMonthLabel(monthStart)}
      </p>
      <button
        type="button"
        onClick={() => onChange(addMonthsYmd(monthStart, 1))}
        aria-label="다음 달"
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-base font-semibold text-slate-600 hover:bg-slate-50"
      >
        ›
      </button>
      <button
        type="button"
        onClick={() => onChange(getMonthStartYmd(todayYmdSeoul()))}
        className="ml-0.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
      >
        이번 달
      </button>
    </div>
  )
}

function weekdayTone(weekdayIndex: number) {
  if (weekdayIndex === 0) return 'text-rose-300'
  if (weekdayIndex === 6) return 'text-sky-300'
  return 'text-slate-300'
}

function ShipmentDailyTable({
  rows,
  monthStart,
}: {
  rows: ShipmentStatusRow[]
  monthStart: string
}) {
  const columns = useMemo(() => getShipmentDailyColumns(monthStart), [monthStart])
  const today = todayYmdSeoul()

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-max min-w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-[2]">
            <tr className="bg-slate-800 text-white">
              <th
                rowSpan={2}
                className="sticky left-0 z-[3] w-[6.5rem] min-w-[6.5rem] max-w-[6.5rem] border-b border-r border-slate-700 bg-slate-800 px-2.5 py-2 text-left font-semibold"
              >
                고객사
              </th>
              <th
                rowSpan={2}
                className="sticky left-[6.5rem] z-[3] w-[7.5rem] min-w-[7.5rem] max-w-[7.5rem] border-b border-r border-slate-700 bg-slate-800 px-2.5 py-2 text-left font-semibold"
              >
                발주번호
              </th>
              <th
                rowSpan={2}
                className="min-w-[7rem] border-b border-r border-slate-700 px-2.5 py-2 text-left font-semibold"
              >
                품목코드
              </th>
              <th
                rowSpan={2}
                className="min-w-[11rem] border-b border-r border-slate-700 px-2.5 py-2 text-left font-semibold"
              >
                품목명
              </th>
              <th
                colSpan={3}
                className="border-b border-r border-slate-700 px-2 py-1.5 text-center font-semibold"
              >
                전체 출하
              </th>
              <th
                colSpan={columns.length}
                className="border-b border-slate-700 px-2 py-1.5 text-center font-semibold"
              >
                {formatMonthLabel(monthStart)} 일별 출하
              </th>
            </tr>
            <tr className="bg-slate-700 text-white">
              <th className="border-b border-r border-slate-600 px-2 py-1.5 text-right font-medium">
                발주수량
              </th>
              <th className="border-b border-r border-slate-600 px-2 py-1.5 text-right font-medium">
                잔여수량
              </th>
              <th className="border-b border-r border-slate-600 px-2 py-1.5 text-right font-medium">
                출하수량
              </th>
              {columns.map((column) => (
                <th
                  key={column.ymd}
                  className={`min-w-[2.35rem] border-b border-slate-600 px-0.5 py-1 text-center font-medium ${
                    column.ymd === today ? 'bg-amber-500/30' : ''
                  }`}
                  title={column.ymd}
                >
                  <div className="leading-tight">{String(column.day).padStart(2, '0')}일</div>
                  <div className={`text-[10px] font-normal ${weekdayTone(column.weekdayIndex)}`}>
                    {column.weekdayLabel}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const byDate = sumShipmentsByDate(row)
              const remaining = remainingShipmentQuantity(row)
              const done = classifyShipmentStatusRow(row) === 'done'
              const stripe = index % 2 === 0 ? 'bg-white' : 'bg-slate-50/80'
              const stickyBg = index % 2 === 0 ? 'bg-white' : 'bg-slate-50'

              return (
                <tr key={row.key} className={`${stripe} hover:bg-sky-50/60`}>
                  <td
                    className={`sticky left-0 z-[1] w-[6.5rem] min-w-[6.5rem] max-w-[6.5rem] truncate border-b border-r border-slate-200 px-2.5 py-1.5 font-medium text-slate-800 ${stickyBg}`}
                    title={row.customer || undefined}
                  >
                    {row.customer || '—'}
                  </td>
                  <td
                    className={`sticky left-[6.5rem] z-[1] w-[7.5rem] min-w-[7.5rem] max-w-[7.5rem] truncate border-b border-r border-slate-200 px-2.5 py-1.5 ${stickyBg} ${ERP_CODE_TEXT_CLASS}`}
                    title={row.orderId}
                  >
                    {row.poNumber || '—'}
                  </td>
                  <td className={`border-b border-r border-slate-200 px-2.5 py-1.5 ${ERP_CODE_TEXT_CLASS}`}>
                    {row.productCode || '—'}
                  </td>
                  <td
                    className="max-w-[14rem] truncate border-b border-r border-slate-200 px-2.5 py-1.5 text-slate-800"
                    title={row.productName || undefined}
                  >
                    {row.productName || '—'}
                  </td>
                  <td className="border-b border-r border-slate-200 px-2 py-1.5 text-right tabular-nums text-slate-700">
                    {row.orderQuantity.toLocaleString('ko-KR')}
                  </td>
                  <td
                    className={`border-b border-r border-slate-200 px-2 py-1.5 text-right font-semibold tabular-nums ${
                      remaining > 0 ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {remaining.toLocaleString('ko-KR')}
                  </td>
                  <td
                    className={`border-b border-r border-slate-200 px-2 py-1.5 text-right font-semibold tabular-nums ${
                      done ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {row.shippedQuantity.toLocaleString('ko-KR')}
                  </td>
                  {columns.map((column) => {
                    const qty = byDate[column.ymd] ?? 0
                    const isToday = column.ymd === today
                    const isWeekend = column.weekdayIndex === 0 || column.weekdayIndex === 6
                    return (
                      <td
                        key={column.ymd}
                        className={`border-b border-slate-100 px-0.5 py-1.5 text-center tabular-nums ${
                          isToday ? 'bg-amber-50' : isWeekend ? 'bg-slate-50/90' : ''
                        } ${qty > 0 ? 'font-semibold text-slate-900' : 'text-slate-300'}`}
                        title={qty > 0 ? `${column.ymd} · ${qty.toLocaleString('ko-KR')}개` : column.ymd}
                      >
                        {qty > 0 ? qty.toLocaleString('ko-KR') : ''}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function SearchMonthHits({
  hits,
  monthStart,
  onSelect,
}: {
  hits: { monthStart: string; quantity: number }[]
  monthStart: string
  onSelect: (monthStart: string) => void
}) {
  if (!hits.length) return null
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 rounded-xl border border-sky-100 bg-sky-50/70 px-3 py-2">
      <span className="text-xs font-semibold text-sky-800">출하월</span>
      {hits.map((hit) => {
        const active = hit.monthStart === monthStart
        return (
          <button
            key={hit.monthStart}
            type="button"
            onClick={() => onSelect(hit.monthStart)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
              active
                ? 'border-sky-600 bg-sky-600 text-white'
                : 'border-sky-200 bg-white text-sky-800 hover:bg-sky-100'
            }`}
          >
            {formatMonthLabel(hit.monthStart)}
            <span className={active ? 'ml-1 text-sky-100' : 'ml-1 text-sky-600'}>
              {hit.quantity.toLocaleString('ko-KR')}개
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function ShipmentStatusWorkspace({ result }: ShipmentStatusWorkspaceProps) {
  const [search, setSearch] = useState('')
  const [monthStart, setMonthStart] = useState(() => getMonthStartYmd(todayYmdSeoul()))

  const rows = useMemo(() => (result.ok ? result.rows : []), [result])
  const query = search.trim()

  const searchedRows = useMemo(
    () => rows.filter((row) => matchesShipmentStatusSearch(row, query)),
    [rows, query],
  )

  // 검색 중에는 월과 무관하게 행을 보여 주고, 일자 칸만 선택 월 기준
  const filteredRows = useMemo(() => {
    if (query) return searchedRows
    return searchedRows.filter((row) => matchesShipmentDailyMonth(row, monthStart, 'all'))
  }, [query, searchedRows, monthStart])

  const searchMonthHits = useMemo(
    () => (query ? collectShipmentMonthHits(filteredRows) : []),
    [query, filteredRows],
  )

  // 검색 시 출하가 있는 최신 월로 이동
  useEffect(() => {
    if (!query) return
    const latest = collectShipmentMonthHits(searchedRows)[0]?.monthStart
    if (latest) setMonthStart(latest)
  }, [query, searchedRows])

  if (!result.ok) {
    return (
      <FetchErrorBanner reason={result.reason} title="출하일보를 불러오지 못했습니다" detail={result.detail} />
    )
  }

  return (
    <PageShell className="gap-4">
      <WorkspaceHeader
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="발주번호, 고객사, 모델코드, 품목 검색…"
        accent={ERP_MODULE_ACCENT.delivery}
        inlineFilters={<MonthNav monthStart={monthStart} onChange={setMonthStart} />}
      />

      {query ? (
        <SearchMonthHits hits={searchMonthHits} monthStart={monthStart} onSelect={setMonthStart} />
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {filteredRows.length === 0 ? (
          <EmptyListState
            message={formatEmptyListMessage({
              hasQuery: Boolean(query),
              emptyLabel: '표시할 출하일보 내역이 없습니다',
              actionHint: query
                ? '검색어를 바꿔 보세요'
                : '발주서를 등록하거나 다른 월을 선택해 보세요',
            })}
          />
        ) : (
          <ShipmentDailyTable rows={filteredRows} monthStart={monthStart} />
        )}
      </div>
    </PageShell>
  )
}
