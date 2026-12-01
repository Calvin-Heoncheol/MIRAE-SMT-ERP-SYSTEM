'use client'

import { useMemo, useState } from 'react'
import { PcbDataUpload } from '@/components/quotes/pcb-data-upload'
import { ErpButton } from '@/components/ui/erp-button'
import { ErpModal, useErpModalRequestClose } from '@/components/ui/erp-modal'
import type { AiQuoteDraft } from '@/lib/quotes/ai-quote-draft'
import { enrichPickPlaceWithBom } from '@/lib/quotes/cross-reference-bom-pick-place'
import {
  defaultDipBoardForm,
  defaultSmtBoardForm,
  resizeBoardForms,
  type DipBoardForm,
  type SmtBoardForm,
} from '@/lib/quotes/form-state'
import type { AltiumBomAnalysis } from '@/lib/quotes/parse-altium-bom'
import type { AltiumPickPlaceAnalysis } from '@/lib/quotes/parse-altium-pick-place'
import { isPickPlaceAnalysisReadyForQuote, countBlockingPickPlaceReviews } from '@/lib/quotes/pick-place-review-reasons'
import type { QuoteType } from '@/lib/quotes/types'

type AiQuoteModalProps = {
  open: boolean
  onClose: () => void
  onContinue: (draft: AiQuoteDraft) => void
}

function syncDipNamesFromSmt(smtForms: SmtBoardForm[], dipForms: DipBoardForm[]) {
  return dipForms.map((dip, index) => ({
    ...dip,
    pcbName: smtForms[index]?.pcbName.trim() || dip.pcbName || `PCB ${index + 1}`,
  }))
}

export function AiQuoteModal({ open, onClose, onContinue }: AiQuoteModalProps) {
  const requestClose = useErpModalRequestClose()
  const [quoteType, setQuoteType] = useState<QuoteType>('domestic')
  const [smtForms, setSmtForms] = useState<SmtBoardForm[]>(() =>
    resizeBoardForms([], 1, defaultSmtBoardForm),
  )
  const [dipForms, setDipForms] = useState<DipBoardForm[]>(() =>
    syncDipNamesFromSmt(
      resizeBoardForms([], 1, defaultSmtBoardForm),
      resizeBoardForms([], 1, defaultDipBoardForm),
    ),
  )
  const [productName, setProductName] = useState('')
  const [pickPlaceAnalysis, setPickPlaceAnalysis] = useState<AltiumPickPlaceAnalysis | null>(null)
  const [bomAnalysis, setBomAnalysis] = useState<AltiumBomAnalysis | null>(null)
  const [childReviewOpen, setChildReviewOpen] = useState(false)

  const summary = useMemo(() => {
    const activePickPlace = pickPlaceAnalysis
      ? pickPlaceAnalysis.classifiedRows.filter((row) => row.category !== 'skip').length
      : 0
    const bomLines = bomAnalysis?.summary.lineCount ?? 0
    const unpopulated = bomAnalysis?.summary.excludedDesignatorCount ?? 0
    const reviewPending = pickPlaceAnalysis
      ? countBlockingPickPlaceReviews(pickPlaceAnalysis.classifiedRows, { smtOnly: true })
      : 0
    return { activePickPlace, bomLines, unpopulated, reviewPending }
  }, [pickPlaceAnalysis, bomAnalysis])

  const analysisReady =
    Boolean(pickPlaceAnalysis && bomAnalysis) &&
    isPickPlaceAnalysisReadyForQuote(pickPlaceAnalysis?.classifiedRows ?? [], { smtOnly: true })

  const canContinue = analysisReady

  function handleContinue() {
    if (!canContinue || !pickPlaceAnalysis || !bomAnalysis) return

    const resolvedPickPlace = enrichPickPlaceWithBom(pickPlaceAnalysis, bomAnalysis)
    // AI 견적은 SMT만 — 납땜/후공정은 빈 값으로 넘기고 견적서에서 수동 입력
    const emptyDipForms = syncDipNamesFromSmt(
      smtForms,
      resizeBoardForms([], smtForms.length || 1, defaultDipBoardForm),
    )

    onContinue({
      quoteType,
      productName: productName.trim(),
      smtForms,
      dipForms: emptyDipForms,
      pickPlaceAnalysis: resolvedPickPlace,
      bomAnalysis,
    })
  }

  if (!open) return null

  return (
    <ErpModal
      open
      size="wide"
      title="AI 견적"
      description="좌표·BOM으로 SMT 견적을 만든 뒤, 견적서 편집 화면으로 이어집니다."
      onClose={onClose}
      zIndexClassName="z-[55]"
      contentClassName="px-5 py-4"
      footer={
        childReviewOpen ? undefined : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            {!pickPlaceAnalysis || !bomAnalysis
              ? '좌표·BOM 파일을 모두 업로드하고 분석·검토를 완료해 주세요.'
              : !analysisReady
                ? `검토 필요 ${summary.reviewPending}건 — 분석 결과에서 분류를 완료해 주세요.`
                : 'SMT 분석·검토가 완료되었습니다. 견적서 편집으로 계속하세요.'}
          </p>
          <div className="flex gap-2">
            <ErpButton variant="secondary" onClick={() => requestClose?.() ?? onClose()}>
              취소
            </ErpButton>
            <ErpButton onClick={handleContinue} disabled={!canContinue}>
              견적서 편집으로 계속
            </ErpButton>
          </div>
        </div>
        )
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-violet-200 bg-violet-50/60 px-3 py-2.5 text-xs text-violet-900">
          AI 견적은 우선 <strong>SMT만</strong> 산출합니다. <strong>좌표 + BOM</strong>을 업로드·검토한 뒤 이어가며, 납땜·후공정은 견적서에서 수동으로 입력하세요.
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setQuoteType('domestic')}
            className={[
              'rounded-md px-3 py-1.5 text-xs font-semibold ring-1 ring-inset',
              quoteType === 'domestic'
                ? 'bg-slate-800 text-white ring-slate-800'
                : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50',
            ].join(' ')}
          >
            국내용 견적서
          </button>
          <button
            type="button"
            onClick={() => setQuoteType('export')}
            className={[
              'rounded-md px-3 py-1.5 text-xs font-semibold ring-1 ring-inset',
              quoteType === 'export'
                ? 'bg-slate-800 text-white ring-slate-800'
                : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50',
            ].join(' ')}
          >
            해외용 견적서
          </button>
        </div>

        <PcbDataUpload
          requireBoth
          applyBomWithPickPlace
          smtOnly
          smtForms={smtForms}
          dipForms={dipForms}
          productName={productName}
          appliedPickPlace={pickPlaceAnalysis}
          appliedBom={bomAnalysis}
          onReviewOpenChange={setChildReviewOpen}
          onApplyPickPlace={(input) => {
            const resolvedAnalysis =
              bomAnalysis && input.analysis
                ? enrichPickPlaceWithBom(input.analysis, bomAnalysis)
                : input.analysis
            setPickPlaceAnalysis(resolvedAnalysis)
            setSmtForms(input.smtForms)
            setDipForms((current) =>
              syncDipNamesFromSmt(
                input.smtForms,
                resizeBoardForms(current, input.smtForms.length || 1, defaultDipBoardForm),
              ),
            )
            if (input.productName?.trim()) {
              setProductName(input.productName.trim())
            }
          }}
          onApplyBom={(input) => {
            setBomAnalysis(input.analysis)
            if (pickPlaceAnalysis) {
              setPickPlaceAnalysis(enrichPickPlaceWithBom(pickPlaceAnalysis, input.analysis))
            }
          }}
        />

        {pickPlaceAnalysis && bomAnalysis ? (
          <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-700 sm:grid-cols-3">
            <div>
              <p className="font-semibold text-slate-900">좌표 SMD</p>
              <p className="mt-0.5 tabular-nums">{summary.activePickPlace}건</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">BOM</p>
              <p className="mt-0.5 tabular-nums">{summary.bomLines}라인</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">검토</p>
              <p className={`mt-0.5 tabular-nums ${analysisReady ? 'text-emerald-700' : 'text-amber-700'}`}>
                {analysisReady ? '완료' : `필요 ${summary.reviewPending}건`}
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </ErpModal>
  )
}
