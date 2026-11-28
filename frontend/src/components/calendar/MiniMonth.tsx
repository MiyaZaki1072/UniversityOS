import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { addMonths, firstOfMonth, monthGridDays, monthLabel } from '../../lib/calendarUtils'

interface MiniMonthProps {
  selectedDate: string
  today: string
  onSelectDate: (dateKey: string) => void
}

const WEEKDAY_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

/** Compact interactive month navigator for the calendar sidebar. */
export function MiniMonth({ selectedDate, today, onSelectDate }: MiniMonthProps) {
  const selectedMonth = firstOfMonth(selectedDate)
  const [trackedMonth, setTrackedMonth] = useState(selectedMonth)
  const [viewMonth, setViewMonth] = useState(selectedMonth)

  if (selectedMonth !== trackedMonth) {
    setTrackedMonth(selectedMonth)
    setViewMonth(selectedMonth)
  }

  const days = monthGridDays(viewMonth)
  const monthPrefix = viewMonth.slice(0, 7)

  return (
    <div className="select-none">
      <div className="flex items-center justify-between gap-1 mb-2">
        <span className="font-display text-[13.5px] font-semibold text-ink tracking-wide">
          {monthLabel(viewMonth)}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setViewMonth((m) => addMonths(m, -1))}
            className="h-7 w-7 grid place-items-center rounded-xs text-ink-muted hover:text-ink hover:bg-surface-2 cursor-pointer"
            aria-label="Previous month"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => setViewMonth((m) => addMonths(m, 1))}
            className="h-7 w-7 grid place-items-center rounded-xs text-ink-muted hover:text-ink hover:bg-surface-2 cursor-pointer"
            aria-label="Next month"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-y-0.5 text-center">
        {WEEKDAY_INITIALS.map((lbl, idx) => (
          <div key={idx} className="micro !text-[10px] py-1 text-ink-faint">
            {lbl}
          </div>
        ))}
        {days.map((d) => {
          const inMonth = d.slice(0, 7) === monthPrefix
          const isToday = d === today
          const isSelected = d === selectedDate
          return (
            <button
              key={d}
              type="button"
              onClick={() => onSelectDate(d)}
              aria-label={d}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={isSelected}
              className={
                'h-7 w-full rounded-xs tabular text-[11.5px] grid place-items-center cursor-pointer transition-colors ' +
                (isToday
                  ? 'bg-accent-fill text-accent-fg font-semibold'
                  : isSelected
                    ? 'bg-accent-wash border border-accent text-accent-strong font-medium'
                    : inMonth
                      ? 'text-ink hover:bg-surface-2'
                      : 'text-ink-faint hover:bg-surface-2')
              }
            >
              {Number(d.slice(8, 10))}
            </button>
          )
        })}
      </div>
    </div>
  )
}
