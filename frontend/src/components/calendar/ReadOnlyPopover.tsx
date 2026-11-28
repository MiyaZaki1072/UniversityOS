import { ArrowUpRight, CalendarClock, MapPin, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import type { ReadOnlyCalendarItem } from '../../lib/calendarUtils'
import { formatLongDate, formatTime } from '../../lib/format'
import { StatusStamp, type StampStatus } from '../ui/StatusStamp'

interface ReadOnlyPopoverProps {
  item: ReadOnlyCalendarItem | null
  onClose: () => void
}

function kindMeta(item: ReadOnlyCalendarItem): { label: string; stamp?: StampStatus; linkLabel: string; linkTo: string } {
  const occ = item.occurrence
  if (occ.source_type === 'class_meeting') {
    return {
      label: 'Class',
      linkLabel: item.course ? `Open ${item.course.code}` : 'Open courses',
      linkTo: item.course ? `/courses/${item.course.id}` : '/courses',
    }
  }
  if (occ.source_type === 'calendar_event') {
    return {
      label: occ.event_type === 'QUIZ' ? 'Quiz' : 'Exam',
      stamp: occ.event_type === 'QUIZ' ? 'QUIZ' : 'EXAM',
      linkLabel: item.course ? `Open ${item.course.code}` : 'Open courses',
      linkTo: item.course ? `/courses/${item.course.id}` : '/courses',
    }
  }
  if (occ.source_type === 'assessment_deadline') {
    return {
      label: 'Graded item due',
      stamp: 'UNGRADED',
      linkLabel: item.course ? `Open ${item.course.code} gradebook` : 'Open gradebook',
      linkTo: item.course ? `/gradebook/${item.course.id}` : '/gradebook',
    }
  }
  return {
    label: 'Task deadline',
    stamp: occ.status === 'IN_PROGRESS' ? 'IN PROGRESS' : 'PENDING',
    linkLabel: 'Open work queue',
    linkTo: '/tasks',
  }
}

/** Compact read-only details popover for planner layers (Classes, Exams, Deadlines). */
export function ReadOnlyPopover({ item, onClose }: ReadOnlyPopoverProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!item) return
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    ref.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      prev?.focus?.()
    }
  }, [item, onClose])

  if (!item) return null
  const occ = item.occurrence
  const meta = kindMeta(item)

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={occ.title}
        tabIndex={-1}
        className="relative w-full max-w-sm bg-surface border border-border-strong rounded-sm shadow-overlay focus:outline-none overflow-hidden"
      >
        <div className="flex items-center gap-2 px-4 h-11 border-b border-rule bg-surface-sunken">
          <span className="micro">{meta.label}</span>
          {item.course && (
            <span className="inline-flex items-center gap-1.5 tabular text-[11px] text-ink-muted">
              <span
                className="w-2 h-2 rounded-[1px] shrink-0"
                style={{ backgroundColor: item.course.color }}
                aria-hidden="true"
              />
              {item.course.code}
            </span>
          )}
          <span className="ml-auto inline-flex items-center gap-2">
            {meta.stamp && <StatusStamp status={meta.stamp} />}
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-ink-muted hover:text-ink cursor-pointer"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </span>
        </div>

        <div className="p-4 flex flex-col gap-3">
          <div>
            <h3 className="font-display text-[17px] font-medium text-ink leading-snug break-words">{occ.title}</h3>
            {item.course && (
              <p className="text-[12.5px] text-ink-muted mt-0.5">{item.course.name}</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5 text-[13px] text-ink-muted">
            <div className="flex items-center gap-2">
              <CalendarClock size={14} className="shrink-0 text-ink-faint" aria-hidden="true" />
              <span className="tabular text-ink">
                {formatLongDate(item.dateKey)}
                {' · '}
                {item.isDeadline
                  ? `Due ${formatTime(occ.start_at)}`
                  : `${formatTime(occ.start_at)} – ${formatTime(occ.end_at)}`}
              </span>
            </div>
            {occ.location && (
              <div className="flex items-center gap-2">
                <MapPin size={14} className="shrink-0 text-ink-faint" aria-hidden="true" />
                <span className="break-words">{occ.location}</span>
              </div>
            )}
          </div>

          <p className="text-[12px] text-ink-faint">
            Read-only planner layer. Edit this record in its source module.
          </p>
        </div>

        <div className="px-4 py-2.5 border-t border-rule bg-surface-sunken flex items-center justify-between gap-2">
          <Link
            to={meta.linkTo}
            onClick={onClose}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent-strong hover:underline underline-offset-2"
          >
            {meta.linkLabel}
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="text-[12.5px] text-ink-muted hover:text-ink cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
