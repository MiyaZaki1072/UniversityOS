import { Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  createTransaction,
  deleteTransaction,
  errorMessage,
  extractFieldErrors,
  updateTransaction,
} from '../../lib/financeApi'
import type { FinanceCategory, Transaction, TransactionKind } from '../../lib/financeTypes'
import { dateKeyInTz, timeInTz } from '../../lib/format'
import { Button } from '../ui/Button'
import { FormField } from '../ui/FormField'
import { Drawer } from '../ui/Overlay'
import { SelectField, TextAreaField } from '../ui/SelectField'

interface TransactionDrawerProps {
  open: boolean
  onClose: () => void
  transaction: Transaction | null
  categories: FinanceCategory[]
  onSaved: (tx: Transaction, isNew: boolean) => void
  onDeleted?: (tx: Transaction) => void
}

function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase()
}

export function TransactionDrawer({
  open,
  onClose,
  transaction,
  categories,
  onSaved,
  onDeleted,
}: TransactionDrawerProps) {
  const [kind, setKind] = useState<TransactionKind>('expense')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [merchant, setMerchant] = useState('')
  const [note, setNote] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagDraft, setTagDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [topError, setTopError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const editingCategoryId = transaction?.category.id ?? null

  const availableCategories = useMemo(
    () =>
      categories.filter(
        (c) => c.kind === kind && (!c.archived || (editingCategoryId !== null && c.id === editingCategoryId)),
      ),
    [categories, kind, editingCategoryId],
  )

  const effectiveCategoryId =
    categoryId && availableCategories.some((c) => String(c.id) === categoryId)
      ? categoryId
      : availableCategories[0]
        ? String(availableCategories[0].id)
        : ''

  useEffect(() => {
    if (!open) return
    setTopError(null)
    setFieldErrors({})
    setTagDraft('')
    if (transaction) {
      setKind(transaction.kind)
      setAmount(transaction.amount)
      setDate(dateKeyInTz(transaction.occurred_at))
      setTime(timeInTz(transaction.occurred_at))
      setCategoryId(String(transaction.category.id))
      setMerchant(transaction.merchant)
      setNote(transaction.note)
      setTags(transaction.tags)
    } else {
      const now = new Date()
      setKind('expense')
      setAmount('')
      setDate(dateKeyInTz(now))
      setTime(timeInTz(now))
      setCategoryId('')
      setMerchant('')
      setNote('')
      setTags([])
    }
  }, [open, transaction])

  const handleKindChange = (nextKind: TransactionKind) => {
    setKind(nextKind)
    const matching = categories.filter(
      (c) => c.kind === nextKind && (!c.archived || (editingCategoryId !== null && c.id === editingCategoryId)),
    )
    if (!matching.some((c) => String(c.id) === categoryId)) {
      setCategoryId(matching[0] ? String(matching[0].id) : '')
    }
  }

  const commitDraftTags = (raw: string, base: string[]): string[] => {
    const parts = raw
      .split(',')
      .map(normalizeTag)
      .filter((t) => t.length > 0 && t.length <= 32)
    const merged = [...base]
    for (const part of parts) {
      if (merged.length >= 10) break
      if (!merged.includes(part)) merged.push(part)
    }
    return merged
  }

  const handleTagKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      if (!tagDraft.trim()) return
      setTags((prev) => commitDraftTags(tagDraft, prev))
      setTagDraft('')
    } else if (e.key === 'Backspace' && !tagDraft && tags.length > 0) {
      setTags((prev) => prev.slice(0, -1))
    }
  }

  const removeTag = (tag: string) => {
    setTags((prev) => prev.filter((t) => t !== tag))
  }

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault()
    const nextFields: Record<string, string> = {}
    const trimmedAmount = amount.trim()
    if (!trimmedAmount) nextFields.amount = 'Enter an amount.'
    if (!effectiveCategoryId) nextFields.category = 'Choose a category.'
    if (!date) nextFields.occurred_at = 'Choose a date.'
    if (Object.keys(nextFields).length > 0) {
      setFieldErrors(nextFields)
      return
    }

    const finalTags = tagDraft.trim() ? commitDraftTags(tagDraft, tags) : tags
    const timePart = time || '00:00'
    const occurredAt = `${date}T${timePart.length === 5 ? `${timePart}:00` : timePart}+07:00`

    const payload = {
      kind,
      amount: trimmedAmount,
      occurred_at: occurredAt,
      category: Number(effectiveCategoryId),
      merchant: merchant.trim(),
      note: note.trim(),
      tags: finalTags,
    }

    setSaving(true)
    setTopError(null)
    setFieldErrors({})
    try {
      const saved = transaction
        ? await updateTransaction(transaction.id, payload)
        : await createTransaction(payload)
      onSaved(saved, !transaction)
      onClose()
    } catch (err) {
      const fields = extractFieldErrors(err)
      setFieldErrors(fields)
      if (Object.keys(fields).length === 0) {
        setTopError(errorMessage(err, "Couldn't save entry."))
      }
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!transaction) return
    setDeleting(true)
    setTopError(null)
    try {
      await deleteTransaction(transaction.id)
      onDeleted?.(transaction)
      onClose()
    } catch (err) {
      setTopError(errorMessage(err, "Couldn't move entry to trash."))
    } finally {
      setDeleting(false)
    }
  }

  const categoryOptions = availableCategories.map((c) => ({
    value: String(c.id),
    label: c.archived ? `${c.name} (archived)` : c.name,
  }))

  return (
    <Drawer
      open={open}
      onClose={() => !saving && !deleting && onClose()}
      title={transaction ? 'Edit entry' : 'New entry'}
      side="right"
      size="lg"
    >
      <div className="flex items-center gap-3 px-5 pr-12 h-12 shrink-0 border-b-2 border-border-strong">
        <span className="micro text-accent-strong">FORM M-1</span>
        <h2 className="font-display font-medium text-ink truncate">
          {transaction ? 'Edit entry' : 'New entry'}
        </h2>
      </div>

      <form
        id="money-tx-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="p-5 overflow-y-auto flex-1 flex flex-col gap-4"
      >
        {topError && (
          <div role="alert" className="p-3 border-[1.5px] border-danger bg-danger-wash rounded-xs text-[13px] text-ink">
            {topError}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="micro !text-ink">Kind</span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Entry kind">
            {(['expense', 'income'] as const).map((k) => {
              const active = kind === k
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleKindChange(k)}
                  className={`h-10 rounded-xs border text-[13.5px] font-medium cursor-pointer transition-colors ${
                    active
                      ? k === 'expense'
                        ? 'border-accent-strong bg-accent-wash text-accent-strong'
                        : 'border-sage bg-sage-wash text-sage-ink'
                      : 'border-border-strong bg-surface-sunken text-ink-muted hover:text-ink'
                  }`}
                >
                  {k === 'expense' ? '− Expense' : '+ Income'}
                </button>
              )
            })}
          </div>
          {fieldErrors.kind && <p className="text-[12px] text-danger">{fieldErrors.kind}</p>}
        </div>

        <FormField
          label="Amount (THB)"
          type="text"
          inputMode="decimal"
          mono
          placeholder="0.00"
          autoFocus
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={fieldErrors.amount}
        />

        <div className="grid grid-cols-2 gap-3">
          <FormField
            label="Date"
            type="date"
            mono
            value={date}
            onChange={(e) => setDate(e.target.value)}
            error={fieldErrors.occurred_at}
          />
          <FormField
            label="Time"
            type="time"
            mono
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </div>

        <SelectField
          label="Category"
          value={effectiveCategoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          options={
            categoryOptions.length > 0
              ? categoryOptions
              : [{ value: '', label: `No ${kind} categories available` }]
          }
          error={fieldErrors.category}
        />

        <FormField
          label={kind === 'expense' ? 'Merchant / Payee' : 'Source / Payer'}
          placeholder={kind === 'expense' ? 'e.g. 7-Eleven' : 'e.g. Monthly allowance'}
          maxLength={120}
          value={merchant}
          onChange={(e) => setMerchant(e.target.value)}
          error={fieldErrors.merchant}
        />

        <TextAreaField
          label="Note"
          placeholder="Optional details"
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          error={fieldErrors.note}
        />

        <div className="flex flex-col gap-1.5">
          <label htmlFor="tx-tags-input" className="micro !text-ink">
            Tags
          </label>
          <div
            className={`min-h-10 px-2.5 py-1.5 bg-surface border rounded-xs flex flex-wrap items-center gap-1.5 focus-within:border-accent ${
              fieldErrors.tags ? 'border-danger' : 'border-border-strong'
            }`}
          >
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs bg-surface-2 border border-border text-[12px] text-ink tabular"
              >
                #{tag}
                <button
                  type="button"
                  onClick={() => removeTag(tag)}
                  aria-label={`Remove tag ${tag}`}
                  className="text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            <input
              id="tx-tags-input"
              type="text"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={handleTagKeyDown}
              onBlur={() => {
                if (tagDraft.trim()) {
                  setTags((prev) => commitDraftTags(tagDraft, prev))
                  setTagDraft('')
                }
              }}
              placeholder={tags.length >= 10 ? 'Max 10 tags' : 'Type tag, press Enter or comma'}
              disabled={tags.length >= 10}
              className="flex-1 min-w-[120px] h-7 bg-transparent text-[13.5px] text-ink placeholder:text-ink-faint focus:outline-none"
            />
          </div>
          {fieldErrors.tags ? (
            <p className="text-[12px] text-danger">{fieldErrors.tags}</p>
          ) : (
            <p className="text-[12px] text-ink-muted">Up to 10 tags, lower-cased automatically.</p>
          )}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 shrink-0 border-t border-rule bg-surface-sunken">
        <div>
          {transaction && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={<Trash2 size={14} />}
              disabled={saving || deleting}
              onClick={() => void handleDelete()}
              className="!text-danger hover:!bg-danger-wash"
            >
              {deleting ? 'Moving…' : 'Trash'}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" disabled={saving || deleting} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="money-tx-form" variant="primary" disabled={saving || deleting}>
            {saving ? 'Saving…' : transaction ? 'Save changes' : 'Add entry'}
          </Button>
        </div>
      </div>
    </Drawer>
  )
}
