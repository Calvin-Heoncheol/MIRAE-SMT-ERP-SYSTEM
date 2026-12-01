'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useCanDeleteRecords } from '@/components/auth/auth-profile-provider'
import { QuoteNumericInput } from '@/components/quotes/quote-numeric-input'
import { CustomerCombobox } from '@/components/orders/customer-combobox'
import { EntityChangeHistoryButton } from '@/components/change-logs/entity-change-history-button'
import { ChangeReasonModal } from '@/components/change-logs/change-reason-modal'
import { CHANGE_REASON_PROMPT_ENABLED } from '@/lib/change-logs/flags'
import { useBusy } from '@/components/ui/busy-provider'
import { useErpConfirm } from '@/components/ui/erp-confirm'
import { ErpButton } from '@/components/ui/erp-button'
import { ErpModal, useErpModalRequestClose } from '@/components/ui/erp-modal'
import { RequiredMark } from '@/components/ui/required-mark'
import { useWriteFailureToast } from '@/hooks/use-write-failure-toast'
import { createItem, deleteItem, setItemActive, updateItem } from '@/lib/items/repository'
import {
  emptyItemForm,
  formToItemPayload,
  formToItemUpdatePayload,
  itemToForm,
  validateItemForm,
  type ItemFormState,
} from '@/lib/items/form-state'
import { EMPTY_ITEM_PRODUCTION_STD } from '@/lib/items/production-std'
import {
  ITEM_CATEGORIES,
  ITEM_CATEGORY_LABELS,
  ITEM_CATEGORY_CODE_PREFIX,
  ITEM_MATERIAL_TYPE_OPTIONS,
  ITEM_PCB_SIDE_MODE_LABELS,
  ITEM_PCB_SIDE_MODES,
  type ItemPcbSideMode,
  canEditItemCodeOnCreate,
  deriveItemProcessType,
  isProductItemCategory,
  isRawMaterialItemCategory,
  isSemiFinishedItemCategory,
  isFinishedItemCategory,
  isSplitItemPcbSideMode,
  type Item,
  type ItemCategory,
  type ItemMaterialType,
} from '@/lib/items/types'
import { nextItemCodeForCategory, itemFromPayload, displayItemUnitPrice, formatItemUnitPrice } from '@/lib/items/utils'
import { fetchSalesBusinessPartners } from '@/lib/partners/repository'
import type { BusinessPartner } from '@/lib/partners/types'
import { hasItemUnitPriceChange } from '@/lib/change-logs/utils'
import { ERP_ERROR_TEXT_CLASS, ERP_FIELD_INPUT_CLASS, ERP_FIELD_LABEL_CLASS } from '@/lib/ui/tokens'

type ItemModalProps = {
  open: boolean
  mode: 'create' | 'edit'
  item?: Item | null
  existingItems?: Item[]
  initialCategory?: ItemCategory | null
  /** create 시 품목코드·품명 등 미리 채움 (BOM 미등록 품목 등) */
  initialValues?: Partial<
    Pick<ItemFormState, 'id' | 'name' | 'mpn' | 'package' | 'specification' | 'supplier'>
  >
  /** 중첩 모달용 (기본 z-50) */
  zIndexClassName?: string
  onClose: () => void
  onSaved?: (message?: string) => void
  /** create 성공 직후 — 호출측에서 목록에 바로 반영 */
  onCreated?: (item: Item) => void
  onDeleted?: (message?: string) => void
}

function CancelButton({ disabled }: { disabled?: boolean }) {
  const requestClose = useErpModalRequestClose()
  return (
    <ErpButton variant="secondary" disabled={disabled} onClick={() => requestClose?.()}>
      취소
    </ErpButton>
  )
}

function resolvePreviewItemCode(
  category: ItemCategory | '',
  existingItems: Item[],
): string {
  if (!category) return ''
  return nextItemCodeForCategory(existingItems, category) ?? ''
}

function createFormWithCategory(
  category: ItemCategory | null | undefined,
  existingItems: Item[],
  initialValues?: ItemModalProps['initialValues'],
): ItemFormState {
  const form = emptyItemForm()
  if (!category) return form

  form.itemCategory = category
  form.pcbSideMode = isSemiFinishedItemCategory(category) ? 'single' : ''
  form.id = resolvePreviewItemCode(category, existingItems)

  if (initialValues) {
    if (initialValues.id !== undefined) form.id = initialValues.id
    if (initialValues.name !== undefined) form.name = initialValues.name
    if (initialValues.mpn !== undefined) form.mpn = initialValues.mpn
    if (initialValues.package !== undefined) form.package = initialValues.package
    if (initialValues.specification !== undefined) form.specification = initialValues.specification
    if (initialValues.supplier !== undefined) form.supplier = initialValues.supplier
  }
  return form
}

/** React는 details에 defaultOpen을 지원하지 않음 → open + onToggle으로 초기 펼침 */
function OpenableDetails({
  openInitially,
  className,
  summary,
  children,
}: {
  openInitially: boolean
  className?: string
  summary: ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useState(openInitially)
  return (
    <details
      className={className}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer select-none text-sm font-semibold text-slate-800">
        {summary}
      </summary>
      {children}
    </details>
  )
}

function ItemModalContent({
  mode,
  item,
  existingItems = [],
  initialCategory = null,
  initialValues,
  zIndexClassName = 'z-50',
  onClose,
  onSaved,
  onCreated,
  onDeleted,
}: Omit<ItemModalProps, 'open'>) {
  const isCreate = mode === 'create'
  const canDelete = useCanDeleteRecords()
  const confirm = useErpConfirm()
  const [form, setForm] = useState<ItemFormState>(() =>
    item ? itemToForm(item) : createFormWithCategory(initialCategory, existingItems, initialValues),
  )
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deactivating, setDeactivating] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [reasonOpen, setReasonOpen] = useState(false)
  const [pendingForm, setPendingForm] = useState<ItemFormState | null>(null)
  const [salesPartners, setSalesPartners] = useState<BusinessPartner[]>([])
  const [partnersLoading, setPartnersLoading] = useState(true)

  const busyUi = useBusy()
  const { notifyAuthOrFailure, toast } = useWriteFailureToast()

  const canEditCode =
    form.itemCategory !== '' &&
    (isCreate
      ? canEditItemCodeOnCreate(form.itemCategory)
      : !isRawMaterialItemCategory(form.itemCategory))
  const autoPreviewCode = useMemo(() => {
    if (form.itemCategory === '') return ''
    return nextItemCodeForCategory(existingItems, form.itemCategory) ?? ''
  }, [form.itemCategory, existingItems])
  const previewItemCode = autoPreviewCode

  useEffect(() => {
    const nextForm = item
      ? itemToForm(item)
      : createFormWithCategory(initialCategory, existingItems, initialValues)
    setForm(nextForm)
    setSaveError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 모달 오픈 시 초기값만 세팅
  }, [item, mode, initialCategory])

  useEffect(() => {
    let cancelled = false
    setPartnersLoading(true)
    fetchSalesBusinessPartners().then((result) => {
      if (cancelled) return
      setPartnersLoading(false)
      if (result.ok) {
        setSalesPartners(result.partners)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!isCreate) return
    if (form.itemCategory === '') return
    setForm((current) => {
      if (current.id.trim()) return current
      const nextCode = resolvePreviewItemCode(current.itemCategory, existingItems)
      if (!nextCode || current.id === nextCode) return current
      return { ...current, id: nextCode }
    })
  }, [isCreate, form.itemCategory, existingItems])

  function updateForm<K extends keyof ItemFormState>(key: K, value: ItemFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function updateItemCategory(value: ItemCategory | '') {
    setForm((current) => {
      const next: ItemFormState = {
        ...current,
        itemCategory: value,
        pcbSideMode: value && isSemiFinishedItemCategory(value) ? 'single' : '',
      }
      if (isCreate) {
        next.id = value ? resolvePreviewItemCode(value, existingItems) : ''
      }
      if (!value || !isProductItemCategory(value)) {
        next.version = ''
        next.unitPrice = 0
        next.setupUnitPrice = 0
        next.smdUnitPrice = 0
        next.dipUnitPrice = 0
        next.materialUnitPrice = 0
        next.materialCostLines = []
        next.productionStd = { ...EMPTY_ITEM_PRODUCTION_STD }
        next.processType = ''
        next.baselineQuoteId = ''
        next.baselineQuoteLabel = ''
      }
      if (value && isProductItemCategory(value)) {
        next.materialType = ''
        next.supplyType = ''
        next.package = ''
        next.specification = ''
        next.mpn = ''
        next.alternateMpns = []
      }
      return next
    })
  }

  const showMaterialDetailFields =
    form.itemCategory !== '' && !isProductItemCategory(form.itemCategory)
  const showRawMaterialTypeField =
    form.itemCategory !== '' && isRawMaterialItemCategory(form.itemCategory)
  const showPcbSideModeField =
    form.itemCategory !== '' && isSemiFinishedItemCategory(form.itemCategory)
  const derivedProcessType = deriveItemProcessType(form.smdUnitPrice, form.dipUnitPrice)
  const showProductUnitPriceField =
    form.itemCategory !== '' && isSemiFinishedItemCategory(form.itemCategory)
  const showFinishedProductUnitPriceInfo =
    form.itemCategory !== '' && isFinishedItemCategory(form.itemCategory)

  function updateSemiFinishedPriceField(
    key: 'smdUnitPrice' | 'dipUnitPrice' | 'materialUnitPrice',
    raw: string,
  ) {
    const next = Math.max(0, Math.round(Number(raw) || 0))
    setForm((current) => {
      const smd = key === 'smdUnitPrice' ? next : current.smdUnitPrice
      const dip = key === 'dipUnitPrice' ? next : current.dipUnitPrice
      const updated: ItemFormState = {
        ...current,
        [key]: next,
        materialCostLines: [],
      }
      if (key === 'smdUnitPrice' || key === 'dipUnitPrice') {
        updated.unitPrice = smd + dip
        updated.processType = deriveItemProcessType(smd, dip)
      }
      return updated
    })
  }

  const showVersionField =
    form.itemCategory !== '' && isProductItemCategory(form.itemCategory)

  const displayItemCode = (() => {
    if (form.itemCategory === '') return ''
    if (isCreate && !canEditCode) {
      return previewItemCode
    }
    return form.id.trim() || (isCreate ? previewItemCode : '')
  })()

  async function commitItemSave(saveForm: ItemFormState, reason?: string) {
    setSaving(true)
    setSaveError(null)

    let result
    try {
      result = await busyUi.run(async () => {
        if (isCreate) {
          return createItem(formToItemPayload(saveForm))
        }
        return updateItem(item!.id, formToItemUpdatePayload(saveForm), reason ? { reason } : undefined)
      })
    } finally {
      setSaving(false)
    }

    if (!result.ok) {
      if (!notifyAuthOrFailure(result)) setSaveError(result.detail)
      return
    }

    if (result.changeLogWarning) {
      toast.info('변경이력 미기록', result.changeLogWarning)
    }

    if (isCreate) {
      const payload = formToItemPayload(saveForm)
      onCreated?.(
        itemFromPayload(
          {
            ...payload,
            id: result.id,
            baseCode: payload.baseCode.trim() || result.id,
          },
          { isActive: true, customerName: saveForm.customerName.trim() },
        ),
      )
    }
    onSaved?.(isCreate ? '품목이 등록되었습니다.' : '품목이 수정되었습니다.')
  }

  function itemUnitPriceSnapshot(source: {
    unitPrice: number
    setupUnitPrice?: number
    smdUnitPrice: number
    dipUnitPrice: number
    materialUnitPrice: number
    otherUnitPrice: number
  }) {
    return {
      unitPrice: source.unitPrice,
      setupUnitPrice: source.setupUnitPrice,
      smdUnitPrice: source.smdUnitPrice,
      dipUnitPrice: source.dipUnitPrice,
      materialUnitPrice: source.materialUnitPrice,
      otherUnitPrice: source.otherUnitPrice,
    }
  }

  async function handleSave() {
    const validationError = validateItemForm(form, { isCreate })
    if (validationError) {
      setSaveError(validationError)
      return
    }

    if (CHANGE_REASON_PROMPT_ENABLED && !isCreate && item) {
      const after = formToItemUpdatePayload(form)
      if (
        hasItemUnitPriceChange(
          itemUnitPriceSnapshot(item),
          itemUnitPriceSnapshot({
            unitPrice: after.unitPrice,
            setupUnitPrice: after.setupUnitPrice,
            smdUnitPrice: after.smdUnitPrice,
            dipUnitPrice: after.dipUnitPrice,
            materialUnitPrice: after.materialUnitPrice,
            otherUnitPrice: after.otherUnitPrice,
          }),
        )
      ) {
        setPendingForm(form)
        setReasonOpen(true)
        return
      }
    }

    await commitItemSave(form)
  }

  async function handleDelete() {
    if (!item) return
    const codeLabel =
      item.baseCode && item.baseCode !== item.id ? `${item.baseCode} / ${item.id}` : item.id
    if (
      !(await confirm({
        title: '품목 삭제',
        message: `${item.name} (${codeLabel}) 품목을 삭제할까요?\n삭제 후에는 복구할 수 없습니다.`,
        confirmLabel: '삭제',
        tone: 'danger',
      }))
    ) {
      return
    }

    setDeleting(true)
    setSaveError(null)

    const result = await busyUi.run(() => deleteItem(item.id))
    setDeleting(false)

    if (!result.ok) {
      if (!notifyAuthOrFailure(result)) setSaveError(result.detail)
      return
    }

    onDeleted?.('품목이 삭제되었습니다.')
  }

  async function handleDeactivate() {
    if (!item) return
    if (
      !(await confirm({
        title: '품목 사용중지',
        message: [
          `${item.name} (${item.id}) 을(를) 사용중지할까요?`,
          '',
          '· 발주·생산 이력은 그대로 유지됩니다.',
          '· 품목 수정 화면에서「사용중지」로 표시됩니다.',
          '· 실수로 만든 버전을 없애고 싶을 때 삭제 대신 이 방법을 권장합니다.',
        ].join('\n'),
        confirmLabel: '사용중지',
        tone: 'default',
      }))
    ) {
      return
    }

    setDeactivating(true)
    setSaveError(null)
    const result = await busyUi.run(() => setItemActive(item.id, false))
    setDeactivating(false)

    if (!result.ok) {
      if (!notifyAuthOrFailure(result)) setSaveError(result.detail)
      return
    }

    onSaved?.('품목이 사용중지되었습니다.')
  }

  async function handleActivate() {
    if (!item) return
    if (
      !(await confirm({
        title: '품목 재사용',
        message: [
          `${item.name} (${item.id}) 을(를) 다시 사용중으로 바꿀까요?`,
        ].join('\n'),
        confirmLabel: '확인',
        tone: 'default',
      }))
    ) {
      return
    }

    setDeactivating(true)
    setSaveError(null)
    const result = await busyUi.run(() => setItemActive(item.id, true))
    setDeactivating(false)

    if (!result.ok) {
      if (!notifyAuthOrFailure(result)) setSaveError(result.detail)
      return
    }

    onSaved?.('품목이 사용중으로 변경되었습니다.')
  }

  const busy = saving || deleting || deactivating

  return (
    <>
    <ErpModal
      open
      size={showRawMaterialTypeField ? 'lg' : 'xl'}
      title={
        isCreate
          ? showRawMaterialTypeField
            ? '원자재 등록'
            : '품목 등록'
          : showRawMaterialTypeField
            ? '원자재 수정'
            : '품목 수정'
      }
      description={
        !isCreate && item
          ? item.version
            ? `${item.baseCode || item.id} · ${item.version}`
            : item.baseCode || item.id
          : '내부 품목ID는 저장 시 MR-00001 형식으로 자동 발급됩니다.'
      }
      onClose={onClose}
      closeOnEscape={!busy}
      zIndexClassName={zIndexClassName}
      footer={
        <div className="flex w-full flex-col gap-3">
          {saveError ? <p className={ERP_ERROR_TEXT_CLASS}>{saveError}</p> : null}
          <div className="flex justify-between gap-2">
            {!isCreate ? (
              <div className="flex flex-wrap gap-2">
                {canDelete ? (
                  <ErpButton
                    variant="danger"
                    onClick={() => void handleDelete()}
                    disabled={busy}
                    loading={deleting}
                  >
                    삭제
                  </ErpButton>
                ) : (
                  <span />
                )}
                {item?.isActive !== false ? (
                  <ErpButton
                    variant="secondary"
                    onClick={() => void handleDeactivate()}
                    disabled={busy}
                    loading={deactivating}
                  >
                    사용중지
                  </ErpButton>
                ) : (
                  <ErpButton
                    variant="secondary"
                    onClick={() => void handleActivate()}
                    disabled={busy}
                    loading={deactivating}
                  >
                    사용중으로 변경
                  </ErpButton>
                )}
                {item ? (
                  <EntityChangeHistoryButton entityType="item" entityId={item.id} disabled={busy} />
                ) : null}
              </div>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <CancelButton disabled={busy} />
              <ErpButton onClick={() => void handleSave()} disabled={busy} loading={saving}>
                저장
              </ErpButton>
            </div>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {showRawMaterialTypeField ? (
          <section className="space-y-3">
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="erp-data-table erp-data-table--compact min-w-[960px] w-full border-collapse text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-slate-600">
                      고객사
                      <RequiredMark />
                    </th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-slate-600">
                      품목코드
                    </th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-slate-600">
                      품목명
                      <RequiredMark />
                    </th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-slate-600">
                      공정구분
                      <RequiredMark />
                    </th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-slate-600">
                      패키지
                    </th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-slate-600">
                      사양
                    </th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-slate-600">
                      MPN
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-slate-100 align-top">
                    <td className="min-w-[9rem] px-2 py-2">
                      <CustomerCombobox
                        value={form.customerName}
                        partners={salesPartners}
                        placeholder="거래처명 검색"
                        ariaLabel="고객사"
                        inputClassName={ERP_FIELD_INPUT_CLASS}
                        onValueChange={(value) => {
                          setForm((current) => ({
                            ...current,
                            customerName: value,
                            customerId: '',
                          }))
                        }}
                        onPartnerSelect={(partner) => {
                          setForm((current) => ({
                            ...current,
                            customerName: partner.name,
                            customerId: partner.id,
                          }))
                        }}
                      />
                    </td>
                    <td className="min-w-[8rem] px-2 py-2">
                      <input
                        value={canEditCode ? form.id : displayItemCode}
                        onChange={(event) => updateForm('id', event.target.value)}
                        placeholder={isCreate ? 'MA-0001 또는 CPN' : '품목코드'}
                        readOnly={!canEditCode}
                        className={`${ERP_FIELD_INPUT_CLASS} font-mono ${
                          !canEditCode ? 'bg-slate-50 text-slate-600' : ''
                        }`}
                      />
                    </td>
                    <td className="min-w-[9rem] px-2 py-2">
                      <input
                        value={form.name}
                        onChange={(event) => updateForm('name', event.target.value)}
                        className={ERP_FIELD_INPUT_CLASS}
                      />
                    </td>
                    <td className="min-w-[6.5rem] px-2 py-2">
                      <select
                        value={form.materialType}
                        onChange={(event) =>
                          updateForm('materialType', event.target.value as ItemMaterialType)
                        }
                        className={ERP_FIELD_INPUT_CLASS}
                      >
                        <option value="">선택</option>
                        {ITEM_MATERIAL_TYPE_OPTIONS.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="min-w-[6rem] px-2 py-2">
                      <input
                        value={form.package}
                        onChange={(event) => updateForm('package', event.target.value)}
                        placeholder="0402"
                        className={ERP_FIELD_INPUT_CLASS}
                      />
                    </td>
                    <td className="min-w-[10rem] px-2 py-2">
                      <input
                        value={form.specification}
                        onChange={(event) => updateForm('specification', event.target.value)}
                        className={ERP_FIELD_INPUT_CLASS}
                      />
                    </td>
                    <td className="min-w-[11rem] px-2 py-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1">
                          <input
                            value={form.mpn}
                            onChange={(event) => updateForm('mpn', event.target.value)}
                            className={`${ERP_FIELD_INPUT_CLASS} min-w-0 flex-1 font-mono`}
                            aria-label="MPN"
                          />
                          <button
                            type="button"
                            title="대체 MPN 추가"
                            aria-label="대체 MPN 추가"
                            onClick={() =>
                              updateForm('alternateMpns', [...form.alternateMpns, ''])
                            }
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-lg leading-none text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                          >
                            +
                          </button>
                        </div>
                        {form.alternateMpns.map((mpn, index) => (
                          <div key={`alt-mpn-${index}`} className="flex items-center gap-1">
                            <input
                              value={mpn}
                              onChange={(event) => {
                                const next = [...form.alternateMpns]
                                next[index] = event.target.value
                                updateForm('alternateMpns', next)
                              }}
                              placeholder="대체 MPN"
                              className={`${ERP_FIELD_INPUT_CLASS} min-w-0 flex-1 font-mono`}
                              aria-label={`대체 MPN ${index + 1}`}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateForm(
                                  'alternateMpns',
                                  form.alternateMpns.filter((_, itemIndex) => itemIndex !== index),
                                )
                              }
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg leading-none text-slate-400 hover:bg-slate-100 hover:text-red-600"
                              aria-label={`대체 MPN ${index + 1} 삭제`}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {partnersLoading || salesPartners.length === 0 ? (
              <p className="text-xs text-slate-500">
                {partnersLoading
                  ? '고객사 목록을 불러오는 중...'
                  : '등록된 거래처가 없습니다. 기초등록 → 거래처등록에서 먼저 등록해 주세요.'}
              </p>
            ) : null}
            {isCreate ? (
              <p className="text-xs text-slate-500">
                품목코드는 CPN을 그대로 쓰거나 비우면 MA- 자동채번됩니다. MPN 옆 + 로 대체 MPN을
                추가할 수 있습니다.
              </p>
            ) : null}
          </section>
        ) : (
          <>
        {/* A. 식별 */}
        <section className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">식별</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className={ERP_FIELD_LABEL_CLASS}>
                품목구분 <RequiredMark />
              </span>
              <select
                value={form.itemCategory === '' ? '' : String(form.itemCategory)}
                onChange={(event) =>
                  updateItemCategory(
                    event.target.value ? (Number(event.target.value) as ItemCategory) : '',
                  )
                }
                className={ERP_FIELD_INPUT_CLASS}
              >
                <option value="">선택</option>
                {ITEM_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {ITEM_CATEGORY_LABELS[category]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className={ERP_FIELD_LABEL_CLASS}>
                고객사명 <RequiredMark />
              </span>
              <CustomerCombobox
                value={form.customerName}
                partners={salesPartners}
                placeholder="거래처명 검색"
                ariaLabel="고객사"
                inputClassName={ERP_FIELD_INPUT_CLASS}
                onValueChange={(value) => {
                  setForm((current) => ({
                    ...current,
                    customerName: value,
                    customerId: '',
                  }))
                }}
                onPartnerSelect={(partner) => {
                  setForm((current) => ({
                    ...current,
                    customerName: partner.name,
                    customerId: partner.id,
                  }))
                }}
              />
              {partnersLoading || salesPartners.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">
                  {partnersLoading
                    ? '고객사 목록을 불러오는 중...'
                    : '등록된 거래처가 없습니다. 기초등록 → 거래처등록에서 먼저 등록해 주세요.'}
                </p>
              ) : null}
            </label>
            <label className="block text-sm">
              <span className={ERP_FIELD_LABEL_CLASS}>품목코드</span>
              <input
                value={canEditCode ? form.id : displayItemCode}
                onChange={(event) => updateForm('id', event.target.value)}
                placeholder={
                  form.itemCategory === ''
                    ? '품목구분 선택 후 표시'
                    : isCreate
                      ? `${ITEM_CATEGORY_CODE_PREFIX[form.itemCategory]}0001 형식 자동`
                      : '품목코드'
                }
                readOnly={!canEditCode}
                className={`${ERP_FIELD_INPUT_CLASS} font-mono ${
                  !canEditCode ? 'bg-slate-50 text-slate-600' : ''
                }`}
              />
            </label>
            <label className="block text-sm">
              <span className={ERP_FIELD_LABEL_CLASS}>
                품목명 <RequiredMark />
              </span>
              <input
                value={form.name}
                onChange={(event) => updateForm('name', event.target.value)}
                className={ERP_FIELD_INPUT_CLASS}
              />
            </label>
            {showVersionField ? (
              <label className="block text-sm">
                <span className={ERP_FIELD_LABEL_CLASS}>버전</span>
                <input
                  value={form.version}
                  onChange={(event) => updateForm('version', event.target.value)}
                  placeholder="예: A1, V2 (없으면 비움)"
                  className={`${ERP_FIELD_INPUT_CLASS} font-mono`}
                />
              </label>
            ) : null}
            {showPcbSideModeField ? (
              <label className="block text-sm">
                <span className={ERP_FIELD_LABEL_CLASS}>
                  면
                  {derivedProcessType === 'smt' || derivedProcessType === 'smt_post' ? (
                    <RequiredMark />
                  ) : null}
                </span>
                <select
                  value={form.pcbSideMode}
                  onChange={(event) =>
                    updateForm('pcbSideMode', event.target.value as ItemPcbSideMode)
                  }
                  className={ERP_FIELD_INPUT_CLASS}
                >
                  <option value="">선택</option>
                  {ITEM_PCB_SIDE_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {ITEM_PCB_SIDE_MODE_LABELS[mode]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          {isCreate && form.itemCategory !== '' ? (
            <p className="text-xs text-slate-500">
              품목코드는 구분별 자동채번(MA-/SM-/SFG-/FG-)이며 수정 가능합니다. 내부 ID는 저장 시
              MR-00001 형식으로 발급됩니다.
            </p>
          ) : null}
        </section>
          </>
        )}

        {/* B. 단가 */}
        {showFinishedProductUnitPriceInfo ? (
          <section className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">단가</p>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              {!isCreate && item && displayItemUnitPrice(item) > 0 ? (
                <p className="text-sm font-medium text-slate-800">
                  {formatItemUnitPrice(displayItemUnitPrice(item))}원
                </p>
              ) : (
                <p className="text-sm text-slate-500">품목 목록 BOM에서 등록 후 자동 계산</p>
              )}
            </div>
            <p className="text-xs text-slate-500">
              조립제품 단가는 BOM 구성 반제품 단가 합으로 반영됩니다.
            </p>
          </section>
        ) : null}

        {showProductUnitPriceField ? (
          <section className="space-y-2 rounded-lg border border-sky-100 bg-sky-50/50 px-3 py-2.5 text-xs text-sky-950">
            <p className="font-semibold text-sky-900">고객 공정 분리 발주 (권장)</p>
            <p>
              고객이 SMD·후공정 코드를 나눠 주면 품목도 <strong>2개</strong>로 등록하세요. 발주·출하·거래명세는
              고객 문서와 1:1로 맞추고, 아래 <strong>보드 묶음 키</strong>만 같게 두면 생산에서 한 보드로
              묶입니다. 수량 이중집계를 피하려면 SMD 품목은 SMD 단가만, 후공정 품목은 후공정 단가만 넣으세요.
            </p>
          </section>
        ) : null}

        {showProductUnitPriceField ? (
          <section className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">표준단가</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block text-sm">
                <span className={ERP_FIELD_LABEL_CLASS}>SMD</span>
                <QuoteNumericInput
                  min={0}
                  value={String(form.smdUnitPrice > 0 ? form.smdUnitPrice : '')}
                  onChange={(raw) => updateSemiFinishedPriceField('smdUnitPrice', raw)}
                  className={ERP_FIELD_INPUT_CLASS}
                  placeholder="0"
                />
              </label>
              <label className="block text-sm">
                <span className={ERP_FIELD_LABEL_CLASS}>후공정</span>
                <QuoteNumericInput
                  min={0}
                  value={String(form.dipUnitPrice > 0 ? form.dipUnitPrice : '')}
                  onChange={(raw) => updateSemiFinishedPriceField('dipUnitPrice', raw)}
                  className={ERP_FIELD_INPUT_CLASS}
                  placeholder="0"
                />
              </label>
              <label className="block text-sm">
                <span className={ERP_FIELD_LABEL_CLASS}>자재비</span>
                <QuoteNumericInput
                  min={0}
                  value={String(form.materialUnitPrice > 0 ? form.materialUnitPrice : '')}
                  onChange={(raw) => updateSemiFinishedPriceField('materialUnitPrice', raw)}
                  className={ERP_FIELD_INPUT_CLASS}
                  placeholder="0"
                />
              </label>
            </div>
            <p className="text-xs text-slate-500">대당 SMD · 후공정 · 자재비입니다. 공정 분리 품목이면 해당 공정 단가만 넣으세요.</p>
          </section>
        ) : null}

        {showProductUnitPriceField ? (
          <section className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">보드 묶음</p>
            <label className="block text-sm">
              <span className={ERP_FIELD_LABEL_CLASS}>보드 묶음 키</span>
              <input
                value={form.boardGroupKey}
                onChange={(event) => updateForm('boardGroupKey', event.target.value)}
                className={ERP_FIELD_INPUT_CLASS}
                placeholder="예: MINI-MAIN (SMD·후공정 품목에 동일하게)"
              />
            </label>
            <p className="text-xs text-slate-500">
              같은 고객사의 SMD 품목·후공정 품목에 같은 키를 넣으면 생산계획에서 한 보드로 표시됩니다.
              발주 작업번호도 가능하면 같은 접두로 맞춰 주세요.
            </p>
          </section>
        ) : null}

        {showProductUnitPriceField && derivedProcessType === 'smt_post' ? (
          <section className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              공정별 분리 청구 (대안·비권장)
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block text-sm">
                <span className={ERP_FIELD_LABEL_CLASS}>SMD 코드</span>
                <input
                  value={form.smdBillingCode}
                  onChange={(event) => updateForm('smdBillingCode', event.target.value)}
                  className={ERP_FIELD_INPUT_CLASS}
                  placeholder="고객사 SMD 품목코드"
                />
              </label>
              <label className="block text-sm">
                <span className={ERP_FIELD_LABEL_CLASS}>후공정 코드</span>
                <input
                  value={form.postBillingCode}
                  onChange={(event) => updateForm('postBillingCode', event.target.value)}
                  className={ERP_FIELD_INPUT_CLASS}
                  placeholder="고객사 후공정 품목코드"
                />
              </label>
            </div>
            <p className="text-xs text-slate-500">
              품목 하나로 두고 출력만 두 줄로 찢는 방식입니다. 고객이 공정별 코드로 발주하는 경우에는 위의
              품목 2개 + 보드 묶음이 더 단순합니다.
            </p>
          </section>
        ) : null}

        {/* C. 생산 기준 (접이식) */}
        {showProductUnitPriceField ? (
          <OpenableDetails
            key={`production-std-${form.pcbSideMode || 'none'}-${item?.id || 'new'}`}
            className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3"
            openInitially={
              form.productionStd.arrayCount > 0 ||
              form.productionStd.partCount > 0 ||
              form.productionStd.partCountTop > 0 ||
              form.productionStd.partCountBot > 0 ||
              form.productionStd.tactTimeSec > 0 ||
              form.productionStd.tactTimeTopSec > 0 ||
              form.productionStd.tactTimeBotSec > 0
            }
            summary={
              <>
                생산 기준
                <span className="ml-2 text-xs font-normal text-slate-500">
                  Array · 종수 · Tech Time(장비 패널 초) · 목록 미표시
                </span>
              </>
            }
          >
            <div className="mt-3 space-y-3">
              <label className="block text-sm sm:max-w-[12rem]">
                <span className={ERP_FIELD_LABEL_CLASS}>Array (패널당 PCB 수)</span>
                <QuoteNumericInput
                  min={0}
                  value={String(
                    form.productionStd.arrayCount > 0 ? form.productionStd.arrayCount : '',
                  )}
                  onChange={(raw) =>
                    updateForm('productionStd', {
                      ...form.productionStd,
                      arrayCount: Math.max(0, Math.floor(Number(raw) || 0)),
                    })
                  }
                  className={ERP_FIELD_INPUT_CLASS}
                  placeholder="1"
                />
                <span className="mt-1 block text-[11px] text-slate-400">
                  미입력·1 = 낱장. 장비 Tech Time ÷ Array = 1대당 초
                </span>
              </label>
              {isSplitItemPcbSideMode(form.pcbSideMode) ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>종수 (TOP)</span>
                    <QuoteNumericInput
                      min={0}
                      value={String(
                        form.productionStd.partCountTop > 0
                          ? form.productionStd.partCountTop
                          : '',
                      )}
                      onChange={(raw) =>
                        updateForm('productionStd', {
                          ...form.productionStd,
                          partCountTop: Math.max(0, Math.floor(Number(raw) || 0)),
                        })
                      }
                      className={ERP_FIELD_INPUT_CLASS}
                      placeholder="0"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>Tech Time TOP (초·패널)</span>
                    <QuoteNumericInput
                      min={0}
                      value={String(
                        form.productionStd.tactTimeTopSec > 0
                          ? form.productionStd.tactTimeTopSec
                          : '',
                      )}
                      onChange={(raw) =>
                        updateForm('productionStd', {
                          ...form.productionStd,
                          tactTimeTopSec: Math.max(0, Math.floor(Number(raw) || 0)),
                        })
                      }
                      className={ERP_FIELD_INPUT_CLASS}
                      placeholder="0"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>종수 (BOT)</span>
                    <QuoteNumericInput
                      min={0}
                      value={String(
                        form.productionStd.partCountBot > 0
                          ? form.productionStd.partCountBot
                          : '',
                      )}
                      onChange={(raw) =>
                        updateForm('productionStd', {
                          ...form.productionStd,
                          partCountBot: Math.max(0, Math.floor(Number(raw) || 0)),
                        })
                      }
                      className={ERP_FIELD_INPUT_CLASS}
                      placeholder="0"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>Tech Time BOT (초·패널)</span>
                    <QuoteNumericInput
                      min={0}
                      value={String(
                        form.productionStd.tactTimeBotSec > 0
                          ? form.productionStd.tactTimeBotSec
                          : '',
                      )}
                      onChange={(raw) =>
                        updateForm('productionStd', {
                          ...form.productionStd,
                          tactTimeBotSec: Math.max(0, Math.floor(Number(raw) || 0)),
                        })
                      }
                      className={ERP_FIELD_INPUT_CLASS}
                      placeholder="0"
                    />
                  </label>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>종수</span>
                    <QuoteNumericInput
                      min={0}
                      value={String(
                        form.productionStd.partCount > 0 ? form.productionStd.partCount : '',
                      )}
                      onChange={(raw) =>
                        updateForm('productionStd', {
                          ...form.productionStd,
                          partCount: Math.max(0, Math.floor(Number(raw) || 0)),
                        })
                      }
                      className={ERP_FIELD_INPUT_CLASS}
                      placeholder="0"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>Tech Time (초·패널)</span>
                    <QuoteNumericInput
                      min={0}
                      value={String(
                        form.productionStd.tactTimeSec > 0 ? form.productionStd.tactTimeSec : '',
                      )}
                      onChange={(raw) =>
                        updateForm('productionStd', {
                          ...form.productionStd,
                          tactTimeSec: Math.max(0, Math.floor(Number(raw) || 0)),
                        })
                      }
                      className={ERP_FIELD_INPUT_CLASS}
                      placeholder="0"
                    />
                  </label>
                </div>
              )}
              <p className="text-[11px] leading-relaxed text-slate-400">
                Tech Time은 SMT 장비에 표시되는 값(패널 1회)을 그대로 입력하세요. Array가 2이면 그
                시간에 PCB 2대가 나옵니다.
              </p>
            </div>
          </OpenableDetails>
        ) : null}

        {/* D. 자재 속성 — 원자재는 표 레이아웃에 포함, 부자재 등만 여기 */}
        {!showRawMaterialTypeField && showMaterialDetailFields ? (
          <section className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">자재 속성</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {showMaterialDetailFields ? (
                <>
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>패키지</span>
                    <input
                      value={form.package}
                      onChange={(event) => updateForm('package', event.target.value)}
                      placeholder="예: QFN, SOP, 0603"
                      className={ERP_FIELD_INPUT_CLASS}
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>사양</span>
                    <input
                      value={form.specification}
                      onChange={(event) => updateForm('specification', event.target.value)}
                      className={ERP_FIELD_INPUT_CLASS}
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={ERP_FIELD_LABEL_CLASS}>MPN</span>
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1">
                        <input
                          value={form.mpn}
                          onChange={(event) => updateForm('mpn', event.target.value)}
                          className={`${ERP_FIELD_INPUT_CLASS} min-w-0 flex-1 font-mono`}
                          aria-label="MPN"
                        />
                        <button
                          type="button"
                          title="대체 MPN 추가"
                          aria-label="대체 MPN 추가"
                          onClick={() =>
                            updateForm('alternateMpns', [...form.alternateMpns, ''])
                          }
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-lg leading-none text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                        >
                          +
                        </button>
                      </div>
                      {form.alternateMpns.map((mpn, index) => (
                        <div key={`alt-mpn-${index}`} className="flex items-center gap-1">
                          <input
                            value={mpn}
                            onChange={(event) => {
                              const next = [...form.alternateMpns]
                              next[index] = event.target.value
                              updateForm('alternateMpns', next)
                            }}
                            placeholder="대체 MPN"
                            className={`${ERP_FIELD_INPUT_CLASS} min-w-0 flex-1 font-mono`}
                            aria-label={`대체 MPN ${index + 1}`}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateForm(
                                'alternateMpns',
                                form.alternateMpns.filter((_, itemIndex) => itemIndex !== index),
                              )
                            }
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg leading-none text-slate-400 hover:bg-slate-100 hover:text-red-600"
                            aria-label={`대체 MPN ${index + 1} 삭제`}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  </label>
                </>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </ErpModal>

    <ChangeReasonModal
      open={reasonOpen}
      saving={saving}
      onCancel={() => {
        if (saving) return
        setReasonOpen(false)
        setPendingForm(null)
      }}
      onConfirm={(reason) => {
        if (!pendingForm) return
        void commitItemSave(pendingForm, reason).then(() => {
          setReasonOpen(false)
          setPendingForm(null)
        })
      }}
    />
    </>
  )
}

export function ItemModal({ open, ...props }: ItemModalProps) {
  if (!open) return null
  return <ItemModalContent {...props} />
}
