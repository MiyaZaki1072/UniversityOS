import { Repeat } from 'lucide-react'
import { calendarTone, type CalendarOccurrence } from '../../lib/calendarTypes'
import {
  allDayCoversDate,
  isWeekendKey,
  timedCoversDate,
  timeHHMM,
  type ReadOnlyCalendarItem,
} from '../../lib/calendarUtils'

interface MonthViewProps {
  days: string[]
  anchorDate: string
  today: string
  personal: CalendarOccurrence[]
  readonlyItems: ReadOnlyCalendarItem[]
  canCreate: boolean
  onSelectDay: (dateKey: string) => void
  onCreateOnDay: (dateKey: string) => void
  onClickPersonal: (occ: CalendarOccurrence) => void
  onClickReadOnly: (item: ReadOnlyCalendarItem) => void
}

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_VISIBLE = 3

type CellEntry =
  | { kind: 'personal'; key: string; sortKey: string; occ: CalendarOccurrence }
  | { kind: 'readonly'; key: string; sortKey: string; item: ReadOnlyCalendarItem }

export function MonthView({
  days,
  anchorDate,
  today,
  personal,
  readonlyItems,
  canCreate,
  onSelectDay,
  onCreateOnDay,
  onClickPersonal,
  onClickReadOnly,
}: MonthViewProps) {
  const monthPrefix = anchorDate.slice(0, 7)

  return (
    <div className="bg-surface border border-border rounded-sm overflow-hidden">
      {/* Weekday header */}
      <div className="grid grid-cols-7 border-b border-border bg-surface-sunken">
        {WEEKDAY_HEADERS.map((wd) => (
          <div key={wd} className="px-1.5 sm:px-2.5 py-2 micro text-center sm:text-left truncate">
            {wd}
          </div>
        ))}
      </div>

      {/* 6-week grid */}
      <div className="grid grid-cols-7 divide-x divide-y divide-rule">
        {days.map((dayKey) => {
          const inMonth = dayKey.slice(0, 7) === monthPrefix
          const isToday = dayKey === today
          const weekend = isWeekendKey(dayKey)

          const entries: CellEntry[] = []

          for (const occ of personal) {
            if (occ.all_day ? allDayCoversDate(occ, dayKey) : timedCoversDate(occ, dayKey)) {
              entries.push({
                kind: 'personal',
                key: `p-${occ.event_id}-${occ.original_start}`,
                sortKey: occ.all_day ? `0-${occ.title}` : `1-${timeHHMM(occ.start)}-${occ.title}`,
                occ,
              })
            }
          }

          for (const item of readonlyItems) {
            if (item.dateKey === dayKey) {
              entries.push({
                kind: 'readonly',
                key: `r-${item.id}`,
                sortKey: item.isDeadline
                  ? `0-${timeHHMM(item.occurrence.start_at)}-${item.occurrence.title}`
                  : `1-${timeHHMM(item.occurrence.start_at)}-${item.occurrence.title}`,
                item,
              })
            }
          }

          entries.sort((a, b) => a.sortKey.localeCompare(b.sortKey))
          const visible = entries.slice(0, MAX_VISIBLE)
          const overflow = entries.length - visible.length

          return (
            <div
              key={dayKey}
              onClick={(e) => {
                if (!canCreate) return
                if ((e.target as HTMLElement).closest('button')) return
                onCreateOnDay(dayKey)
              }}
              className={
                'min-w-0 min-h-[88px] sm:min-h-[112px] p-1 sm:p-1.5 flex flex-col gap-1 ' +
                (weekend ? 'bg-surface-sunken/60 ' : 'bg-surface ') +
                (canCreate ? 'cursor-pointer hover:bg-surface-2/40 ' : '') +
                (!inMonth ? 'opacity-55' : '')
              }
            >
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => onSelectDay(dayKey)}
                  aria-label={`Open day ${dayKey}`}
                  aria-current={isToday ? 'date' : undefined}
                  className={
                    'h-6 min-w-[24px] px-1 rounded-xs tabular text-[11.5px] font-medium grid place-items-center cursor-pointer transition-colors ' +
                    (isToday
                      ? 'bg-accent-fill text-accent-fg font-semibold'
                      : inMonth
                        ? 'text-ink hover:bg-surface-2'
                        : 'text-ink-faint hover:bg-surface-2')
                  }
                >
                  {Number(dayKey.slice(8, 10))}
                </button>
              </div>

              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                {visible.map((entry) => {
                  if (entry.kind === 'personal') {
                    const tone = calendarTone(entry.occ.color)
                    const timeLabel = entry.occ.all_day ? '' : timeHHMM(entry.occ.start)
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => onClickPersonal(entry.occ)}
                        title={`${timeLabel ? `${timeLabel} ` : ''}${entry.occ.title}`}
                        className={`w-full min-w-0 text-left px-1 sm:px-1.5 py-0.5 rounded-[2px] border-l-2 ${tone.block} text-[11px] leading-tight flex items-center gap-1 cursor-pointer hover:brightness-110`}
                      >
                        {timeLabel && (
                          <span className="hidden sm:inline tabular text-[10px] text-ink-muted shrink-0">
                            {timeLabel}
                          </span>
                        )}
                        <span className="truncate font-medium">{entry.occ.title}</span>
                        {entry.occ.recurring && (
                          <Repeat size={10} className="hidden sm:inline shrink-0 text-ink-muted ml-auto" aria-hidden="true" />
                        )}
                      </button>
                    )
                  }

                  const { item } = entry
                  const timeLabel = timeHHMM(item.occurrence.start_at)
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => onClickReadOnly(item)}
                      title={`${timeLabel} ${item.occurrence.title}`}
                      className="w-full min-w-0 text-left px-1 sm:px-1.5 py-0.5 rounded-[2px] border-l-2 border-border-strong bg-surface-2/75 text-ink-muted text-[11px] leading-tight flex items-center gap-1 cursor-pointer hover:bg-surface-2 hover:text-ink"
                      style={item.course?.color ? { borderLeftColor: item.course.color } : undefined}
                    >
                      <span className="hidden sm:inline tabular text-[10px] text-ink-faint shrink-0">
                        {item.isDeadline ? 'DUE' : timeLabel}
                      </span>
                      <span className="truncate">{item.occurrence.title}</span>
                    </button>
                  )
                })}

                {overflow > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectDay(dayKey)}
                    className="w-full text-left px-1 py-0.5 tabular text-[10.5px] font-medium text-accent-strong hover:underline cursor-pointer truncate"
                  >
                    +{overflow} more
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
