/**
 * RFC 5545 RRULE subset builder & parser (spec addendum §3.2):
 * FREQ=DAILY|WEEKLY|MONTHLY|YEARLY, INTERVAL, BYDAY (e.g. MO,WE or 2TU), BYMONTHDAY, COUNT, UNTIL.
 */
import { USER_TZ } from './format'
import { addDays, todayKey, weekdayOf } from './localDb'

export type RecurrenceFreq = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
export type MonthlyMode = 'day_of_month' | 'nth_weekday'
export type RecurrenceEndMode = 'never' | 'until' | 'count'
export type WeekdayCode = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'

export const WEEKDAY_CODES: WeekdayCode[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

export const WEEKDAY_SHORT: Record<WeekdayCode, string> = {
  MO: 'Mon',
  TU: 'Tue',
  WE: 'Wed',
  TH: 'Thu',
  FR: 'Fri',
  SA: 'Sat',
  SU: 'Sun',
}

export const NTH_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: '1st' },
  { value: 2, label: '2nd' },
  { value: 3, label: '3rd' },
  { value: 4, label: '4th' },
  { value: -1, label: 'Last' },
]

export interface RecurrenceState {
  freq: RecurrenceFreq
  interval: number
  byDay: WeekdayCode[]
  monthlyMode: MonthlyMode
  monthDay: number
  nthWeekdayPos: number
  nthWeekday: WeekdayCode
  endMode: RecurrenceEndMode
  until: string // YYYY-MM-DD
  count: number
}

export function weekdayCodeForDate(dateKey: string): WeekdayCode {
  return WEEKDAY_CODES[weekdayOf(dateKey)] ?? 'MO'
}

export function nthWeekdayPosForDate(dateKey: string): number {
  const dayNum = Number(dateKey.slice(8, 10)) || 1
  const nth = Math.ceil(dayNum / 7)
  return nth >= 5 ? -1 : nth
}

export function defaultRecurrence(startDateKey: string): RecurrenceState {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(startDateKey) ? startDateKey : todayKey()
  const dayNum = Math.min(31, Math.max(1, Number(safeDate.slice(8, 10)) || 1))
  const wd = weekdayCodeForDate(safeDate)
  return {
    freq: 'NONE',
    interval: 1,
    byDay: [wd],
    monthlyMode: 'day_of_month',
    monthDay: dayNum,
    nthWeekdayPos: nthWeekdayPosForDate(safeDate),
    nthWeekday: wd,
    endMode: 'never',
    until: addDays(safeDate, 30),
    count: 10,
  }
}

/** Convert an end-of-day date in USER_TZ to an RFC 5545 UTC timestamp YYYYMMDDTHHMMSSZ. */
function untilDateToUtcStamp(dateKey: string): string {
  // Resolve the offset of USER_TZ on that date via Intl; fallback to +07:00.
  const offset = tzOffsetForDate(dateKey)
  const endOfDay = new Date(`${dateKey}T23:59:59${offset}`)
  if (Number.isNaN(endOfDay.getTime())) {
    return `${dateKey.replace(/-/g, '')}T235959Z`
  }
  const iso = endOfDay.toISOString() // YYYY-MM-DDTHH:MM:SS.sssZ
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`
}

function tzOffsetForDate(dateKey: string): string {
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

export function buildRrule(state: RecurrenceState, allDay: boolean): string {
  if (state.freq === 'NONE') return ''
  const parts: string[] = [`FREQ=${state.freq}`]
  const interval = Math.max(1, Math.min(999, Math.floor(state.interval) || 1))
  if (interval > 1) parts.push(`INTERVAL=${interval}`)

  if (state.freq === 'WEEKLY') {
    const sorted = WEEKDAY_CODES.filter((d) => state.byDay.includes(d))
    if (sorted.length > 0) parts.push(`BYDAY=${sorted.join(',')}`)
  } else if (state.freq === 'MONTHLY') {
    if (state.monthlyMode === 'nth_weekday') {
      const pos = [1, 2, 3, 4, -1].includes(state.nthWeekdayPos) ? state.nthWeekdayPos : 1
      parts.push(`BYDAY=${pos}${state.nthWeekday}`)
    } else {
      const md = Math.max(1, Math.min(31, Math.floor(state.monthDay) || 1))
      parts.push(`BYMONTHDAY=${md}`)
    }
  }

  if (state.endMode === 'count') {
    const count = Math.max(1, Math.min(999, Math.floor(state.count) || 1))
    parts.push(`COUNT=${count}`)
  } else if (state.endMode === 'until' && /^\d{4}-\d{2}-\d{2}$/.test(state.until)) {
    parts.push(`UNTIL=${allDay ? state.until.replace(/-/g, '') : untilDateToUtcStamp(state.until)}`)
  }

  return parts.join(';')
}

function parseUntilToDateKey(raw: string): string | null {
  const clean = raw.trim().toUpperCase()
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(clean)
  if (dateOnly) return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`
  const stamp = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(clean)
  if (stamp) {
    const iso = `${stamp[1]}-${stamp[2]}-${stamp[3]}T${stamp[4]}:${stamp[5]}:${stamp[6]}${stamp[7] || 'Z'}`
    const d = new Date(iso)
    if (!Number.isNaN(d.getTime())) return todayKey(d)
  }
  return null
}

export function parseRrule(raw: string | null | undefined, startDateKey: string): RecurrenceState {
  const base = defaultRecurrence(startDateKey)
  if (!raw || !raw.trim()) return base

  const cleaned = raw.trim().replace(/^RRULE:/i, '')
  const map = new Map<string, string>()
  for (const token of cleaned.split(';')) {
    const idx = token.indexOf('=')
    if (idx <= 0) continue
    map.set(token.slice(0, idx).trim().toUpperCase(), token.slice(idx + 1).trim().toUpperCase())
  }

  const freq = map.get('FREQ')
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') {
    return base
  }
  base.freq = freq

  const interval = Number(map.get('INTERVAL'))
  if (Number.isInteger(interval) && interval >= 1) base.interval = interval

  const byDayRaw = map.get('BYDAY')
  const byMonthDayRaw = map.get('BYMONTHDAY')

  if (freq === 'WEEKLY' && byDayRaw) {
    const days = byDayRaw
      .split(',')
      .map((d) => d.trim())
      .filter((d): d is WeekdayCode => (WEEKDAY_CODES as string[]).includes(d))
    if (days.length > 0) base.byDay = days
  } else if (freq === 'MONTHLY') {
    if (byDayRaw) {
      const m = /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(byDayRaw.split(',')[0].trim())
      if (m) {
        base.monthlyMode = 'nth_weekday'
        const pos = m[1] ? Number(m[1]) : 1
        base.nthWeekdayPos = [1, 2, 3, 4, -1].includes(pos) ? pos : 1
        base.nthWeekday = m[2] as WeekdayCode
      }
    } else if (byMonthDayRaw) {
      const md = Number(byMonthDayRaw.split(',')[0].trim())
      if (Number.isInteger(md) && md >= 1 && md <= 31) {
        base.monthlyMode = 'day_of_month'
        base.monthDay = md
      }
    }
  }

  const countRaw = map.get('COUNT')
  const untilRaw = map.get('UNTIL')
  if (countRaw) {
    const c = Number(countRaw)
    if (Number.isInteger(c) && c >= 1) {
      base.endMode = 'count'
      base.count = c
    }
  } else if (untilRaw) {
    const key = parseUntilToDateKey(untilRaw)
    if (key) {
      base.endMode = 'until'
      base.until = key
    }
  }

  return base
}

export function describeRecurrence(state: RecurrenceState): string {
  if (state.freq === 'NONE') return 'Does not repeat'
  const n = Math.max(1, Math.floor(state.interval) || 1)
  let base = ''
  if (state.freq === 'DAILY') {
    base = n === 1 ? 'Daily' : `Every ${n} days`
  } else if (state.freq === 'WEEKLY') {
    const days = WEEKDAY_CODES.filter((d) => state.byDay.includes(d)).map((d) => WEEKDAY_SHORT[d])
    const prefix = n === 1 ? 'Weekly' : `Every ${n} weeks`
    base = days.length > 0 ? `${prefix} on ${days.join(', ')}` : prefix
  } else if (state.freq === 'MONTHLY') {
    const prefix = n === 1 ? 'Monthly' : `Every ${n} months`
    if (state.monthlyMode === 'nth_weekday') {
      const nthLabel = NTH_OPTIONS.find((o) => o.value === state.nthWeekdayPos)?.label.toLowerCase() ?? '1st'
      base = `${prefix} on the ${nthLabel} ${WEEKDAY_SHORT[state.nthWeekday]}`
    } else {
      base = `${prefix} on day ${state.monthDay}`
    }
  } else {
    base = n === 1 ? 'Yearly' : `Every ${n} years`
  }

  if (state.endMode === 'count') {
    return `${base}, ${state.count} ${state.count === 1 ? 'time' : 'times'}`
  }
  if (state.endMode === 'until' && state.until) {
    return `${base}, until ${state.until}`
  }
  return base
}
