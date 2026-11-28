import { SlidersHorizontal } from 'lucide-react'
import { getCategoryColor, type SummaryCategory } from '../../lib/financeTypes'
import { formatTHB } from '../../lib/format'
import { Button } from '../ui/Button'
import { EmptyState, ErrorNotice, RecordCard, SectionHeader, SkeletonRows } from '../ui/Panels'
import { StatusStamp } from '../ui/StatusStamp'

interface BudgetPanelProps {
  categories: SummaryCategory[]
  loading: boolean
  error: string | null
  onRetry: () => void
  onOpenSetup: () => void
}

/** Visual bar fill percentage (0..100) only — displayed figures always come verbatim from the API. */
function visualPercent(total: string, budget: string): number {
  const t = Number(total)
  const b = Number(budget)
  if (!Number.isFinite(t) || !Number.isFinite(b) || b <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((t / b) * 100)))
}

function stripLeadingSign(val: string | null): string | null {
  if (val === null) return null
  return val.replace(/^[+-]/, '')
}

function isNonZeroDecimal(val: string): boolean {
  return /[1-9]/.test(val)
}

export function BudgetPanel({ categories, loading, error, onRetry, onOpenSetup }: BudgetPanelProps) {
  const expenseCategories = categories.filter((c) => c.kind === 'expense')
  const budgeted = expenseCategories.filter((c) => c.budget !== null)
  const unbudgetedWithSpend = expenseCategories.filter((c) => c.budget === null && isNonZeroDecimal(c.total))

  return (
    <RecordCard>
      <SectionHeader
        index="02"
        title="Monthly budgets"
        meta={!loading && budgeted.length > 0 ? `${budgeted.length} tracked` : undefined}
        action={
          <Button size="sm" variant="ghost" icon={<SlidersHorizontal size={14} />} onClick={onOpenSetup}>
            Manage
          </Button>
        }
      />

      {error ? (
        <ErrorNotice message={error} onRetry={onRetry} />
      ) : loading ? (
        <SkeletonRows rows={3} />
      ) : budgeted.length === 0 && unbudgetedWithSpend.length === 0 ? (
        <EmptyState
          code="NO BUDGETS SET"
          title="No monthly budgets yet"
          body="Set a monthly limit per expense category in Setup to track how your spending paces through the month."
          action={
            <Button size="sm" variant="secondary" onClick={onOpenSetup}>
              Open setup
            </Button>
          }
        />
      ) : (
        <div className="p-4 sm:p-5 flex flex-col gap-4">
          {budgeted.length > 0 ? (
            <ul className="flex flex-col gap-4">
              {budgeted.map((c) => {
                const palette = getCategoryColor(c.color)
                const pct = c.over_budget ? 100 : visualPercent(c.total, c.budget!)
                return (
                  <li key={c.id} className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-[1px] shrink-0 ${palette.dotClass}`} aria-hidden="true" />
                        <span className="font-medium text-[14px] text-ink truncate">{c.name}</span>
                        {c.over_budget && <StatusStamp status="OVER BUDGET" />}
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-2 tabular text-[13px]">
                        <span className={c.over_budget ? 'text-accent-strong font-medium' : 'text-ink'}>
                          {formatTHB(c.total)}
                        </span>
                        <span className="text-ink-faint">/</span>
                        <span className="text-ink-muted">{formatTHB(c.budget)}</span>
                      </div>
                    </div>

                    <div
                      className="h-2 w-full bg-surface-2 rounded-[1px] overflow-hidden"
                      role="meter"
                      aria-label={`${c.name} budget`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                    >
                      <div
                        className={`h-full transition-[width] duration-[var(--dur-med)] ${
                          c.over_budget ? 'bg-accent' : palette.dotClass
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[12px]">
                      {c.over_budget ? (
                        <span className="tabular text-accent-strong">
                          Over by {formatTHB(stripLeadingSign(c.remaining))}
                        </span>
                      ) : (
                        <span className="tabular text-ink-muted">{formatTHB(c.remaining)} remaining</span>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-[13px] text-ink-muted">
              No monthly limits configured yet. Set limits in{' '}
              <button
                type="button"
                onClick={onOpenSetup}
                className="text-accent-strong hover:underline font-medium cursor-pointer"
              >
                Setup
              </button>{' '}
              to see budget bars here.
            </p>
          )}

          {unbudgetedWithSpend.length > 0 && (
            <div className={budgeted.length > 0 ? 'pt-3 border-t border-rule' : ''}>
              <div className="micro mb-2">Other expense categories</div>
              <div className="flex flex-wrap gap-2">
                {unbudgetedWithSpend.map((c) => {
                  const palette = getCategoryColor(c.color)
                  return (
                    <span
                      key={c.id}
                      className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xs border border-rule bg-surface-sunken text-[12.5px]"
                    >
                      <span className={`w-2 h-2 rounded-[1px] shrink-0 ${palette.dotClass}`} aria-hidden="true" />
                      <span className="text-ink">{c.name}</span>
                      <span className="tabular text-ink-muted">{formatTHB(c.total)}</span>
                    </span>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </RecordCard>
  )
}
