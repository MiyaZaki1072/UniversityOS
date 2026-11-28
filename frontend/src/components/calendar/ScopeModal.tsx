import { useState } from 'react'
import type { OccurrenceScope } from '../../lib/calendarTypes'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Overlay'

interface ScopeModalProps {
  open: boolean
  mode: 'edit' | 'delete'
  eventTitle: string
  /** Disable "This event" when structural series fields (like recurrence) were changed. */
  disableThis?: boolean
  busy?: boolean
  onCancel: () => void
  onConfirm: (scope: OccurrenceScope) => void
}

const OPTIONS: { value: OccurrenceScope; label: string; hint: string }[] = [
  {
    value: 'this',
    label: 'This event',
    hint: 'Only this single occurrence is affected.',
  },
  {
    value: 'following',
    label: 'This and following',
    hint: 'Applies to this occurrence and all future ones in the series.',
  },
  {
    value: 'all',
    label: 'All events',
    hint: 'Applies to every occurrence in the recurring series.',
  },
]

function ScopeModalInner({
  mode,
  eventTitle,
  disableThis = false,
  busy = false,
  onCancel,
  onConfirm,
}: Omit<ScopeModalProps, 'open'>) {
  const [scope, setScope] = useState<OccurrenceScope>(disableThis ? 'following' : 'this')

  return (
    <Modal
      open
      onClose={onCancel}
      label="RECURRENCE"
      title={mode === 'delete' ? 'Delete recurring event' : 'Edit recurring event'}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => onConfirm(scope)}
            disabled={busy}
            className={mode === 'delete' ? '!bg-danger !border-danger !text-bg' : ''}
          >
            {busy ? 'Applying…' : mode === 'delete' ? 'Delete' : 'Apply'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[13.5px] text-ink-muted">
          Choose which occurrences of <span className="text-ink font-medium">&ldquo;{eventTitle}&rdquo;</span> to{' '}
          {mode === 'delete' ? 'delete' : 'update'}:
        </p>

        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Recurrence scope</legend>
          {OPTIONS.map((opt) => {
            const disabled = opt.value === 'this' && disableThis
            const checked = scope === opt.value
            return (
              <label
                key={opt.value}
                className={
                  'flex items-start gap-3 p-3 rounded-xs border transition-colors ' +
                  (disabled
                    ? 'opacity-45 cursor-not-allowed border-rule bg-surface-sunken'
                    : checked
                      ? 'border-accent bg-accent-wash cursor-pointer'
                      : 'border-border bg-surface-sunken hover:border-border-strong cursor-pointer')
                }
              >
                <input
                  type="radio"
                  name="occurrence-scope"
                  value={opt.value}
                  checked={checked}
                  disabled={disabled}
                  onChange={() => setScope(opt.value)}
                  className="mt-1 accent-accent shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-ink">{opt.label}</div>
                  <div className="text-[12.5px] text-ink-muted">
                    {disabled ? 'Recurrence rule changes apply to this and following, or all events.' : opt.hint}
                  </div>
                </div>
              </label>
            )
          })}
        </fieldset>
      </div>
    </Modal>
  )
}

export function ScopeModal({ open, ...rest }: ScopeModalProps) {
  if (!open) return null
  return <ScopeModalInner {...rest} />
}
