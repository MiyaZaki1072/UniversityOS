/** Date, timezone, range, layout, and read-only layer helpers for the Calendar page. */
import { DATA_MODE } from './api'
import type {
  CalendarLayerVisibility,
  CalendarOccurrence,
  CalendarViewMode,
  ReadOnlyLayerKey,
} from './calendarTypes'
import { USER_TZ } from './format'
import { addDays, occurrencesBetween, todayKey, weekdayOf, weekStart, type LocalDB } from './localDb'
import type { CourseRef, DashboardSummary, Occurrence } from './types'

/* ------------------------------------------------------------------ */
/* Timezone & date math                                                */
/* ------------------------------------------------------------------ */

const hhmmFmt = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: USER_TZ,
})

export function tzOffsetForDate(dateKey: string): string {
  try {
    const probe = new Date(`${dateKey}T12:00:00Z`)
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: USER_TZ,
      timeZoneName: 'longOffset',
    }).formatToParts(probe)
    const tzName = parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
    const m = /^GMT([+-]\d{2}:\d{2})$/.exec(tzName)
    if (m) return m[1]
    if (tzName === 'GMT' || tzName === 'UTC') return '+00:00'
  } catch {
    /* fallback */
  }
  return '+07:00'
}

/** "HH:MM" in USER_TZ (00:00..23:59). */
export function timeHHMM(iso: string): string {
  return hhmmFmt.format(new Date(iso))
}

/** Minutes since midnight in USER_TZ (0..1439). */
export function minutesInTz(iso: string): number {
  const s = timeHHMM(iso)
  const h = Number(s.slice(0, 2))
  const m = Number(s.slice(3, 5))
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

/** Format minutes (0..1440) as "HH:MM". */
export function formatMinuteMark(mins: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(mins)))
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** Convert (YYYY-MM-DD, minutesFromMidnight 0..1440) in USER_TZ to an aware ISO string. */
export function toTzIso(dateKey: string, minutesFromMidnight: number): string {
  const dayOffset = Math.floor(minutesFromMidnight / 1440)
  const rem = ((minutesFromMidnight % 1440) + 1440) % 1440
  const targetDate = dayOffset === 0 ? dateKey : addDays(dateKey, dayOffset)
  const hh = String(Math.floor(rem / 60)).padStart(2, '0')
  const mm = String(rem % 60).padStart(2, '0')
  return `${targetDate}T${hh}:${mm}:00${tzOffsetForDate(targetDate)}`
}

/** Combine a YYYY-MM-DD date and HH:MM time in USER_TZ to an aware ISO string. */
export function dateTimeToTzIso(dateKey: string, timeStr: string): string {
  const hhmm = /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : '09:00'
  return `${dateKey}T${hhmm}:00${tzOffsetForDate(dateKey)}`
}

/** Whole calendar days from a to b (YYYY-MM-DD). */
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)
}

export function snapMinutes(mins: number, step = 15): number {
  return Math.round(mins / step) * step
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

export function firstOfMonth(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`
}

export function addMonths(dateKey: string, delta: number): string {
  const y = Number(dateKey.slice(0, 4))
  const m = Number(dateKey.slice(5, 7)) - 1
  const d = Number(dateKey.slice(8, 10))
  const targetFirst = new Date(Date.UTC(y, m + delta, 1, 12))
  const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0, 12)).getUTCDate()
  const clampedDay = Math.min(d, lastDay)
  return new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth(), clampedDay, 12))
    .toISOString()
    .slice(0, 10)
}

/** 42 dates (6 Monday-first weeks) covering the month of `dateKey`. */
export function monthGridDays(dateKey: string): string[] {
  const start = weekStart(firstOfMonth(dateKey))
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

export interface VisibleRange {
  /** Inclusive start date (YYYY-MM-DD). */
  from: string
  /** Inclusive end date (YYYY-MM-DD). */
  toInclusive: string
  /** Exclusive end date (YYYY-MM-DD) for GET /calendar/occurrences/?from=&to=. */
  toExclusive: string
  /** Ordered day columns / cells for the current view. */
  days: string[]
  /** Human-readable range heading. */
  title: string
}

const monthYearFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: USER_TZ })
const dayTitleFmt = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: USER_TZ,
})
const shortDayMonthFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: USER_TZ })
const shortDayMonthYearFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: USER_TZ,
})

export function computeVisibleRange(anchor: string, view: CalendarViewMode, isNarrow: boolean): VisibleRange {
  if (view === 'month') {
    const days = monthGridDays(anchor)
    const from = days[0]
    const toInclusive = days[days.length - 1]
    const title = monthYearFmt.format(new Date(`${firstOfMonth(anchor)}T12:00:00${tzOffsetForDate(anchor)}`))
    return { from, toInclusive, toExclusive: addDays(toInclusive, 1), days, title }
  }

  if (view === 'day') {
    const title = dayTitleFmt.format(new Date(`${anchor}T12:00:00${tzOffsetForDate(anchor)}`)).replace(',', '')
    return {
      from: anchor,
      toInclusive: anchor,
      toExclusive: addDays(anchor, 1),
      days: [anchor],
      title,
    }
  }

  // Week view: 3 days on narrow screens (< 640px), 7 days (Mon-Sun) otherwise.
  const start = isNarrow ? anchor : weekStart(anchor)
  const count = isNarrow ? 3 : 7
  const days = Array.from({ length: count }, (_, i) => addDays(start, i))
  const toInclusive = days[days.length - 1]
  const startD = new Date(`${start}T12:00:00${tzOffsetForDate(start)}`)
  const endD = new Date(`${toInclusive}T12:00:00${tzOffsetForDate(toInclusive)}`)
  const sameYear = start.slice(0, 4) === toInclusive.slice(0, 4)
  const title = sameYear
    ? `${shortDayMonthFmt.format(startD)} – ${shortDayMonthYearFmt.format(endD)}`
    : `${shortDayMonthYearFmt.format(startD)} – ${shortDayMonthYearFmt.format(endD)}`

  return { from: start, toInclusive, toExclusive: addDays(toInclusive, 1), days, title }
}

export function stepAnchor(anchor: string, view: CalendarViewMode, isNarrow: boolean, dir: -1 | 1): string {
  if (view === 'month') return addMonths(anchor, dir)
  if (view === 'day') return addDays(anchor, dir)
  return addDays(anchor, dir * (isNarrow ? 3 : 7))
}

export function dayColumnHeader(dateKey: string): { weekday: string; dayNum: string } {
  const d = new Date(`${dateKey}T12:00:00${tzOffsetForDate(dateKey)}`)
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: USER_TZ }).format(d)
  const dayNum = String(Number(dateKey.slice(8, 10)))
  return { weekday, dayNum }
}

export function monthLabel(dateKey: string): string {
  return monthYearFmt.format(new Date(`${firstOfMonth(dateKey)}T12:00:00${tzOffsetForDate(dateKey)}`))
}

/* ------------------------------------------------------------------ */
/* Read-only planner layers (Classes, Exams, Deadlines)                */
/* ------------------------------------------------------------------ */

export interface ReadOnlyCalendarItem {
  id: string
  layer: ReadOnlyLayerKey
  occurrence: Occurrence
  course: CourseRef | null
  dateKey: string
  /** Present for timed items (classes & exams). Deadlines appear in the all-day/due strip. */
  isDeadline: boolean
}

export function layerForSource(source: Occurrence['source_type']): ReadOnlyLayerKey {
  if (source === 'class_meeting') return 'classes'
  if (source === 'calendar_event') return 'exams'
  return 'deadlines'
}

export function buildReadOnlyItems(
  db: LocalDB,
  summary: DashboardSummary | null,
  fromKey: string,
  toInclusive: string,
  layers: CalendarLayerVisibility,
): ReadOnlyCalendarItem[] {
  const courseMap = new Map<number, CourseRef>()
  if (DATA_MODE === 'sample' && summary) {
    for (const c of summary.courses) courseMap.set(c.id, c)
  } else {
    for (const c of db.courses) courseMap.set(c.id, { id: c.id, code: c.code, name: c.name, color: c.color })
  }

  let raw: Occurrence[]
  if (DATA_MODE === 'sample' && summary) {
    const seen = new Set<string>()
    const all = [
      ...summary.today.classes,
      ...summary.today.events,
      ...summary.today.tasks,
      ...summary.upcoming_exams,
      ...summary.upcoming_deadlines,
    ]
    raw = all.filter((o) => {
      if (seen.has(o.id)) return false
      seen.add(o.id)
      const k = todayKey(new Date(o.start_at))
      return k >= fromKey && k <= toInclusive
    })
  } else {
    raw = occurrencesBetween(db, fromKey, toInclusive)
  }

  const out: ReadOnlyCalendarItem[] = []
  for (const occ of raw) {
    const layer = layerForSource(occ.source_type)
    if (!layers[layer]) continue
    const dateKey = todayKey(new Date(occ.start_at))
    const isDeadline = occ.source_type === 'task_deadline' || occ.source_type === 'assessment_deadline'
    out.push({
      id: occ.id,
      layer,
      occurrence: occ,
      course: occ.course_id !== null ? (courseMap.get(occ.course_id) ?? null) : null,
      dateKey,
      isDeadline,
    })
  }

  return out.sort((a, b) => Date.parse(a.occurrence.start_at) - Date.parse(b.occurrence.start_at))
}

/* ------------------------------------------------------------------ */
/* Day slicing & overlap column packing                                */
/* ------------------------------------------------------------------ */

export type CalendarGridEntry =
  | { kind: 'personal'; key: string; occurrence: CalendarOccurrence }
  | { kind: 'readonly'; key: string; item: ReadOnlyCalendarItem }

export interface PackedTimedBlock {
  entry: CalendarGridEntry
  dayKey: string
  startMin: number
  endMin: number
  /** Whether this slice starts on this day (false if continued from previous day). */
  isStart: boolean
  /** Whether this slice ends on this day (false if continues into next day). */
  isEnd: boolean
  col: number
  colCount: number
  colSpan: number
}

const MIN_VISUAL_MINUTES = 20

/** Slice timed personal occurrences and timed read-only items into per-day segments, then pack overlaps. */
export function packTimedBlocksForDay(
  dayKey: string,
  personal: CalendarOccurrence[],
  readonlyItems: ReadOnlyCalendarItem[],
): PackedTimedBlock[] {
  const dayStartMs = Date.parse(toTzIso(dayKey, 0))
  const dayEndMs = Date.parse(toTzIso(addDays(dayKey, 1), 0))
  const raw: Omit<PackedTimedBlock, 'col' | 'colCount' | 'colSpan'>[] = []

  const addTimed = (entry: CalendarGridEntry, startIso: string, endIso: string, minFallbackMin: number) => {
    const sMs = Date.parse(startIso)
    let eMs = Date.parse(endIso)
    if (Number.isNaN(sMs)) return
    if (Number.isNaN(eMs) || eMs <= sMs) eMs = sMs + minFallbackMin * 60_000
    if (eMs <= dayStartMs || sMs >= dayEndMs) return

    const clampedStart = Math.max(sMs, dayStartMs)
    const clampedEnd = Math.min(eMs, dayEndMs)
    const startMin = Math.round((clampedStart - dayStartMs) / 60_000)
    const endMin = Math.max(startMin + 1, Math.round((clampedEnd - dayStartMs) / 60_000))
    raw.push({
      entry,
      dayKey,
      startMin,
      endMin,
      isStart: sMs >= dayStartMs,
      isEnd: eMs <= dayEndMs,
    })
  }

  for (const occ of personal) {
    if (occ.all_day) continue
    addTimed(
      { kind: 'personal', key: `p-${occ.event_id}-${occ.original_start}`, occurrence: occ },
      occ.start,
      occ.end,
      30,
    )
  }

  for (const item of readonlyItems) {
    if (item.isDeadline) continue
    addTimed(
      { kind: 'readonly', key: `r-${item.id}`, item },
      item.occurrence.start_at,
      item.occurrence.end_at,
      60,
    )
  }

  if (raw.length === 0) return []

  raw.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)

  const visualEnd = (b: { startMin: number; endMin: number }) => Math.max(b.endMin, b.startMin + MIN_VISUAL_MINUTES)

  // Group into connected overlap clusters.
  const clusters: (typeof raw)[] = []
  let current: typeof raw = []
  let clusterEnd = -1
  for (const block of raw) {
    if (current.length === 0 || block.startMin < clusterEnd) {
      current.push(block)
      clusterEnd = Math.max(clusterEnd, visualEnd(block))
    } else {
      clusters.push(current)
      current = [block]
      clusterEnd = visualEnd(block)
    }
  }
  if (current.length > 0) clusters.push(current)

  const packed: PackedTimedBlock[] = []
  for (const cluster of clusters) {
    const colEnds: number[] = []
    const placed: (PackedTimedBlock & { vEnd: number })[] = []

    for (const block of cluster) {
      let col = colEnds.findIndex((end) => end <= block.startMin)
      if (col === -1) {
        col = colEnds.length
        colEnds.push(visualEnd(block))
      } else {
        colEnds[col] = visualEnd(block)
      }
      placed.push({ ...block, col, colCount: 1, colSpan: 1, vEnd: visualEnd(block) })
    }

    const colCount = colEnds.length
    // Expand colSpan into immediately adjacent free columns when nothing overlaps.
    for (const p of placed) {
      p.colCount = colCount
      let span = 1
      while (p.col + span < colCount) {
        const nextCol = p.col + span
        const blocked = placed.some(
          (other) => other.col === nextCol && other.startMin < p.vEnd && other.vEnd > p.startMin,
        )
        if (blocked) break
        span++
      }
      p.colSpan = span
      packed.push({
        entry: p.entry,
        dayKey: p.dayKey,
        startMin: p.startMin,
        endMin: p.endMin,
        isStart: p.isStart,
        isEnd: p.isEnd,
        col: p.col,
        colCount: p.colCount,
        colSpan: p.colSpan,
      })
    }
  }

  return packed
}

/** Whether an all-day occurrence covers a given YYYY-MM-DD day (`start <= day < end`). */
export function allDayCoversDate(occ: CalendarOccurrence, dayKey: string): boolean {
  if (!occ.all_day) return false
  return occ.start <= dayKey && dayKey < occ.end
}

/** Whether a timed occurrence touches a given YYYY-MM-DD day. */
export function timedCoversDate(occ: CalendarOccurrence, dayKey: string): boolean {
  if (occ.all_day) return false
  const dayStartMs = Date.parse(toTzIso(dayKey, 0))
  const dayEndMs = Date.parse(toTzIso(addDays(dayKey, 1), 0))
  const sMs = Date.parse(occ.start)
  const eMs = Math.max(Date.parse(occ.end), sMs + 60_000)
  return eMs > dayStartMs && sMs < dayEndMs
}

export function isWeekendKey(dateKey: string): boolean {
  const wd = weekdayOf(dateKey)
  return wd === 5 || wd === 6
}

export interface EventDraft {
  /** Existing occurrence being edited, or null when creating a new event. */
  occurrence: CalendarOccurrence | null
  title: string
  calendarId: number
  allDay: boolean
  startDate: string // YYYY-MM-DD
  endDate: string // YYYY-MM-DD (inclusive in form)
  startTime: string // HH:MM
  endTime: string // HH:MM
  location: string
  description: string
  reminders: number[]
}

export function occurrenceToDraft(occ: CalendarOccurrence): EventDraft {
  if (occ.all_day) {
    const inclusiveEnd = addDays(occ.end, -1)
    return {
      occurrence: occ,
      title: occ.title,
      calendarId: occ.calendar_id,
      allDay: true,
      startDate: occ.start,
      endDate: inclusiveEnd >= occ.start ? inclusiveEnd : occ.start,
      startTime: '09:00',
      endTime: '10:00',
      location: occ.location ?? '',
      description: occ.description ?? '',
      reminders: [...(occ.reminders ?? [])].sort((a, b) => a - b),
    }
  }
  const startDate = todayKey(new Date(occ.start))
  const endDate = todayKey(new Date(occ.end))
  return {
    occurrence: occ,
    title: occ.title,
    calendarId: occ.calendar_id,
    allDay: false,
    startDate,
    endDate,
    startTime: timeHHMM(occ.start),
    endTime: timeHHMM(occ.end),
    location: occ.location ?? '',
    description: occ.description ?? '',
    reminders: [...(occ.reminders ?? [])].sort((a, b) => a - b),
  }
}
