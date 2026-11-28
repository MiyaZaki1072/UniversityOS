import { Repeat } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { calendarTone, type CalendarOccurrence } from '../../lib/calendarTypes'
import {
  allDayCoversDate,
  clamp,
  dayColumnHeader,
  formatMinuteMark,
  isWeekendKey,
  minutesInTz,
  packTimedBlocksForDay,
  snapMinutes,
  timeHHMM,
  toTzIso,
  type PackedTimedBlock,
  type ReadOnlyCalendarItem,
} from '../../lib/calendarUtils'
import { addDays } from '../../lib/localDb'

const HOUR_HEIGHT = 56
const TOTAL_HEIGHT = HOUR_HEIGHT * 24
const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MIN_DURATION = 15
const DRAG_THRESHOLD_PX = 5
const TOUCH_HOLD_MS = 220

export interface TimeSlotSelection {
  dateKey: string
  startMin: number
  endMin: number
}

export interface EventTimeUpdate {
  occurrence: CalendarOccurrence
  newStartIso: string
  newEndIso: string
}

interface TimeGridViewProps {
  days: string[]
  today: string
  now: Date
  personal: CalendarOccurrence[]
  readonlyItems: ReadOnlyCalendarItem[]
  canEdit: boolean
  onCreateSlot: (slot: TimeSlotSelection) => void
  onCreateAllDay: (dateKey: string) => void
  onClickPersonal: (occ: CalendarOccurrence) => void
  onClickReadOnly: (item: ReadOnlyCalendarItem) => void
  onMoveOrResize: (update: EventTimeUpdate) => void
}

type DragState =
  | {
      kind: 'create'
      dayIndex: number
      anchorMin: number
      currentMin: number
    }
  | {
      kind: 'move'
      occurrence: CalendarOccurrence
      origDayIndex: number
      origStartMin: number
      durationMin: number
      pointerOffsetMin: number
      targetDayIndex: number
      targetStartMin: number
    }
  | {
      kind: 'resize'
      occurrence: CalendarOccurrence
      dayIndex: number
      startMin: number
      endMin: number
    }

interface PendingDrag {
  pointerId: number
  pointerType: string
  startX: number
  startY: number
  activated: boolean
  holdTimer: number | null
  kind: 'create' | 'move' | 'resize'
  dayIndex: number
  occurrence?: CalendarOccurrence
  origStartMin?: number
  durationMin?: number
  pointerOffsetMin?: number
  anchorMin?: number
}

export function TimeGridView({
  days,
  today,
  now,
  personal,
  readonlyItems,
  canEdit,
  onCreateSlot,
  onCreateAllDay,
  onClickPersonal,
  onClickReadOnly,
  onMoveOrResize,
}: TimeGridViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const columnsRef = useRef<HTMLDivElement>(null)
  const hasScrolledRef = useRef(false)
  const pendingRef = useRef<PendingDrag | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickRef = useRef(false)
  const [drag, setDragState] = useState<DragState | null>(null)

  const setDrag = useCallback((next: DragState | null) => {
    dragRef.current = next
    setDragState(next)
  }, [])

  // Scroll to ~07:00 on initial mount.
  useEffect(() => {
    if (hasScrolledRef.current) return
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = Math.max(0, 7 * HOUR_HEIGHT - 20)
    hasScrolledRef.current = true
  }, [])

  // Precompute all-day strip items and packed timed blocks per visible day.
  const allDayByDay = useMemo(() => {
    return days.map((dayKey) => {
      const personalAllDay = personal.filter((occ) => allDayCoversDate(occ, dayKey))
      const deadlines = readonlyItems.filter((item) => item.isDeadline && item.dateKey === dayKey)
      return { dayKey, personalAllDay, deadlines }
    })
  }, [days, personal, readonlyItems])

  const hasAllDayContent = allDayByDay.some((d) => d.personalAllDay.length > 0 || d.deadlines.length > 0)

  const packedByDay = useMemo(() => {
    return days.map((dayKey) => packTimedBlocksForDay(dayKey, personal, readonlyItems))
  }, [days, personal, readonlyItems])

  const nowMinutes = minutesInTz(now.toISOString())

  // Compute grid coordinates (dayIndex, minute) from client pointer coordinates.
  const pointerToGrid = useCallback(
    (clientX: number, clientY: number): { dayIndex: number; minute: number } | null => {
      const el = columnsRef.current
      if (!el) return null
      const rect = el.getBoundingClientRect()
      const relX = clamp(clientX - rect.left, 0, Math.max(1, rect.width - 1))
      const relY = clamp(clientY - rect.top, 0, TOTAL_HEIGHT)
      const dayIndex = clamp(Math.floor((relX / rect.width) * days.length), 0, days.length - 1)
      const minute = clamp((relY / TOTAL_HEIGHT) * 1440, 0, 1440)
      return { dayIndex, minute }
    },
    [days.length],
  )

  const clearPendingTimer = () => {
    if (pendingRef.current?.holdTimer !== null && pendingRef.current?.holdTimer !== undefined) {
      window.clearTimeout(pendingRef.current.holdTimer)
      pendingRef.current.holdTimer = null
    }
  }

  // Global pointer listeners while a drag or pending drag is active.
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const p = pendingRef.current
      if (!p || e.pointerId !== p.pointerId) return
      const dx = e.clientX - p.startX
      const dy = e.clientY - p.startY
      const dist = Math.hypot(dx, dy)

      if (!p.activated) {
        if (p.pointerType !== 'mouse' && p.kind !== 'resize') {
          // For touch move/create before hold fires: if finger moved, let native scroll happen.
          if (dist > 8) {
            clearPendingTimer()
            pendingRef.current = null
          }
          return
        }
        if (dist < DRAG_THRESHOLD_PX) return
        p.activated = true
        suppressClickRef.current = true
      }

      const pos = pointerToGrid(e.clientX, e.clientY)
      if (!pos) return

      if (p.kind === 'create') {
        const snapped = clamp(snapMinutes(pos.minute, 15), 0, 1440)
        setDrag({
          kind: 'create',
          dayIndex: p.dayIndex,
          anchorMin: p.anchorMin ?? snapped,
          currentMin: snapped,
        })
      } else if (p.kind === 'move' && p.occurrence) {
        const dur = p.durationMin ?? 60
        const rawStart = pos.minute - (p.pointerOffsetMin ?? 0)
        const snappedStart = clamp(snapMinutes(rawStart, 15), 0, Math.max(0, 1440 - dur))
        setDrag({
          kind: 'move',
          occurrence: p.occurrence,
          origDayIndex: p.dayIndex,
          origStartMin: p.origStartMin ?? snappedStart,
          durationMin: dur,
          pointerOffsetMin: p.pointerOffsetMin ?? 0,
          targetDayIndex: pos.dayIndex,
          targetStartMin: snappedStart,
        })
      } else if (p.kind === 'resize' && p.occurrence) {
        const startMin = p.origStartMin ?? 0
        const snappedEnd = clamp(snapMinutes(pos.minute, 15), startMin + MIN_DURATION, 1440)
        setDrag({
          kind: 'resize',
          occurrence: p.occurrence,
          dayIndex: p.dayIndex,
          startMin,
          endMin: snappedEnd,
        })
      }
    }

    const finishDrag = (e: PointerEvent) => {
      const p = pendingRef.current
      if (!p || e.pointerId !== p.pointerId) return
      clearPendingTimer()
      const wasActivated = p.activated
      pendingRef.current = null

      if (!wasActivated) {
        setDrag(null)
        // Click without drag on empty slot -> open create drawer with 1-hour slot.
        if (p.kind === 'create') {
          const startMin = clamp(snapMinutes(p.anchorMin ?? 540, 15), 0, 1440 - 60)
          onCreateSlot({ dateKey: days[p.dayIndex], startMin, endMin: startMin + 60 })
        }
        return
      }

      const current = dragRef.current
      setDrag(null)

      if (current) {
        if (current.kind === 'create') {
          const low = Math.min(current.anchorMin, current.currentMin)
          const high = Math.max(current.anchorMin, current.currentMin)
          const endMin = Math.min(1440, Math.max(low + MIN_DURATION, high))
          const startMin = Math.min(low, endMin - MIN_DURATION)
          onCreateSlot({ dateKey: days[current.dayIndex], startMin, endMin })
        } else if (current.kind === 'move') {
          const changed =
            current.targetDayIndex !== current.origDayIndex || current.targetStartMin !== current.origStartMin
          if (changed) {
            const targetDate = days[current.targetDayIndex]
            const newStartIso = toTzIso(targetDate, current.targetStartMin)
            const newEndIso = toTzIso(targetDate, current.targetStartMin + current.durationMin)
            onMoveOrResize({ occurrence: current.occurrence, newStartIso, newEndIso })
          }
        } else if (current.kind === 'resize') {
          const targetDate = days[current.dayIndex]
          const newStartIso = current.occurrence.start
          const newEndIso = toTzIso(targetDate, current.endMin)
          if (Date.parse(newEndIso) > Date.parse(newStartIso) && Date.parse(newEndIso) !== Date.parse(current.occurrence.end)) {
            onMoveOrResize({ occurrence: current.occurrence, newStartIso, newEndIso })
          }
        }
      }

      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }

    const cancelDrag = () => {
      clearPendingTimer()
      pendingRef.current = null
      setDrag(null)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finishDrag)
    window.addEventListener('pointercancel', cancelDrag)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finishDrag)
      window.removeEventListener('pointercancel', cancelDrag)
    }
  }, [days, onCreateSlot, onMoveOrResize, pointerToGrid, setDrag])

  const startSlotCreate = (dayIndex: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if ((e.target as HTMLElement).closest('button')) return
    const pos = pointerToGrid(e.clientX, e.clientY)
    if (!pos) return
    const anchorMin = clamp(Math.floor(pos.minute / 15) * 15, 0, 1440 - MIN_DURATION)

    const pending: PendingDrag = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      activated: false,
      holdTimer: null,
      kind: 'create',
      dayIndex,
      anchorMin,
    }

    if (e.pointerType !== 'mouse') {
      pending.holdTimer = window.setTimeout(() => {
        if (pendingRef.current === pending) {
          pending.activated = true
          suppressClickRef.current = true
          setDrag({ kind: 'create', dayIndex, anchorMin, currentMin: Math.min(1440, anchorMin + 60) })
        }
      }, TOUCH_HOLD_MS)
    }
    pendingRef.current = pending
  }

  const startEventMove = (block: PackedTimedBlock, dayIndex: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (!canEdit || block.entry.kind !== 'personal') return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    // Only allow drag-move on single-day events (or starting slice).
    const occ = block.entry.occurrence
    const totalDur = Math.max(MIN_DURATION, Math.round((Date.parse(occ.end) - Date.parse(occ.start)) / 60_000))
    if (totalDur >= 1440) return

    const pos = pointerToGrid(e.clientX, e.clientY)
    if (!pos) return
    const pointerOffsetMin = clamp(pos.minute - block.startMin, 0, totalDur)

    const pending: PendingDrag = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      activated: false,
      holdTimer: null,
      kind: 'move',
      dayIndex,
      occurrence: occ,
      origStartMin: block.startMin,
      durationMin: totalDur,
      pointerOffsetMin,
    }

    if (e.pointerType !== 'mouse') {
      pending.holdTimer = window.setTimeout(() => {
        if (pendingRef.current === pending) {
          pending.activated = true
          suppressClickRef.current = true
          setDrag({
            kind: 'move',
            occurrence: occ,
            origDayIndex: dayIndex,
            origStartMin: block.startMin,
            durationMin: totalDur,
            pointerOffsetMin,
            targetDayIndex: dayIndex,
            targetStartMin: block.startMin,
          })
        }
      }, TOUCH_HOLD_MS)
    }
    pendingRef.current = pending
  }

  const startEventResize = (block: PackedTimedBlock, dayIndex: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || block.entry.kind !== 'personal' || !block.isEnd) return
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.stopPropagation()
    e.preventDefault()

    const occ = block.entry.occurrence
    const pending: PendingDrag = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      activated: true,
      holdTimer: null,
      kind: 'resize',
      dayIndex,
      occurrence: occ,
      origStartMin: block.startMin,
    }
    suppressClickRef.current = true
    pendingRef.current = pending
    setDrag({
      kind: 'resize',
      occurrence: occ,
      dayIndex,
      startMin: block.startMin,
      endMin: Math.max(block.startMin + MIN_DURATION, block.endMin),
    })
  }

  const colTemplate = `repeat(${days.length}, minmax(0, 1fr))`

  return (
    <div className="bg-surface border border-border rounded-sm overflow-hidden flex flex-col">
      {/* Sticky day headers */}
      <div className="flex border-b border-border bg-surface-sunken">
        <div className="w-11 sm:w-14 shrink-0 border-r border-rule flex items-end justify-center pb-1.5">
          <span className="tabular text-[9.5px] text-ink-faint">ICT</span>
        </div>
        <div className="flex-1 min-w-0 grid divide-x divide-rule" style={{ gridTemplateColumns: colTemplate }}>
          {days.map((dayKey) => {
            const { weekday, dayNum } = dayColumnHeader(dayKey)
            const isToday = dayKey === today
            return (
              <div
                key={dayKey}
                className={`px-1 sm:px-2 py-2 flex flex-col items-center justify-center gap-0.5 min-w-0 ${
                  isToday ? 'bg-accent-wash/60' : ''
                }`}
              >
                <span className={`micro !text-[10px] ${isToday ? '!text-accent-strong' : ''}`}>{weekday}</span>
                <span
                  aria-current={isToday ? 'date' : undefined}
                  className={
                    'h-7 min-w-[28px] px-1.5 rounded-xs tabular text-[14px] font-semibold grid place-items-center ' +
                    (isToday ? 'bg-accent-fill text-accent-fg' : 'text-ink')
                  }
                >
                  {dayNum}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* All-day & Deadlines strip */}
      <div className="flex border-b border-border bg-surface-sunken/70">
        <div className="w-11 sm:w-14 shrink-0 border-r border-rule px-1 py-1.5 flex items-center justify-center">
          <span className="micro !text-[9px] text-center leading-tight">All day</span>
        </div>
        <div className="flex-1 min-w-0 grid divide-x divide-rule" style={{ gridTemplateColumns: colTemplate }}>
          {allDayByDay.map(({ dayKey, personalAllDay, deadlines }) => (
            <div
              key={dayKey}
              onClick={(e) => {
                if (!canEdit) return
                if ((e.target as HTMLElement).closest('button')) return
                onCreateAllDay(dayKey)
              }}
              className={
                `min-w-0 p-1 flex flex-col gap-1 ${hasAllDayContent ? 'min-h-[34px]' : 'min-h-[28px]'} ` +
                (canEdit ? 'cursor-pointer hover:bg-surface-2/40' : '')
              }
            >
              {personalAllDay.map((occ) => {
                const tone = calendarTone(occ.color)
                return (
                  <button
                    key={`ad-${occ.event_id}-${occ.original_start}`}
                    type="button"
                    onClick={() => onClickPersonal(occ)}
                    title={occ.title}
                    className={`w-full min-w-0 text-left px-1.5 py-0.5 rounded-[2px] border-l-2 ${tone.block} text-[11px] font-medium leading-tight flex items-center gap-1 cursor-pointer hover:brightness-110`}
                  >
                    <span className="truncate">{occ.title}</span>
                    {occ.recurring && <Repeat size={10} className="shrink-0 text-ink-muted ml-auto" aria-hidden="true" />}
                  </button>
                )
              })}
              {deadlines.map((item) => (
                <button
                  key={`dl-${item.id}`}
                  type="button"
                  onClick={() => onClickReadOnly(item)}
                  title={`Due ${timeHHMM(item.occurrence.start_at)} · ${item.occurrence.title}`}
                  className="w-full min-w-0 text-left px-1.5 py-0.5 rounded-[2px] border-l-2 border-border-strong bg-surface-2/75 text-ink-muted text-[11px] leading-tight flex items-center gap-1 cursor-pointer hover:bg-surface-2 hover:text-ink"
                  style={item.course?.color ? { borderLeftColor: item.course.color } : undefined}
                >
                  <span className="tabular text-[10px] text-ink-faint shrink-0">
                    {timeHHMM(item.occurrence.start_at)}
                  </span>
                  <span className="truncate">{item.occurrence.title}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Scrollable 24-hour time grid */}
      <div
        ref={scrollRef}
        className={`overflow-y-auto max-h-[68vh] min-h-[420px] select-none ${drag ? 'touch-none' : ''}`}
      >
        <div className="flex relative" style={{ height: `${TOTAL_HEIGHT}px` }}>
          {/* Left hour gutter */}
          <div className="w-11 sm:w-14 shrink-0 border-r border-rule relative bg-surface-sunken/40" aria-hidden="true">
            {HOURS.map((h) => (
              <div
                key={h}
                className="absolute inset-x-0 pr-1.5 text-right tabular text-[10.5px] text-ink-faint leading-none"
                style={{ top: `${h * HOUR_HEIGHT - 5}px` }}
              >
                {h > 0 ? `${String(h).padStart(2, '0')}:00` : ''}
              </div>
            ))}
          </div>

          {/* Day columns */}
          <div
            ref={columnsRef}
            className="flex-1 min-w-0 grid divide-x divide-rule relative"
            style={{ gridTemplateColumns: colTemplate }}
          >
            {days.map((dayKey, dayIndex) => {
              const blocks = packedByDay[dayIndex]
              const isToday = dayKey === today
              const weekend = isWeekendKey(dayKey)

              return (
                <div
                  key={dayKey}
                  onPointerDown={(e) => startSlotCreate(dayIndex, e)}
                  className={`relative min-w-0 h-full ${weekend ? 'bg-surface-sunken/40' : ''} ${
                    canEdit ? 'cursor-crosshair' : ''
                  }`}
                >
                  {/* Hour & half-hour grid lines */}
                  {HOURS.map((h) => (
                    <div
                      key={h}
                      className="absolute inset-x-0 border-t border-rule pointer-events-none"
                      style={{ top: `${h * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}
                    >
                      <div
                        className="absolute inset-x-0 border-t border-rule/40 border-dashed"
                        style={{ top: `${HOUR_HEIGHT / 2}px` }}
                      />
                    </div>
                  ))}

                  {/* Current time "now" line */}
                  {isToday && (
                    <div
                      aria-label={`Current time ${formatMinuteMark(nowMinutes)}`}
                      className="absolute inset-x-0 z-20 pointer-events-none flex items-center"
                      style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT}px` }}
                    >
                      <span className="w-2 h-2 -ml-1 rounded-full bg-accent shrink-0" />
                      <span className="h-[1.5px] flex-1 bg-accent" />
                    </div>
                  )}

                  {/* Timed event blocks */}
                  {blocks.map((block) => {
                    const isBeingMoved =
                      drag?.kind === 'move' &&
                      block.entry.kind === 'personal' &&
                      drag.occurrence.event_id === block.entry.occurrence.event_id &&
                      drag.occurrence.original_start === block.entry.occurrence.original_start

                    const isBeingResized =
                      drag?.kind === 'resize' &&
                      block.entry.kind === 'personal' &&
                      drag.occurrence.event_id === block.entry.occurrence.event_id &&
                      drag.occurrence.original_start === block.entry.occurrence.original_start &&
                      drag.dayIndex === dayIndex

                    const displayStart = isBeingResized ? drag.startMin : block.startMin
                    const displayEnd = isBeingResized ? drag.endMin : block.endMin
                    const topPx = (displayStart / 60) * HOUR_HEIGHT
                    const heightPx = Math.max(20, ((displayEnd - displayStart) / 60) * HOUR_HEIGHT - 2)
                    const leftPct = (block.col / block.colCount) * 100
                    const widthPct = (block.colSpan / block.colCount) * 100
                    const compact = heightPx < 34

                    if (block.entry.kind === 'personal') {
                      const occ = block.entry.occurrence
                      const tone = calendarTone(occ.color)
                      const timeStr = isBeingResized
                        ? `${formatMinuteMark(displayStart)}–${formatMinuteMark(displayEnd)}`
                        : `${timeHHMM(occ.start)}–${timeHHMM(occ.end)}`

                      return (
                        <div
                          key={block.entry.key}
                          className={`absolute z-10 px-[2px] ${isBeingMoved ? 'opacity-35' : ''}`}
                          style={{
                            top: `${topPx}px`,
                            height: `${heightPx}px`,
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                          }}
                        >
                          <button
                            type="button"
                            onPointerDown={(e) => startEventMove(block, dayIndex, e)}
                            onClick={() => {
                              if (suppressClickRef.current) return
                              onClickPersonal(occ)
                            }}
                            aria-label={`${occ.title}, ${timeStr}`}
                            className={
                              `w-full h-full text-left rounded-[2px] border border-l-[3px] ${tone.block} ` +
                              'px-1.5 py-0.5 overflow-hidden flex flex-col justify-start cursor-pointer hover:brightness-110'
                            }
                          >
                            <div className="flex items-center gap-1 min-w-0 w-full">
                              <span className="text-[11.5px] font-medium leading-tight truncate">{occ.title}</span>
                              {occ.recurring && (
                                <Repeat size={10} className="shrink-0 text-ink-muted ml-auto" aria-hidden="true" />
                              )}
                            </div>
                            {!compact && (
                              <div className="tabular text-[10px] text-ink-muted leading-tight truncate">
                                {timeStr}
                              </div>
                            )}
                            {heightPx >= 52 && occ.location && (
                              <div className="text-[10.5px] text-ink-muted leading-tight truncate mt-0.5">
                                {occ.location}
                              </div>
                            )}
                          </button>

                          {canEdit && block.isEnd && (
                            <div
                              onPointerDown={(e) => startEventResize(block, dayIndex, e)}
                              aria-hidden="true"
                              className="absolute inset-x-1 bottom-0 h-2.5 cursor-ns-resize touch-none flex items-end justify-center pb-0.5"
                            >
                              <span className="w-6 h-[2px] rounded-full bg-border-strong/80" />
                            </div>
                          )}
                        </div>
                      )
                    }

                    // Read-only timed item (Class or Exam)
                    const item = block.entry.item
                    const occ = item.occurrence
                    const timeStr = `${timeHHMM(occ.start_at)}–${timeHHMM(occ.end_at)}`
                    const isExam = item.layer === 'exams'

                    return (
                      <div
                        key={block.entry.key}
                        className="absolute z-10 px-[2px]"
                        style={{
                          top: `${topPx}px`,
                          height: `${heightPx}px`,
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => onClickReadOnly(item)}
                          aria-label={`${occ.title}, ${timeStr}, read-only`}
                          className={
                            'w-full h-full text-left rounded-[2px] border border-l-[3px] px-1.5 py-0.5 overflow-hidden flex flex-col justify-start cursor-pointer ' +
                            (isExam
                              ? 'bg-mustard-wash/55 border-mustard/70 text-ink hover:bg-mustard-wash/80'
                              : 'bg-surface-2/70 border-border text-ink-muted hover:bg-surface-2 hover:text-ink')
                          }
                          style={item.course?.color ? { borderLeftColor: item.course.color } : undefined}
                        >
                          <div className="flex items-center gap-1 min-w-0 w-full">
                            <span className="text-[11.5px] font-medium leading-tight truncate">
                              {item.course ? `${item.course.code} · ` : ''}
                              {occ.title}
                            </span>
                          </div>
                          {!compact && (
                            <div className="tabular text-[10px] text-ink-faint leading-tight truncate">{timeStr}</div>
                          )}
                          {heightPx >= 52 && occ.location && (
                            <div className="text-[10.5px] text-ink-faint leading-tight truncate mt-0.5">
                              {occ.location}
                            </div>
                          )}
                        </button>
                      </div>
                    )
                  })}

                  {/* Drag-to-create ghost */}
                  {drag?.kind === 'create' && drag.dayIndex === dayIndex && (
                    (() => {
                      const low = Math.min(drag.anchorMin, drag.currentMin)
                      const high = Math.max(low + MIN_DURATION, Math.max(drag.anchorMin, drag.currentMin))
                      const topPx = (low / 60) * HOUR_HEIGHT
                      const heightPx = Math.max(18, ((high - low) / 60) * HOUR_HEIGHT)
                      return (
                        <div
                          className="absolute inset-x-1 z-30 pointer-events-none rounded-[2px] border-[1.5px] border-dashed border-accent bg-accent-wash/80 px-1.5 py-0.5 overflow-hidden"
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                        >
                          <div className="tabular text-[10.5px] font-medium text-accent-strong">
                            {formatMinuteMark(low)} – {formatMinuteMark(high)}
                          </div>
                        </div>
                      )
                    })()
                  )}

                  {/* Drag-to-move ghost */}
                  {drag?.kind === 'move' && drag.targetDayIndex === dayIndex && (
                    (() => {
                      const topPx = (drag.targetStartMin / 60) * HOUR_HEIGHT
                      const endMin = drag.targetStartMin + drag.durationMin
                      const heightPx = Math.max(20, (drag.durationMin / 60) * HOUR_HEIGHT - 2)
                      const tone = calendarTone(drag.occurrence.color)
                      return (
                        <div
                          className={`absolute inset-x-1 z-30 pointer-events-none rounded-[2px] border-[1.5px] border-l-[3px] ${tone.block} shadow-overlay px-1.5 py-0.5 overflow-hidden`}
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                        >
                          <div className="text-[11.5px] font-medium leading-tight truncate">
                            {drag.occurrence.title}
                          </div>
                          <div className="tabular text-[10px] text-ink-muted leading-tight">
                            {formatMinuteMark(drag.targetStartMin)}–{formatMinuteMark(endMin)}
                          </div>
                        </div>
                      )
                    })()
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Subtle hint footer */}
      <div className="px-3 py-1.5 border-t border-rule bg-surface-sunken flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-faint">
        <span>
          {canEdit
            ? 'Click or drag any slot to add an event · drag events to move or resize'
            : 'Showing academic layers from your planner'}
        </span>
        {days.length === 1 && (
          <span className="tabular">
            {days[0]} → {addDays(days[0], 1)}
          </span>
        )}
      </div>
    </div>
  )
}
