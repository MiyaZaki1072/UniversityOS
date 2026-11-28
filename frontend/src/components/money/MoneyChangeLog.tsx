import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { errorMessage, listFinanceChanges } from '../../lib/financeApi'
import type {
  ChangeLogAction,
  ChangeLogActor,
  ChangeLogEntity,
  ChangeLogEntry,
  PaginatedResponse,
} from '../../lib/financeTypes'
import { formatDateTime, formatTHB } from '../../lib/format'
import { Button } from '../ui/Button'
import { EmptyState, ErrorNotice, RecordCard, SectionHeader, SkeletonRows } from '../ui/Panels'

const ENTITY_OPTIONS: { value: '' | ChangeLogEntity; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'transaction', label: 'Transactions' },
  { value: 'category', label: 'Categories' },
  { value: 'budget', label: 'Budgets' },
  { value: 'recurring_rule', label: 'Recurring' },
]

const ENTITY_LABEL: Record<ChangeLogEntity, string> = {
  transaction: 'Transaction',
  category: 'Category',
  budget: 'Budget',
  recurring_rule: 'Recurring rule',
}

const ACTOR_LABEL: Record<ChangeLogActor, string> = {
  user: 'You',
  api_key: 'API key',
  system: 'System',
}

const ACTION_TONE: Record<ChangeLogAction, string> = {
  create: 'text-sage-ink border-sage',
  generate: 'text-sage-ink border-sage',
  restore: 'text-sage-ink border-sage',
  update: 'text-mustard-ink border-mustard',
  delete: 'text-accent-strong border-accent',
  purge: 'text-danger border-danger',
}

const SKIP_DIFF_KEYS = new Set(['id', 'created_at', 'updated_at', 'deleted_at', 'user'])

function formatVal(key: string, val: unknown): string {
  if (val === null || val === undefined || val === '') return '—'
  if (key === 'amount' && (typeof val === 'string' || typeof val === 'number')) {
    return formatTHB(String(val))
  }
  if (typeof val === 'boolean') return val ? 'yes' : 'no'
  if (Array.isArray(val)) return val.length ? val.join(', ') : '—'
  if (typeof val === 'object') {
    const rec = val as Record<string, unknown>
    if (typeof rec.name === 'string') return rec.name
    return JSON.stringify(val)
  }
  const s = String(val)
  return s.length > 48 ? `${s.slice(0, 45)}…` : s
}

function snapshotSummary(obj: Record<string, unknown> | null): string {
  if (!obj) return ''
  const parts: string[] = []
  const priorityKeys = ['kind', 'amount', 'category', 'name', 'merchant', 'frequency', 'interval', 'color', 'archived', 'active']
  for (const key of priorityKeys) {
    if (key in obj && obj[key] !== null && obj[key] !== '') {
      parts.push(`${key}: ${formatVal(key, obj[key])}`)
    }
  }
  return parts.slice(0, 4).join(' · ')
}

function summarizeChange(entry: ChangeLogEntry): string {
  const { before, after, action } = entry
  if (before && after) {
    const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).filter(
      (k) => !SKIP_DIFF_KEYS.has(k),
    )
    const diffs: string[] = []
    for (const k of keys) {
      const a = formatVal(k, before[k])
      const b = formatVal(k, after[k])
      if (a !== b) diffs.push(`${k}: ${a} → ${b}`)
    }
    if (diffs.length > 0) return diffs.slice(0, 4).join(' · ')
  }
  if (action === 'delete' || action === 'purge') {
    const s = snapshotSummary(before)
    return s ? `${s} → removed` : 'Removed'
  }
  if (after) {
    const s = snapshotSummary(after)
    return s ? `— → ${s}` : 'Created'
  }
  if (before) {
    return snapshotSummary(before)
  }
  return '—'
}

export function MoneyChangeLog() {
  const [entity, setEntity] = useState<'' | ChangeLogEntity>('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<PaginatedResponse<ChangeLogEntry> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await listFinanceChanges({ entity: entity || undefined, page })
      setData(res)
    } catch (err) {
      setError(errorMessage(err, "Couldn't load change log."))
    } finally {
      setLoading(false)
    }
  }, [entity, page])

  useEffect(() => {
    void load()
  }, [load])

  const rows = data?.results ?? []
  const count = data?.count ?? 0

  return (
    <RecordCard>
      <SectionHeader
        index="01"
        title="Change log"
        meta={!loading ? `${count} ${count === 1 ? 'event' : 'events'}` : undefined}
      />

      <div className="px-4 sm:px-5 py-3 border-b border-rule bg-surface-sunken flex flex-wrap gap-1.5">
        {ENTITY_OPTIONS.map((opt) => {
          const active = entity === opt.value
          return (
            <button
              key={opt.value || 'all'}
              type="button"
              onClick={() => {
                setEntity(opt.value)
                setPage(1)
              }}
              className={`micro px-2.5 py-1 border rounded-xs cursor-pointer transition-colors ${
                active
                  ? 'border-accent-strong bg-accent-wash text-accent-strong'
                  : 'border-rule bg-surface text-ink-muted hover:text-ink hover:border-border-strong'
              }`}
            >
              {opt.label}
            </button>
          )
        })}
      </div>

      {error ? (
        <ErrorNotice message={error} onRetry={() => void load()} />
      ) : loading ? (
        <SkeletonRows rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          code="LOG EMPTY"
          title="No changes recorded yet"
          body="Creates, edits, deletes, restores and recurring generations are logged here automatically."
        />
      ) : (
        <>
          <ul className="divide-y divide-rule">
            {rows.map((entry) => (
              <li key={entry.id} className="px-4 sm:px-5 py-3.5 flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center h-[20px] px-1.5 border rounded-xs font-mono text-[10px] font-semibold tracking-[0.1em] uppercase leading-none ${
                        ACTION_TONE[entry.action]
                      }`}
                    >
                      {entry.action}
                    </span>
                    <span className="text-[13.5px] font-medium text-ink">
                      {ENTITY_LABEL[entry.entity]}{' '}
                      <span className="tabular text-ink-muted">#{entry.entity_id}</span>
                    </span>
                    <span className="text-[12px] text-ink-muted">· {ACTOR_LABEL[entry.actor]}</span>
                    {entry.api_key_name && (
                      <span className="px-1.5 py-0.5 rounded-xs border border-border bg-surface-sunken tabular text-[11px] text-ink-muted">
                        via {entry.api_key_name}
                      </span>
                    )}
                  </div>
                  <span className="tabular text-[12px] text-ink-muted">{formatDateTime(entry.at)}</span>
                </div>
                <p className="text-[12.5px] text-ink-muted tabular break-words">{summarizeChange(entry)}</p>
              </li>
            ))}
          </ul>

          {(data?.previous || data?.next) && (
            <div className="px-4 sm:px-5 py-3 border-t border-rule bg-surface-sunken flex items-center justify-between gap-2">
              <span className="tabular text-[12px] text-ink-muted">
                Page {page} · {count} total
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<ChevronLeft size={14} />}
                  disabled={!data?.previous}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!data?.next}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight size={14} />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </RecordCard>
  )
}
