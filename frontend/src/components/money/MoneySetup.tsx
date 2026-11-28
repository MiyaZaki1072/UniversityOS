import { Archive, ArchiveRestore, Pencil, Plus, Repeat, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  createBudget,
  createCategory,
  createRecurringRule,
  deleteBudget,
  deleteCategory,
  deleteRecurringRule,
  errorMessage,
  extractFieldErrors,
  listBudgets,
  listCategories,
  listRecurringRules,
  updateBudget,
  updateCategory,
  updateRecurringRule,
} from '../../lib/financeApi'
import {
  FINANCE_COLOR_OPTIONS,
  categoryIdOf,
  getCategoryColor,
  type Budget,
  type FinanceCategory,
  type RecurringFrequency,
  type RecurringRule,
  type TransactionKind,
} from '../../lib/financeTypes'
import { dateKeyInTz, formatTHB } from '../../lib/format'
import { Button } from '../ui/Button'
import { FormField } from '../ui/FormField'
import { Modal } from '../ui/Overlay'
import { EmptyState, ErrorNotice, RecordCard, SectionHeader, SkeletonRows } from '../ui/Panels'
import { SelectField, TextAreaField } from '../ui/SelectField'
import { StatusStamp } from '../ui/StatusStamp'
import { CategoryChip } from './CategoryChip'

interface MoneySetupProps {
  onChanged: () => void
}

const FREQ_UNIT: Record<RecurringFrequency, [string, string]> = {
  weekly: ['week', 'weeks'],
  monthly: ['month', 'months'],
  yearly: ['year', 'years'],
}

function formatFrequency(freq: RecurringFrequency, interval: number): string {
  const [sing, plur] = FREQ_UNIT[freq]
  return interval === 1 ? `Every ${sing}` : `Every ${interval} ${plur}`
}

function shortTime(t: string): string {
  return t ? t.slice(0, 5) : '09:00'
}

export function MoneySetup({ onChanged }: MoneySetupProps) {
  const [categories, setCategories] = useState<FinanceCategory[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [rules, setRules] = useState<RecurringRule[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)

  /* ---- Category modal & actions ---- */
  const [catError, setCatError] = useState<string | null>(null)
  const [catModalOpen, setCatModalOpen] = useState(false)
  const [editingCat, setEditingCat] = useState<FinanceCategory | null>(null)
  const [catKind, setCatKind] = useState<TransactionKind>('expense')
  const [catName, setCatName] = useState('')
  const [catColor, setCatColor] = useState('amber')
  const [catSaving, setCatSaving] = useState(false)
  const [catFields, setCatFields] = useState<Record<string, string>>({})
  const [catFormError, setCatFormError] = useState<string | null>(null)
  const [deleteCatTarget, setDeleteCatTarget] = useState<FinanceCategory | null>(null)
  const [deletingCat, setDeletingCat] = useState(false)

  /* ---- Budget modal & actions ---- */
  const [budgetError, setBudgetError] = useState<string | null>(null)
  const [budgetModalCat, setBudgetModalCat] = useState<FinanceCategory | null>(null)
  const [editingBudget, setEditingBudget] = useState<Budget | null>(null)
  const [budgetAmount, setBudgetAmount] = useState('')
  const [budgetSaving, setBudgetSaving] = useState(false)
  const [budgetFields, setBudgetFields] = useState<Record<string, string>>({})
  const [budgetFormError, setBudgetFormError] = useState<string | null>(null)
  const [deleteBudgetTarget, setDeleteBudgetTarget] = useState<{ budget: Budget; catName: string } | null>(null)
  const [deletingBudget, setDeletingBudget] = useState(false)

  /* ---- Recurring rule modal & actions ---- */
  const [ruleError, setRuleError] = useState<string | null>(null)
  const [ruleModalOpen, setRuleModalOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null)
  const [ruleKind, setRuleKind] = useState<TransactionKind>('expense')
  const [ruleAmount, setRuleAmount] = useState('')
  const [ruleCategoryId, setRuleCategoryId] = useState('')
  const [ruleMerchant, setRuleMerchant] = useState('')
  const [ruleNote, setRuleNote] = useState('')
  const [ruleTags, setRuleTags] = useState<string[]>([])
  const [ruleTagDraft, setRuleTagDraft] = useState('')
  const [ruleFrequency, setRuleFrequency] = useState<RecurringFrequency>('monthly')
  const [ruleInterval, setRuleInterval] = useState('1')
  const [ruleStartDate, setRuleStartDate] = useState('')
  const [ruleEndDate, setRuleEndDate] = useState('')
  const [ruleTime, setRuleTime] = useState('09:00')
  const [ruleActive, setRuleActive] = useState(true)
  const [ruleSaving, setRuleSaving] = useState(false)
  const [ruleFields, setRuleFields] = useState<Record<string, string>>({})
  const [ruleFormError, setRuleFormError] = useState<string | null>(null)
  const [deleteRuleTarget, setDeleteRuleTarget] = useState<RecurringRule | null>(null)
  const [deletingRule, setDeletingRule] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [cats, buds, recs] = await Promise.all([
        listCategories({ include_archived: true }),
        listBudgets(),
        listRecurringRules(),
      ])
      setCategories(cats)
      setBudgets(buds)
      setRules(recs)
    } catch (err) {
      setError(errorMessage(err, "Couldn't load money setup."))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])
  const budgetByCategoryId = useMemo(
    () => new Map(budgets.map((b) => [categoryIdOf(b.category), b])),
    [budgets],
  )

  const visibleCategories = useMemo(
    () => (showArchived ? categories : categories.filter((c) => !c.archived)),
    [categories, showArchived],
  )
  const expenseCategories = useMemo(
    () => visibleCategories.filter((c) => c.kind === 'expense'),
    [visibleCategories],
  )
  const incomeCategories = useMemo(
    () => visibleCategories.filter((c) => c.kind === 'income'),
    [visibleCategories],
  )
  const activeExpenseCategories = useMemo(
    () => categories.filter((c) => c.kind === 'expense' && !c.archived),
    [categories],
  )

  const ruleCategoryOptions = useMemo(() => {
    const editingCatId = editingRule ? categoryIdOf(editingRule.category) : null
    return categories
      .filter((c) => c.kind === ruleKind && (!c.archived || c.id === editingCatId))
      .map((c) => ({ value: String(c.id), label: c.archived ? `${c.name} (archived)` : c.name }))
  }, [categories, ruleKind, editingRule])

  /* ---------------- Category handlers ---------------- */

  const openNewCategory = (kind: TransactionKind = 'expense') => {
    setEditingCat(null)
    setCatKind(kind)
    setCatName('')
    setCatColor('amber')
    setCatFields({})
    setCatFormError(null)
    setCatModalOpen(true)
  }

  const openEditCategory = (cat: FinanceCategory) => {
    setEditingCat(cat)
    setCatKind(cat.kind)
    setCatName(cat.name)
    setCatColor(getCategoryColor(cat.color).key === 'muted' ? 'amber' : getCategoryColor(cat.color).key)
    setCatFields({})
    setCatFormError(null)
    setCatModalOpen(true)
  }

  const saveCategory = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!catName.trim()) {
      setCatFields({ name: 'Enter a category name.' })
      return
    }
    setCatSaving(true)
    setCatFields({})
    setCatFormError(null)
    try {
      if (editingCat) {
        await updateCategory(editingCat.id, { name: catName.trim(), color: catColor })
      } else {
        await createCategory({ kind: catKind, name: catName.trim(), color: catColor })
      }
      setCatModalOpen(false)
      await loadAll()
      onChanged()
    } catch (err) {
      const fields = extractFieldErrors(err)
      setCatFields(fields)
      if (Object.keys(fields).length === 0) {
        setCatFormError(errorMessage(err, "Couldn't save category."))
      }
    } finally {
      setCatSaving(false)
    }
  }

  const toggleArchiveCategory = async (cat: FinanceCategory) => {
    setCatError(null)
    try {
      await updateCategory(cat.id, { archived: !cat.archived })
      await loadAll()
      onChanged()
    } catch (err) {
      setCatError(errorMessage(err, "Couldn't update category."))
    }
  }

  const confirmDeleteCategory = async () => {
    if (!deleteCatTarget) return
    setDeletingCat(true)
    setCatError(null)
    try {
      await deleteCategory(deleteCatTarget.id)
      setDeleteCatTarget(null)
      await loadAll()
      onChanged()
    } catch (err) {
      setCatError(errorMessage(err, "Couldn't delete category."))
      setDeleteCatTarget(null)
    } finally {
      setDeletingCat(false)
    }
  }

  /* ---------------- Budget handlers ---------------- */

  const openBudgetModal = (cat: FinanceCategory, existing: Budget | null) => {
    setBudgetModalCat(cat)
    setEditingBudget(existing)
    setBudgetAmount(existing ? existing.amount : '')
    setBudgetFields({})
    setBudgetFormError(null)
  }

  const saveBudget = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!budgetModalCat) return
    const trimmed = budgetAmount.trim()
    if (!trimmed) {
      setBudgetFields({ amount: 'Enter a monthly budget amount.' })
      return
    }
    setBudgetSaving(true)
    setBudgetFields({})
    setBudgetFormError(null)
    try {
      if (editingBudget) {
        await updateBudget(editingBudget.id, { amount: trimmed })
      } else {
        await createBudget({ category: budgetModalCat.id, amount: trimmed })
      }
      setBudgetModalCat(null)
      setEditingBudget(null)
      await loadAll()
      onChanged()
    } catch (err) {
      const fields = extractFieldErrors(err)
      setBudgetFields(fields)
      if (Object.keys(fields).length === 0) {
        setBudgetFormError(errorMessage(err, "Couldn't save budget."))
      }
    } finally {
      setBudgetSaving(false)
    }
  }

  const confirmDeleteBudget = async () => {
    if (!deleteBudgetTarget) return
    setDeletingBudget(true)
    setBudgetError(null)
    try {
      await deleteBudget(deleteBudgetTarget.budget.id)
      setDeleteBudgetTarget(null)
      await loadAll()
      onChanged()
    } catch (err) {
      setBudgetError(errorMessage(err, "Couldn't remove budget."))
      setDeleteBudgetTarget(null)
    } finally {
      setDeletingBudget(false)
    }
  }

  /* ---------------- Recurring rule handlers ---------------- */

  const openNewRule = () => {
    const firstExpense = categories.find((c) => c.kind === 'expense' && !c.archived)
    setEditingRule(null)
    setRuleKind('expense')
    setRuleAmount('')
    setRuleCategoryId(firstExpense ? String(firstExpense.id) : '')
    setRuleMerchant('')
    setRuleNote('')
    setRuleTags([])
    setRuleTagDraft('')
    setRuleFrequency('monthly')
    setRuleInterval('1')
    setRuleStartDate(dateKeyInTz(new Date()))
    setRuleEndDate('')
    setRuleTime('09:00')
    setRuleActive(true)
    setRuleFields({})
    setRuleFormError(null)
    setRuleModalOpen(true)
  }

  const openEditRule = (rule: RecurringRule) => {
    setEditingRule(rule)
    setRuleKind(rule.kind)
    setRuleAmount(rule.amount)
    setRuleCategoryId(String(categoryIdOf(rule.category)))
    setRuleMerchant(rule.merchant)
    setRuleNote(rule.note)
    setRuleTags(rule.tags ?? [])
    setRuleTagDraft('')
    setRuleFrequency(rule.frequency)
    setRuleInterval(String(rule.interval))
    setRuleStartDate(rule.start_date)
    setRuleEndDate(rule.end_date ?? '')
    setRuleTime(shortTime(rule.time_of_day))
    setRuleActive(rule.active)
    setRuleFields({})
    setRuleFormError(null)
    setRuleModalOpen(true)
  }

  const handleRuleKindChange = (nextKind: TransactionKind) => {
    setRuleKind(nextKind)
    const matching = categories.filter((c) => c.kind === nextKind && !c.archived)
    if (!matching.some((c) => String(c.id) === ruleCategoryId)) {
      setRuleCategoryId(matching[0] ? String(matching[0].id) : '')
    }
  }

  const commitRuleTags = (raw: string, base: string[]): string[] => {
    const parts = raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((t) => t.length > 0 && t.length <= 32)
    const merged = [...base]
    for (const part of parts) {
      if (merged.length >= 10) break
      if (!merged.includes(part)) merged.push(part)
    }
    return merged
  }

  const handleRuleTagKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      if (!ruleTagDraft.trim()) return
      setRuleTags((prev) => commitRuleTags(ruleTagDraft, prev))
      setRuleTagDraft('')
    } else if (e.key === 'Backspace' && !ruleTagDraft && ruleTags.length > 0) {
      setRuleTags((prev) => prev.slice(0, -1))
    }
  }

  const saveRule = async (e?: FormEvent) => {
    e?.preventDefault()
    const nextFields: Record<string, string> = {}
    if (!ruleAmount.trim()) nextFields.amount = 'Enter an amount.'
    if (!ruleCategoryId) nextFields.category = 'Choose a category.'
    if (!ruleStartDate) nextFields.start_date = 'Choose a start date.'
    const parsedInterval = Number.parseInt(ruleInterval, 10)
    if (!Number.isFinite(parsedInterval) || parsedInterval < 1) {
      nextFields.interval = 'Interval must be at least 1.'
    }
    if (Object.keys(nextFields).length > 0) {
      setRuleFields(nextFields)
      return
    }

    const finalTags = ruleTagDraft.trim() ? commitRuleTags(ruleTagDraft, ruleTags) : ruleTags
    const payload = {
      kind: ruleKind,
      amount: ruleAmount.trim(),
      category: Number(ruleCategoryId),
      merchant: ruleMerchant.trim(),
      note: ruleNote.trim(),
      tags: finalTags,
      frequency: ruleFrequency,
      interval: parsedInterval,
      start_date: ruleStartDate,
      end_date: ruleEndDate || null,
      time_of_day: ruleTime || '09:00',
      active: ruleActive,
    }

    setRuleSaving(true)
    setRuleFields({})
    setRuleFormError(null)
    try {
      if (editingRule) {
        await updateRecurringRule(editingRule.id, payload)
      } else {
        await createRecurringRule(payload)
      }
      setRuleModalOpen(false)
      await loadAll()
      onChanged()
    } catch (err) {
      const fields = extractFieldErrors(err)
      setRuleFields(fields)
      if (Object.keys(fields).length === 0) {
        setRuleFormError(errorMessage(err, "Couldn't save recurring rule."))
      }
    } finally {
      setRuleSaving(false)
    }
  }

  const toggleRuleActive = async (rule: RecurringRule) => {
    setRuleError(null)
    try {
      await updateRecurringRule(rule.id, { active: !rule.active })
      await loadAll()
      onChanged()
    } catch (err) {
      setRuleError(errorMessage(err, "Couldn't update recurring rule."))
    }
  }

  const confirmDeleteRule = async () => {
    if (!deleteRuleTarget) return
    setDeletingRule(true)
    setRuleError(null)
    try {
      await deleteRecurringRule(deleteRuleTarget.id)
      setDeleteRuleTarget(null)
      await loadAll()
      onChanged()
    } catch (err) {
      setRuleError(errorMessage(err, "Couldn't delete recurring rule."))
      setDeleteRuleTarget(null)
    } finally {
      setDeletingRule(false)
    }
  }

  const renderCategoryList = (title: string, items: FinanceCategory[]) => (
    <div className="flex flex-col">
      <div className="px-4 sm:px-5 py-2 bg-surface-sunken border-b border-rule flex items-center justify-between">
        <span className="micro">{title}</span>
        <span className="tabular text-[11px] text-ink-faint">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="px-4 sm:px-5 py-4 text-[13px] text-ink-muted">No categories.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {items.map((cat) => (
            <li
              key={cat.id}
              className="px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <CategoryChip name={cat.name} color={cat.color} archived={cat.archived} />
                {cat.archived && <StatusStamp status="ARCHIVED" />}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => openEditCategory(cat)}
                  className="p-1.5 text-ink-muted hover:text-ink cursor-pointer"
                  aria-label={`Edit ${cat.name}`}
                >
                  <Pencil size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => void toggleArchiveCategory(cat)}
                  className="p-1.5 text-ink-muted hover:text-ink cursor-pointer"
                  aria-label={cat.archived ? `Unarchive ${cat.name}` : `Archive ${cat.name}`}
                  title={cat.archived ? 'Unarchive' : 'Archive'}
                >
                  {cat.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCatError(null)
                    setDeleteCatTarget(cat)
                  }}
                  className="p-1.5 text-ink-muted hover:text-danger cursor-pointer"
                  aria-label={`Delete ${cat.name}`}
                  title="Delete (only when unused)"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  if (error) {
    return (
      <RecordCard>
        <ErrorNotice message={error} onRetry={() => void loadAll()} />
      </RecordCard>
    )
  }

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      {/* 01 Categories */}
      <RecordCard>
        <SectionHeader
          index="01"
          title="Categories"
          meta={!loading ? `${categories.filter((c) => !c.archived).length} active` : undefined}
          action={
            <div className="flex items-center gap-2">
              <label className="hidden sm:inline-flex items-center gap-1.5 text-[12px] text-ink-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                  className="h-3.5 w-3.5 accent-accent"
                />
                Archived
              </label>
              <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => openNewCategory('expense')}>
                Add
              </Button>
            </div>
          }
        />

        <div className="sm:hidden px-4 py-2 border-b border-rule bg-surface-sunken">
          <label className="inline-flex items-center gap-2 text-[12.5px] text-ink-muted cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="h-3.5 w-3.5 accent-accent"
            />
            Show archived categories
          </label>
        </div>

        {catError && <ErrorNotice message={catError} />}

        {loading ? (
          <SkeletonRows rows={4} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 md:divide-x divide-rule">
            {renderCategoryList('Expense', expenseCategories)}
            {renderCategoryList('Income', incomeCategories)}
          </div>
        )}
      </RecordCard>

      {/* 02 Monthly budgets */}
      <RecordCard>
        <SectionHeader
          index="02"
          title="Monthly budgets"
          meta={!loading ? `${budgets.length} set` : undefined}
        />
        {budgetError && <ErrorNotice message={budgetError} />}
        {loading ? (
          <SkeletonRows rows={4} />
        ) : activeExpenseCategories.length === 0 ? (
          <EmptyState
            code="NO EXPENSE CATEGORIES"
            title="Add an expense category first"
            body="Monthly budgets attach to expense categories."
          />
        ) : (
          <ul className="divide-y divide-rule">
            {activeExpenseCategories.map((cat) => {
              const budget = budgetByCategoryId.get(cat.id) ?? null
              return (
                <li
                  key={cat.id}
                  className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <CategoryChip name={cat.name} color={cat.color} />
                  <div className="flex items-center gap-2 sm:gap-3">
                    <span
                      className={`tabular text-[14px] ${
                        budget ? 'text-ink font-medium' : 'text-ink-faint'
                      }`}
                    >
                      {budget ? formatTHB(budget.amount) : 'No limit'}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => openBudgetModal(cat, budget)}
                    >
                      {budget ? 'Edit' : 'Set'}
                    </Button>
                    {budget && (
                      <button
                        type="button"
                        onClick={() => {
                          setBudgetError(null)
                          setDeleteBudgetTarget({ budget, catName: cat.name })
                        }}
                        className="p-1.5 text-ink-muted hover:text-danger cursor-pointer"
                        aria-label={`Remove budget for ${cat.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </RecordCard>

      {/* 03 Recurring rules */}
      <RecordCard>
        <SectionHeader
          index="03"
          title="Recurring rules"
          meta={!loading ? `${rules.filter((r) => r.active).length} active` : undefined}
          action={
            <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={openNewRule}>
              New rule
            </Button>
          }
        />
        {ruleError && <ErrorNotice message={ruleError} />}
        {loading ? (
          <SkeletonRows rows={3} />
        ) : rules.length === 0 ? (
          <EmptyState
            code="NO RULES ON FILE"
            title="No recurring rules yet"
            body="Automate rent, allowance, subscriptions or regular bills. Entries generate automatically when due."
            action={
              <Button size="sm" variant="primary" icon={<Repeat size={14} />} onClick={openNewRule}>
                New recurring rule
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-rule">
            {rules.map((rule) => {
              const cat =
                typeof rule.category === 'number'
                  ? catMap.get(rule.category)
                  : { name: rule.category.name, color: rule.category.color, archived: false }
              const isIncome = rule.kind === 'income'
              return (
                <li
                  key={rule.id}
                  className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {cat && <CategoryChip name={cat.name} color={cat.color} archived={cat.archived} />}
                      <span className="font-medium text-ink break-words">
                        {rule.merchant || cat?.name || 'Recurring entry'}
                      </span>
                      <StatusStamp status={rule.active ? 'ACTIVE' : 'PAUSED'} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 tabular text-[12px] text-ink-muted">
                      <span>{formatFrequency(rule.frequency, rule.interval)}</span>
                      <span>·</span>
                      <span>at {shortTime(rule.time_of_day)}</span>
                      <span>·</span>
                      <span>from {rule.start_date}</span>
                      {rule.end_date && (
                        <>
                          <span>→</span>
                          <span>{rule.end_date}</span>
                        </>
                      )}
                    </div>
                    {rule.note && (
                      <p className="mt-1 text-[12.5px] text-ink-muted break-words">{rule.note}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3 shrink-0">
                    <span
                      className={`tabular text-[15px] font-medium ${
                        isIncome ? 'text-sage-ink' : 'text-ink'
                      }`}
                    >
                      {isIncome ? '+' : '−'}
                      {formatTHB(rule.amount)}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void toggleRuleActive(rule)}
                      >
                        {rule.active ? 'Pause' : 'Resume'}
                      </Button>
                      <button
                        type="button"
                        onClick={() => openEditRule(rule)}
                        className="p-1.5 text-ink-muted hover:text-ink cursor-pointer"
                        aria-label={`Edit rule ${rule.merchant || rule.id}`}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRuleError(null)
                          setDeleteRuleTarget(rule)
                        }}
                        className="p-1.5 text-ink-muted hover:text-danger cursor-pointer"
                        aria-label={`Delete rule ${rule.merchant || rule.id}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </RecordCard>

      {/* Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => !catSaving && setCatModalOpen(false)}
        label="FORM M-2"
        title={editingCat ? 'Edit category' : 'New category'}
        footer={
          <>
            <Button variant="ghost" disabled={catSaving} onClick={() => setCatModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={catSaving} onClick={() => void saveCategory()}>
              {catSaving ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void saveCategory(e)} className="grid gap-4">
          {catFormError && (
            <div role="alert" className="p-3 border border-danger bg-danger-wash rounded-xs text-[13px] text-ink">
              {catFormError}
            </div>
          )}
          {!editingCat && (
            <SelectField
              label="Kind"
              value={catKind}
              onChange={(e) => setCatKind(e.target.value as TransactionKind)}
              options={[
                { value: 'expense', label: 'Expense' },
                { value: 'income', label: 'Income' },
              ]}
              error={catFields.kind}
            />
          )}
          <FormField
            label="Name"
            placeholder="e.g. Coffee"
            maxLength={40}
            autoFocus
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            error={catFields.name}
          />
          <div className="flex flex-col gap-1.5">
            <span className="micro !text-ink">Colour</span>
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Category colour">
              {FINANCE_COLOR_OPTIONS.map((opt) => {
                const selected = catColor === opt.key
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setCatColor(opt.key)}
                    className={`h-9 px-2.5 rounded-xs border flex items-center gap-2 text-[12.5px] cursor-pointer transition-colors ${
                      selected
                        ? 'border-accent-strong bg-accent-wash text-ink font-medium'
                        : 'border-border bg-surface-sunken text-ink-muted hover:text-ink'
                    }`}
                  >
                    <span className={`w-3 h-3 rounded-[1px] shrink-0 ${opt.dotClass}`} aria-hidden="true" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                )
              })}
            </div>
            {catFields.color && <p className="text-[12px] text-danger">{catFields.color}</p>}
          </div>
          <button type="submit" className="hidden" />
        </form>
      </Modal>

      {/* Delete Category Confirm */}
      <Modal
        open={deleteCatTarget !== null}
        onClose={() => !deletingCat && setDeleteCatTarget(null)}
        label="CONFIRM DELETE"
        title="Delete category"
        footer={
          <>
            <Button variant="ghost" disabled={deletingCat} onClick={() => setDeleteCatTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              disabled={deletingCat}
              onClick={() => void confirmDeleteCategory()}
              className="!text-danger !border-danger"
            >
              {deletingCat ? 'Deleting…' : 'Delete'}
            </Button>
          </>
        }
      >
        {deleteCatTarget && (
          <p className="text-sm text-ink-muted">
            Delete <span className="text-ink font-medium">{deleteCatTarget.name}</span>? Only unused categories can be
            deleted; categories with existing entries must be archived instead.
          </p>
        )}
      </Modal>

      {/* Budget Modal */}
      <Modal
        open={budgetModalCat !== null}
        onClose={() => !budgetSaving && setBudgetModalCat(null)}
        label="FORM M-3"
        title={budgetModalCat ? `Monthly budget · ${budgetModalCat.name}` : 'Monthly budget'}
        footer={
          <>
            <Button variant="ghost" disabled={budgetSaving} onClick={() => setBudgetModalCat(null)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={budgetSaving} onClick={() => void saveBudget()}>
              {budgetSaving ? 'Saving…' : 'Save budget'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void saveBudget(e)} className="grid gap-4">
          {budgetFormError && (
            <div role="alert" className="p-3 border border-danger bg-danger-wash rounded-xs text-[13px] text-ink">
              {budgetFormError}
            </div>
          )}
          <FormField
            label="Monthly limit (THB)"
            type="text"
            inputMode="decimal"
            mono
            placeholder="5000.00"
            autoFocus
            value={budgetAmount}
            onChange={(e) => setBudgetAmount(e.target.value)}
            error={budgetFields.amount || budgetFields.category}
            hint="Applies every month to this expense category."
          />
          <button type="submit" className="hidden" />
        </form>
      </Modal>

      {/* Delete Budget Confirm */}
      <Modal
        open={deleteBudgetTarget !== null}
        onClose={() => !deletingBudget && setDeleteBudgetTarget(null)}
        label="CONFIRM REMOVE"
        title="Remove monthly budget"
        footer={
          <>
            <Button variant="ghost" disabled={deletingBudget} onClick={() => setDeleteBudgetTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              disabled={deletingBudget}
              onClick={() => void confirmDeleteBudget()}
              className="!text-danger !border-danger"
            >
              {deletingBudget ? 'Removing…' : 'Remove'}
            </Button>
          </>
        }
      >
        {deleteBudgetTarget && (
          <p className="text-sm text-ink-muted">
            Remove the monthly budget for{' '}
            <span className="text-ink font-medium">{deleteBudgetTarget.catName}</span> (
            <span className="tabular text-ink">{formatTHB(deleteBudgetTarget.budget.amount)}</span>)?
          </p>
        )}
      </Modal>

      {/* Recurring Rule Modal */}
      <Modal
        open={ruleModalOpen}
        onClose={() => !ruleSaving && setRuleModalOpen(false)}
        label="FORM M-4"
        title={editingRule ? 'Edit recurring rule' : 'New recurring rule'}
        footer={
          <>
            <Button variant="ghost" disabled={ruleSaving} onClick={() => setRuleModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={ruleSaving} onClick={() => void saveRule()}>
              {ruleSaving ? 'Saving…' : 'Save rule'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void saveRule(e)} className="grid gap-4">
          {ruleFormError && (
            <div role="alert" className="p-3 border border-danger bg-danger-wash rounded-xs text-[13px] text-ink">
              {ruleFormError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Rule kind">
            {(['expense', 'income'] as const).map((k) => {
              const active = ruleKind === k
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleRuleKindChange(k)}
                  className={`h-9 rounded-xs border text-[13px] font-medium cursor-pointer transition-colors ${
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField
              label="Amount (THB)"
              type="text"
              inputMode="decimal"
              mono
              placeholder="0.00"
              value={ruleAmount}
              onChange={(e) => setRuleAmount(e.target.value)}
              error={ruleFields.amount}
            />
            <SelectField
              label="Category"
              value={ruleCategoryId}
              onChange={(e) => setRuleCategoryId(e.target.value)}
              options={
                ruleCategoryOptions.length > 0
                  ? ruleCategoryOptions
                  : [{ value: '', label: `No ${ruleKind} categories` }]
              }
              error={ruleFields.category}
            />
          </div>

          <FormField
            label={ruleKind === 'expense' ? 'Merchant / Payee' : 'Source / Payer'}
            maxLength={120}
            placeholder="e.g. Dorm rent"
            value={ruleMerchant}
            onChange={(e) => setRuleMerchant(e.target.value)}
            error={ruleFields.merchant}
          />

          <div className="grid grid-cols-2 gap-3">
            <SelectField
              label="Frequency"
              value={ruleFrequency}
              onChange={(e) => setRuleFrequency(e.target.value as RecurringFrequency)}
              options={[
                { value: 'weekly', label: 'Weekly' },
                { value: 'monthly', label: 'Monthly' },
                { value: 'yearly', label: 'Yearly' },
              ]}
              error={ruleFields.frequency}
            />
            <FormField
              label="Every N"
              type="number"
              mono
              min={1}
              value={ruleInterval}
              onChange={(e) => setRuleInterval(e.target.value)}
              error={ruleFields.interval}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField
              label="Start date"
              type="date"
              mono
              value={ruleStartDate}
              onChange={(e) => setRuleStartDate(e.target.value)}
              error={ruleFields.start_date}
            />
            <FormField
              label="End date"
              type="date"
              mono
              value={ruleEndDate}
              onChange={(e) => setRuleEndDate(e.target.value)}
              error={ruleFields.end_date}
              hint="Optional"
            />
            <FormField
              label="Time"
              type="time"
              mono
              value={ruleTime}
              onChange={(e) => setRuleTime(e.target.value)}
              error={ruleFields.time_of_day}
            />
          </div>

          <TextAreaField
            label="Note"
            maxLength={2000}
            placeholder="Optional"
            value={ruleNote}
            onChange={(e) => setRuleNote(e.target.value)}
            error={ruleFields.note}
          />

          <div className="flex flex-col gap-1.5">
            <label htmlFor="rule-tags-input" className="micro !text-ink">
              Tags
            </label>
            <div className="min-h-10 px-2.5 py-1.5 bg-surface border border-border-strong rounded-xs flex flex-wrap items-center gap-1.5 focus-within:border-accent">
              {ruleTags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs bg-surface-2 border border-border text-[12px] text-ink tabular"
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() => setRuleTags((prev) => prev.filter((t) => t !== tag))}
                    aria-label={`Remove tag ${tag}`}
                    className="text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
              <input
                id="rule-tags-input"
                type="text"
                value={ruleTagDraft}
                onChange={(e) => setRuleTagDraft(e.target.value)}
                onKeyDown={handleRuleTagKeyDown}
                onBlur={() => {
                  if (ruleTagDraft.trim()) {
                    setRuleTags((prev) => commitRuleTags(ruleTagDraft, prev))
                    setRuleTagDraft('')
                  }
                }}
                placeholder={ruleTags.length >= 10 ? 'Max 10 tags' : 'Add tag, Enter or comma'}
                disabled={ruleTags.length >= 10}
                className="flex-1 min-w-[110px] h-7 bg-transparent text-[13px] text-ink placeholder:text-ink-faint focus:outline-none"
              />
            </div>
            {ruleFields.tags && <p className="text-[12px] text-danger">{ruleFields.tags}</p>}
          </div>

          <label className="flex items-center gap-2.5 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={ruleActive}
              onChange={(e) => setRuleActive(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            <span>Active (generate entries automatically when due)</span>
          </label>
          <p className="text-[12px] text-ink-muted">
            Editing a rule only affects future generated entries; entries already created stay untouched.
          </p>
          <button type="submit" className="hidden" />
        </form>
      </Modal>

      {/* Delete Recurring Rule Confirm */}
      <Modal
        open={deleteRuleTarget !== null}
        onClose={() => !deletingRule && setDeleteRuleTarget(null)}
        label="CONFIRM DELETE"
        title="Delete recurring rule"
        footer={
          <>
            <Button variant="ghost" disabled={deletingRule} onClick={() => setDeleteRuleTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              disabled={deletingRule}
              onClick={() => void confirmDeleteRule()}
              className="!text-danger !border-danger"
            >
              {deletingRule ? 'Deleting…' : 'Delete rule'}
            </Button>
          </>
        }
      >
        {deleteRuleTarget && (
          <p className="text-sm text-ink-muted">
            Delete recurring rule{' '}
            <span className="text-ink font-medium">
              {deleteRuleTarget.merchant || `#${deleteRuleTarget.id}`}
            </span>{' '}
            (<span className="tabular text-ink">{formatTHB(deleteRuleTarget.amount)}</span>)? Past entries generated by
            this rule will stay in your ledger.
          </p>
        )}
      </Modal>
    </div>
  )
}
