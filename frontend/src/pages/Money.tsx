import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Pencil,
  Plus,
  Repeat,
  Scale,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BudgetPanel } from '../components/money/BudgetPanel'
import { CategoryChip } from '../components/money/CategoryChip'
import { MoneyChangeLog } from '../components/money/MoneyChangeLog'
import { MoneySetup } from '../components/money/MoneySetup'
import { MoneyTrash } from '../components/money/MoneyTrash'
import { TransactionDrawer } from '../components/money/TransactionDrawer'
import { Button } from '../components/ui/Button'
import {
  EmptyState,
  ErrorNotice,
  PageHeader,
  RecordCard,
  SectionHeader,
  SkeletonRows,
  StatCard,
} from '../components/ui/Panels'
import {
  deleteTransaction,
  errorMessage,
  getFinanceSummary,
  isServerConnected,
  listCategories,
  listTransactions,
  restoreTransaction,
} from '../lib/financeApi'
import type {
  FinanceCategory,
  FinanceSummary,
  PaginatedResponse,
  Transaction,
  TransactionKind,
} from '../lib/financeTypes'
import {
  dateKeyInTz,
  formatLongDate,
  formatMonthLabel,
  formatTHB,
  formatTime,
  monthBounds,
  monthKeyInTz,
  shiftMonth,
} from '../lib/format'

type MoneyTab = 'ledger' | 'setup' | 'trash' | 'changes'

const TABS: { id: MoneyTab; label: string }[] = [
  { id: 'ledger', label: 'Ledger' },
  { id: 'setup', label: 'Setup' },
  { id: 'trash', label: 'Trash' },
  { id: 'changes', label: 'Change log' },
]

function isNegativeDecimal(val: string | undefined | null): boolean {
  return Boolean(val && val.trim().startsWith('-'))
}

export function MoneyPage() {
  const connected = isServerConnected()

  if (!connected) {
    return (
      <>
        <PageHeader division="Division 11 · Operations" title="Treasury Ledger" />
        <RecordCard>
          <EmptyState
            code="SERVER REQUIRED"
            title="Connect to your LifeOS server to use this"
            body="Money tracking stores your ledger, monthly budgets, recurring rules and audit history on your LifeOS server."
          />
        </RecordCard>
      </>
    )
  }

  return <MoneyConnectedPage />
}

function MoneyConnectedPage() {
  const currentMonth = monthKeyInTz()
  const [tab, setTab] = useState<MoneyTab>('ledger')
  const [month, setMonth] = useState<string>(currentMonth)

  /* ---- Categories (needed for filter dropdown + transaction drawer) ---- */
  const [categories, setCategories] = useState<FinanceCategory[]>([])

  /* ---- Summary state ---- */
  const [summary, setSummary] = useState<FinanceSummary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(true)
  const [summaryError, setSummaryError] = useState<string | null>(null)

  /* ---- Filters + Transactions state ---- */
  const [kindFilter, setKindFilter] = useState<'' | TransactionKind>('')
  const [categoryFilter, setCategoryFilter] = useState<string>('')
  const [tagFilter, setTagFilter] = useState<string>('')
  const [searchInput, setSearchInput] = useState<string>('')
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [page, setPage] = useState<number>(1)

  const [txPage, setTxPage] = useState<PaginatedResponse<Transaction> | null>(null)
  const [txLoading, setTxLoading] = useState(true)
  const [txError, setTxError] = useState<string | null>(null)

  /* ---- Drawer & transient notice ---- */
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingTx, setEditingTx] = useState<Transaction | null>(null)
  const [notice, setNotice] = useState<{ text: string; undoId?: number } | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(noticeTimer.current), [])

  const showNotice = useCallback((text: string, undoId?: number) => {
    setNotice({ text, undoId })
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 5000)
  }, [])

  /* Debounce search input */
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearchQuery(searchInput.trim())
      setPage(1)
    }, 250)
    return () => window.clearTimeout(id)
  }, [searchInput])

  const loadCategories = useCallback(async () => {
    try {
      const cats = await listCategories({ include_archived: true })
      setCategories(cats)
    } catch {
      /* handled by main loaders */
    }
  }, [])

  const loadSummary = useCallback(async () => {
    setSummaryLoading(true)
    setSummaryError(null)
    try {
      const res = await getFinanceSummary(month)
      setSummary(res)
    } catch (err) {
      setSummaryError(errorMessage(err, "Couldn't load monthly summary."))
    } finally {
      setSummaryLoading(false)
    }
  }, [month])

  const loadTransactions = useCallback(async () => {
    setTxLoading(true)
    setTxError(null)
    try {
      const { from, to } = monthBounds(month)
      const res = await listTransactions({
        from,
        to,
        kind: kindFilter || undefined,
        category: categoryFilter ? Number(categoryFilter) : undefined,
        tag: tagFilter.trim().toLowerCase() || undefined,
        q: searchQuery || undefined,
        page,
      })
      setTxPage(res)
    } catch (err) {
      setTxError(errorMessage(err, "Couldn't load entries."))
    } finally {
      setTxLoading(false)
    }
  }, [month, kindFilter, categoryFilter, tagFilter, searchQuery, page])

  const refreshLedger = useCallback(() => {
    void loadSummary()
    void loadTransactions()
  }, [loadSummary, loadTransactions])

  useEffect(() => {
    void loadCategories()
  }, [loadCategories])

  useEffect(() => {
    if (tab === 'ledger') {
      void loadSummary()
    }
  }, [tab, loadSummary])

  useEffect(() => {
    if (tab === 'ledger') {
      void loadTransactions()
    }
  }, [tab, loadTransactions])

  /* Reset category filter if kind filter excludes it */
  const filterCategories = useMemo(
    () => categories.filter((c) => !kindFilter || c.kind === kindFilter),
    [categories, kindFilter],
  )

  const handleKindFilterChange = (next: '' | TransactionKind) => {
    setKindFilter(next)
    setPage(1)
    if (categoryFilter && next) {
      const match = categories.find((c) => String(c.id) === categoryFilter)
      if (match && match.kind !== next) setCategoryFilter('')
    }
  }

  const hasFilters = Boolean(kindFilter || categoryFilter || tagFilter.trim() || searchInput.trim())

  const clearFilters = () => {
    setKindFilter('')
    setCategoryFilter('')
    setTagFilter('')
    setSearchInput('')
    setSearchQuery('')
    setPage(1)
  }

  const changeMonth = (nextMonth: string) => {
    setMonth(nextMonth)
    setPage(1)
  }

  const handleSoftDelete = async (tx: Transaction) => {
    try {
      await deleteTransaction(tx.id)
      showNotice(`Moved "${tx.merchant || tx.category.name}" to trash.`, tx.id)
      refreshLedger()
    } catch (err) {
      showNotice(errorMessage(err, "Couldn't move entry to trash."))
    }
  }

  const handleUndoDelete = async (id: number) => {
    try {
      await restoreTransaction(id)
      setNotice(null)
      refreshLedger()
    } catch (err) {
      showNotice(errorMessage(err, "Couldn't restore entry."))
    }
  }

  /* Group current page's entries by Bangkok calendar date, preserving server order. */
  const dayGroups = useMemo(() => {
    const rows = txPage?.results ?? []
    const groups: { dayKey: string; items: Transaction[] }[] = []
    for (const tx of rows) {
      const key = dateKeyInTz(tx.occurred_at)
      const last = groups[groups.length - 1]
      if (last && last.dayKey === key) {
        last.items.push(tx)
      } else {
        groups.push({ dayKey: key, items: [tx] })
      }
    }
    return groups
  }, [txPage])

  const netTone = isNegativeDecimal(summary?.net) ? 'accent' : 'sage'

  return (
    <>
      <PageHeader
        division="Division 11 · Operations"
        title="Treasury Ledger"
        subtitle={formatMonthLabel(month)}
        aside={
          <Button
            variant="primary"
            icon={<Plus size={16} />}
            onClick={() => {
              setEditingTx(null)
              setDrawerOpen(true)
            }}
          >
            New entry
          </Button>
        }
      />

      <div className="mb-4 lg:mb-5 flex flex-wrap gap-1.5" role="tablist" aria-label="Money views">
        {TABS.map((t) => {
          const active = tab === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`micro px-3 py-1.5 border rounded-xs cursor-pointer transition-colors ${
                active
                  ? 'border-accent-strong bg-accent-wash text-accent-strong'
                  : 'border-rule bg-surface text-ink-muted hover:text-ink hover:border-border-strong'
              }`}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      {notice && (
        <div
          role="status"
          className="mb-4 px-4 py-2.5 bg-surface border border-border-strong rounded-sm text-[13px] text-ink flex flex-wrap items-center justify-between gap-3"
        >
          <span>{notice.text}</span>
          <div className="flex items-center gap-3 shrink-0">
            {notice.undoId !== undefined && (
              <button
                type="button"
                onClick={() => void handleUndoDelete(notice.undoId!)}
                className="text-[12.5px] font-medium text-accent-strong hover:underline cursor-pointer"
              >
                Undo
              </button>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[12px] text-ink-muted hover:text-ink cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="flex flex-col gap-4 lg:gap-5">
          {/* Month switcher */}
          <RecordCard className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={<ChevronLeft size={16} />}
                onClick={() => changeMonth(shiftMonth(month, -1))}
                aria-label="Previous month"
              />
              <span className="font-display text-[17px] font-medium text-ink min-w-[148px] text-center">
                {formatMonthLabel(month)}
              </span>
              <Button
                size="sm"
                variant="secondary"
                icon={<ChevronRight size={16} />}
                onClick={() => changeMonth(shiftMonth(month, 1))}
                aria-label="Next month"
              />
            </div>
            <div className="flex items-center gap-2">
              {month !== currentMonth && (
                <Button size="sm" variant="ghost" onClick={() => changeMonth(currentMonth)}>
                  This month
                </Button>
              )}
              <span className="tabular text-[12px] text-ink-muted">{month}</span>
            </div>
          </RecordCard>

          {/* Summary stat cards */}
          {summaryError ? (
            <RecordCard>
              <ErrorNotice message={summaryError} onRetry={() => void loadSummary()} />
            </RecordCard>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <StatCard
                label="Income"
                value={summaryLoading ? '…' : formatTHB(summary?.income ?? '0.00')}
                tone="sage"
                icon={<ArrowDownLeft size={16} />}
              />
              <StatCard
                label="Expense"
                value={summaryLoading ? '…' : formatTHB(summary?.expense ?? '0.00')}
                tone="accent"
                icon={<ArrowUpRight size={16} />}
              />
              <StatCard
                label="Net"
                value={
                  summaryLoading
                    ? '…'
                    : formatTHB(summary?.net ?? '0.00', { signed: true })
                }
                tone={netTone}
                icon={<Scale size={16} />}
              />
            </div>
          )}

          {/* Budget bars */}
          {!summaryError && (
            <BudgetPanel
              categories={summary?.categories ?? []}
              loading={summaryLoading}
              error={summaryError}
              onRetry={() => void loadSummary()}
              onOpenSetup={() => setTab('setup')}
            />
          )}

          {/* Filters + Entries */}
          <RecordCard>
            <SectionHeader
              index="03"
              title="Entries"
              meta={
                !txLoading && txPage
                  ? `${txPage.count} ${txPage.count === 1 ? 'entry' : 'entries'}`
                  : undefined
              }
              action={
                hasFilters ? (
                  <Button size="sm" variant="ghost" icon={<X size={14} />} onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />

            {/* Filter bar */}
            <div className="px-4 sm:px-5 py-3 border-b border-rule bg-surface-sunken grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="relative">
                <Search
                  size={15}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint"
                />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search merchant or note…"
                  aria-label="Search entries"
                  className="h-9 w-full min-w-0 pl-8 pr-2.5 bg-surface border border-border-strong rounded-xs text-[13.5px] text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                />
              </div>

              <select
                value={kindFilter}
                onChange={(e) => handleKindFilterChange(e.target.value as '' | TransactionKind)}
                aria-label="Filter by kind"
                className="h-9 w-full min-w-0 px-2.5 bg-surface border border-border-strong rounded-xs text-[13.5px] text-ink focus:outline-none focus:border-accent"
              >
                <option value="">All kinds</option>
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value)
                  setPage(1)
                }}
                aria-label="Filter by category"
                className="h-9 w-full min-w-0 px-2.5 bg-surface border border-border-strong rounded-xs text-[13.5px] text-ink focus:outline-none focus:border-accent"
              >
                <option value="">All categories</option>
                {filterCategories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                    {c.archived ? ' (archived)' : ''}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={tagFilter}
                onChange={(e) => {
                  setTagFilter(e.target.value)
                  setPage(1)
                }}
                placeholder="Filter by tag…"
                aria-label="Filter by tag"
                className="h-9 w-full min-w-0 px-2.5 bg-surface border border-border-strong rounded-xs text-[13.5px] text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
            </div>

            {txError ? (
              <ErrorNotice message={txError} onRetry={() => void loadTransactions()} />
            ) : txLoading ? (
              <SkeletonRows rows={5} />
            ) : dayGroups.length === 0 ? (
              <EmptyState
                code={hasFilters ? 'NO MATCHES' : 'LEDGER CLEAR'}
                title={hasFilters ? 'No entries match these filters' : `No entries in ${formatMonthLabel(month)}`}
                body={
                  hasFilters
                    ? 'Try clearing or widening your filters.'
                    : 'Record an expense or income entry to start tracking this month.'
                }
                action={
                  hasFilters ? (
                    <Button size="sm" variant="secondary" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Plus size={14} />}
                      onClick={() => {
                        setEditingTx(null)
                        setDrawerOpen(true)
                      }}
                    >
                      New entry
                    </Button>
                  )
                }
              />
            ) : (
              <div>
                {dayGroups.map((group) => (
                  <div key={group.dayKey} className="border-b border-rule last:border-b-0">
                    <div className="px-4 sm:px-5 py-2 bg-surface-sunken border-b border-rule flex items-center justify-between gap-2">
                      <span className="micro !text-ink">{formatLongDate(group.dayKey)}</span>
                      <span className="tabular text-[11px] text-ink-faint">
                        {group.items.length} {group.items.length === 1 ? 'entry' : 'entries'}
                      </span>
                    </div>

                    <ul className="divide-y divide-rule">
                      {group.items.map((tx) => {
                        const isIncome = tx.kind === 'income'
                        const isRecurring = tx.created_via === 'recurring' || tx.recurring_rule !== null
                        return (
                          <li
                            key={tx.id}
                            className="px-4 sm:px-5 py-3 flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span className="font-medium text-ink break-words">
                                  {tx.merchant || tx.category.name}
                                </span>
                                <CategoryChip name={tx.category.name} color={tx.category.color} />
                                {tx.created_via === 'api_key' && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs border border-border bg-surface-sunken tabular text-[11px] text-ink-muted">
                                    <KeyRound size={11} aria-hidden="true" />
                                    via {tx.api_key_name || 'API key'}
                                  </span>
                                )}
                                {isRecurring && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs border border-border bg-surface-sunken tabular text-[11px] text-ink-muted">
                                    <Repeat size={11} aria-hidden="true" />
                                    recurring
                                  </span>
                                )}
                              </div>

                              {tx.note && (
                                <p className="mt-1 text-[13px] text-ink-muted break-words">{tx.note}</p>
                              )}

                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span className="tabular text-[12px] text-ink-faint">
                                  {formatTime(tx.occurred_at)}
                                </span>
                                {tx.tags.map((tag) => (
                                  <button
                                    key={tag}
                                    type="button"
                                    onClick={() => {
                                      setTagFilter(tag)
                                      setPage(1)
                                    }}
                                    className="px-1.5 py-0.5 rounded-xs bg-surface-2 border border-rule tabular text-[11px] text-ink-muted hover:text-ink hover:border-border-strong cursor-pointer"
                                  >
                                    #{tag}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-1.5 shrink-0">
                              <span
                                className={`tabular text-[15px] font-medium whitespace-nowrap ${
                                  isIncome ? 'text-sage-ink' : 'text-ink'
                                }`}
                              >
                                {isIncome ? '+' : '−'}
                                {formatTHB(tx.amount)}
                              </span>
                              <div className="flex items-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTx(tx)
                                    setDrawerOpen(true)
                                  }}
                                  className="p-1 text-ink-muted hover:text-ink cursor-pointer"
                                  aria-label={`Edit ${tx.merchant || tx.category.name}`}
                                >
                                  <Pencil size={15} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSoftDelete(tx)}
                                  className="p-1 text-ink-muted hover:text-danger cursor-pointer"
                                  aria-label={`Delete ${tx.merchant || tx.category.name}`}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}

                {(txPage?.previous || txPage?.next) && (
                  <div className="px-4 sm:px-5 py-3 border-t border-rule bg-surface-sunken flex items-center justify-between gap-2">
                    <span className="tabular text-[12px] text-ink-muted">
                      Page {page} · {txPage.count} total
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<ChevronLeft size={14} />}
                        disabled={!txPage.previous}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!txPage.next}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Next
                        <ChevronRight size={14} />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </RecordCard>
        </div>
      )}

      {tab === 'setup' && (
        <MoneySetup
          onChanged={() => {
            void loadCategories()
            void loadSummary()
          }}
        />
      )}

      {tab === 'trash' && (
        <MoneyTrash
          onRestored={() => {
            void loadSummary()
            void loadTransactions()
          }}
        />
      )}

      {tab === 'changes' && <MoneyChangeLog />}

      <TransactionDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        transaction={editingTx}
        categories={categories}
        onSaved={(tx, isNew) => {
          const entryMonth = dateKeyInTz(tx.occurred_at).slice(0, 7)
          if (entryMonth !== month) {
            setMonth(entryMonth)
            setPage(1)
          } else {
            refreshLedger()
          }
          showNotice(isNew ? 'Entry added.' : 'Entry updated.')
        }}
        onDeleted={(tx) => {
          showNotice(`Moved "${tx.merchant || tx.category.name}" to trash.`, tx.id)
          refreshLedger()
        }}
      />
    </>
  )
}
