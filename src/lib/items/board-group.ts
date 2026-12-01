/** 고객 공정 분리 품목(SMD / 후공정)을 같은 보드로 묶는 키 */

export function normalizeBoardGroupKey(value: string | null | undefined) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
}

export function boardGroupKeyEquals(a: string | null | undefined, b: string | null | undefined) {
  const left = normalizeBoardGroupKey(a)
  const right = normalizeBoardGroupKey(b)
  if (!left || !right) return false
  return left.localeCompare(right, 'ko', { sensitivity: 'accent' }) === 0
}

/** 같은 고객·같은 보드 키 품목끼리 묶기 (키가 비면 제외) */
export function groupByBoardGroupKey<
  T extends {
    boardGroupKey?: string | null
    customerId?: string | null
    customerName?: string | null
    customer?: string | null
  },
>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const key = normalizeBoardGroupKey(item.boardGroupKey)
    if (!key) continue
    const customer =
      String(item.customerId || '').trim() ||
      String(item.customerName || item.customer || '').trim() ||
      '_'
    const mapKey = `${customer}::${key}`
    const list = map.get(mapKey) ?? []
    list.push(item)
    map.set(mapKey, list)
  }
  return map
}

/**
 * 작업번호 보드 접두 — 끝 `-NN` 순번(1~2자리)만 떼고 같은 보드 페어를 찾는다.
 * 예: WO-2501-01 / WO-2501-02 → WO-2501 · JOB-01 / JOB-02 → JOB
 * (날짜·코드처럼 3자리 이상 숫자는 접두에 남김)
 */
export function workNumberBoardPrefix(workNumber: string | null | undefined) {
  const value = String(workNumber || '').trim()
  if (!value) return ''
  const withoutSeq = value.replace(/-\d{1,2}$/, '').trim()
  return withoutSeq || value
}

export function workNumbersShareBoardPrefix(
  a: string | null | undefined,
  b: string | null | undefined,
) {
  const left = workNumberBoardPrefix(a)
  const right = workNumberBoardPrefix(b)
  if (!left || !right) return false
  return left.localeCompare(right, 'ko', { sensitivity: 'accent' }) === 0
}

/**
 * 생산 보드 수량 집계 키 — 보드 묶음 키 우선, 없으면 작업번호 접두.
 * 고객(또는 발주) 범위 안에서만 묶는다.
 */
export function resolveBoardPairKey(input: {
  boardGroupKey?: string | null
  workNumber?: string | null
  customerId?: string | null
  customerName?: string | null
  customer?: string | null
  orderId?: string | null
}) {
  const customer =
    String(input.customerId || '').trim() ||
    String(input.customerName || input.customer || '').trim() ||
    '_'
  const order = String(input.orderId || '').trim()
  const boardKey = normalizeBoardGroupKey(input.boardGroupKey)
  if (boardKey) {
    return `board:${customer}:${order || '_'}:${boardKey}`
  }
  const workPrefix = workNumberBoardPrefix(input.workNumber)
  if (workPrefix) {
    return `work:${customer}:${order || '_'}:${workPrefix}`
  }
  return ''
}

/**
 * 같은 보드 페어 줄의 목표 수량을 합치지 않고 보드 1개 수량으로 본다 (max).
 * 키가 없는 줄은 각각 독립 보드로 합산.
 */
export function sumBoardQuantitiesWithoutDoubleCount<
  T extends {
    quantity?: number | null
    orderQty?: number | null
    boardGroupKey?: string | null
    workNumber?: string | null
    customerId?: string | null
    customerName?: string | null
    customer?: string | null
    orderId?: string | null
    id?: string | null
    targetId?: string | null
  },
>(rows: T[]): number {
  const pairedMax = new Map<string, number>()
  let unpaired = 0

  rows.forEach((row, index) => {
    const qty = Math.max(
      0,
      Math.floor(Number(row.quantity ?? row.orderQty) || 0),
    )
    const pairKey = resolveBoardPairKey(row)
    if (!pairKey) {
      unpaired += qty
      return
    }
    const prev = pairedMax.get(pairKey) ?? 0
    pairedMax.set(pairKey, Math.max(prev, qty))
    // 동일 키·동일 라인 중복 방지용 안정 키 (미사용이지만 호출 측 디버그용 유지)
    void (row.id || row.targetId || index)
  })

  let paired = 0
  for (const value of pairedMax.values()) paired += value
  return paired + unpaired
}

/**
 * 생산 이중집계 방지 안내 — 보드 묶음이면 공정은 SMD만 / 후공정만으로 나누는 것이 권장.
 * (SMD+후공정을 한 품목에 몰아넣으면 페어 모델과 겹침)
 */
export function boardGroupProcessHint(processType: string | null | undefined) {
  if (processType === 'smt_post') {
    return '보드 묶음을 쓸 때는 품목을 SMD용·후공정용으로 나누고, 공정은 각각 SMD / 후공정으로 두는 것을 권장합니다.'
  }
  return ''
}
