import { describe, expect, it } from 'vitest'
import {
  calculateEstimate,
  NEW_QUOTE_SETUP_ROUND_UNIT,
  roundSetupAmount,
} from './calculate-estimate'
import { createInitialState } from './quote-modal-state'
import { estimateSavedQuote } from './preview-rows'
import { testQuote, testSmtBoard } from './quote-test-fixtures'

describe('SET-UP 만 단위 반올림', () => {
  it('1,229,240 은 1,230,000 으로 반올림', () => {
    expect(roundSetupAmount(1_229_240, 10_000)).toBe(1_230_000)
    expect(roundSetupAmount(1_224_999, 10_000)).toBe(1_220_000)
    expect(roundSetupAmount(1_225_000, 10_000)).toBe(1_230_000)
  })

  it('신규 계산은 만 단위, 구 견적(미설정)은 원 단위', () => {
    const rounded = calculateEstimate({
      boardQty: 100,
      quoteType: 'domestic',
      pcbBoards: [testSmtBoard()],
      setupRoundUnit: NEW_QUOTE_SETUP_ROUND_UNIT,
    })
    const exact = calculateEstimate({
      boardQty: 100,
      quoteType: 'domestic',
      pcbBoards: [testSmtBoard()],
    })
    expect(rounded.common.smtSetup % 10_000).toBe(0)
    expect(Math.abs(rounded.common.smtSetup - exact.common.smtSetup)).toBeLessThanOrEqual(5_000)
  })

  it('저장된 구 견적은 setupRoundUnit 없으면 SET-UP 그대로', () => {
    const legacy = estimateSavedQuote(testQuote({ boardQty: 100 }))
    const exact = calculateEstimate({
      boardQty: 100,
      quoteType: 'domestic',
      pcbBoards: [testSmtBoard()],
    })
    expect(legacy.common.smtSetup).toBe(exact.common.smtSetup)
  })

  it('신규·수정 모달은 만 단위 반올림', () => {
    const saved = testQuote()
    expect(createInitialState('create').form.setupRoundUnit).toBe(NEW_QUOTE_SETUP_ROUND_UNIT)
    expect(createInitialState('edit', saved).form.setupRoundUnit).toBe(NEW_QUOTE_SETUP_ROUND_UNIT)
    expect(createInitialState('create', null, saved).form.setupRoundUnit).toBe(
      NEW_QUOTE_SETUP_ROUND_UNIT,
    )
  })
})
