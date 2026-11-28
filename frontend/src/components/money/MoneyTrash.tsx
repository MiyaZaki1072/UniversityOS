import { ChevronLeft, ChevronRight, RotateCcw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import {
  errorMessage,
  listTransactions,
  purgeTransaction,
  restoreTransaction,
} from '../../lib/financeApi'
import type { PaginatedResponse, Transaction } from '../../lib/financeTypes'
import { formatDateTime, formatTHB } from '../../lib/format'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Overlay'
import { EmptyState, ErrorNotice, RecordCard, SectionHeader, SkeletonRows } from '../ui/Panels'
import { CategoryChip } from './CategoryChip'

interface MoneyTrashProps {
  onRestored: () => void
}

export function MoneyTrash({ onRestored }: MoneyTrashProps) {
  const [page, setPage] = useState(1)
  const [data, setData] = useState<PaginatedResponse<Transaction> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<Transaction | null>(null)
  const [purging, setPurging] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await listTransactions({ deleted: true, page })
      setData(res)
    } catch (err) {
      setError(errorMessage(err, "Couldn't load trashed entries."))
    } finally {
      setLoading(false)
    }
  }, [page])

  useEffect(() => {
    void load()
  }, [load])

  const handleRestore = async (tx: Transaction) => {
    setBusyId(tx.id)
    setActionError(null)
    try {
      await restoreTransaction(tx.id)
      onRestored()
      await load()
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't restore entry."))
    } finally {
      setBusyId(null)
    }
  }

  const handlePurge = async () => {
    if (!purgeTarget) return
    setPurging(true)
    setActionError(null)
    try {
      await purgeTransaction(purgeTarget.id)
      setPurgeTarget(null)
      await load()
    } catch (err) {
      setActionError(errorMessage(err, "Couldn't permanently delete entry."))
      setPurgeTarget(null)
    } finally {
      setPurging(false)
    }
  }

  const rows = data?.results ?? []
  const count = data?.count ?? 0

  return (
    <>
      <RecordCard>
        <SectionHeader
          index="01"
          title="Trash"
          meta={!loading ? `${count} ${count === 1 ? 'entry' : 'entries'}` : undefined}
        />

        {actionError && <ErrorNotice message={actionError} />}

        {error ? (
          <ErrorNotice message={error} onRetry={() => void load()} />
        ) : loading ? (
          <SkeletonRows rows={4} />
        ) : rows.length === 0 ? (
          <EmptyState
            code="TRASH CLEAR"
            title="Trash is empty"
            body="Deleted entries wait here until you restore them or delete them forever."
          />
        ) : (
          <>
            <ul className="divide-y divide-rule">
              {rows.map((tx) => {
                const isIncome = tx.kind === 'income'
                return (
                  <li
                    key={tx.id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3 justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CategoryChip name={tx.category.name} color={tx.category.color} />
                        <span className="font-medium text-ink break-words">
                          {tx.merchant || tx.category.name}
                        </span>
                      </div>
                      {tx.note && (
                        <p className="mt-1 text-[13px] text-ink-muted break-words">{tx.note}</p>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 tabular text-[12px] text-ink-muted">
                        <span>Entry: {formatDateTime(tx.occurred_at)}</span>
                        {tx.deleted_at && (
                          <>
                            <span>·</span>
                            <span>Deleted: {formatDateTime(tx.deleted_at)}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span
                        className={`tabular text-[15px] font-medium ${
                          isIncome ? 'text-sage-ink' : 'text-ink-muted'
                        }`}
                      >
                        {isIncome ? '+' : '−'}
                        {formatTHB(tx.amount)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<RotateCcw size={13} />}
                          disabled={busyId === tx.id}
                          onClick={() => void handleRestore(tx)}
                        >
                          Restore
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 size={13} />}
                          disabled={busyId === tx.id}
                          onClick={() => setPurgeTarget(tx)}
                          className="!text-danger hover:!bg-danger-wash"
                        >
                          Delete forever
                        </Button>
                      </div>
                    </div>
                  </li>
                )
              })}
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

      <Modal
        open={purgeTarget !== null}
        onClose={() => !purging && setPurgeTarget(null)}
        label="PERMANENT DELETE"
        title="Delete entry forever"
        footer={
          <>
            <Button variant="ghost" disabled={purging} onClick={() => setPurgeTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              disabled={purging}
              onClick={() => void handlePurge()}
              className="!text-danger !border-danger"
            >
              {purging ? 'Deleting…' : 'Delete forever'}
            </Button>
          </>
        }
      >
        {purgeTarget && (
          <p className="text-sm text-ink-muted leading-relaxed">
            Permanently remove{' '}
            <span className="text-ink font-medium">{purgeTarget.merchant || purgeTarget.category.name}</span> (
            <span className="tabular text-ink">{formatTHB(purgeTarget.amount)}</span>)? This cannot be undone.
          </p>
        )}
      </Modal>
    </>
  )
}
