/** Formatting helpers. All display uses the user's profile timezone. */

export const USER_TZ = 'Asia/Bangkok'

const timeFmt = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: USER_TZ,
})

export function formatTime(iso: string): string {
  return timeFmt.format(new Date(iso))
}

export function formatLongDate(isoDate: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: USER_TZ,
  })
    .format(new Date(`${isoDate}T12:00:00+07:00`))
    .replace(',', '')
}

export function formatShortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    timeZone: USER_TZ,
  }).format(new Date(iso))
}

/** "2h 05m" / "45m" */
export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}m`
  return `${h}h ${String(m).padStart(2, '0')}m`
}

/** Round a decimal string for display only (backend keeps full precision). */
export function formatPercent(value: string | null, digits = 2): string {
  if (value === null) return '—'
  return Number(value).toFixed(digits)
}

/** Whole calendar days between two instants, measured in the user's timezone. */
export function daysUntil(targetIso: string, from: Date = new Date()): number {
  const dayKey = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: USER_TZ }).format(d)
  const a = new Date(`${dayKey(from)}T00:00:00Z`).getTime()
  const b = new Date(`${dayKey(new Date(targetIso))}T00:00:00Z`).getTime()
  return Math.round((b - a) / 86_400_000)
}

export function relativeDue(targetIso: string, from: Date = new Date()): string {
  const d = daysUntil(targetIso, from)
  if (d < 0) return `${Math.abs(d)}d overdue`
  if (d === 0) return 'Today'
  if (d === 1) return 'Tomorrow'
  return `In ${d} days`
}

/**
 * Format a decimal string as Thai Baht with 2 decimal places using string
 * manipulation (never parses as float).
 */
export function formatTHB(
  value: string | null | undefined,
  opts?: { signed?: boolean; currency?: boolean },
): string {
  if (value === null || value === undefined || value === '') return '—'
  const trimmed = value.trim()
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(trimmed)
  if (!match) return trimmed
  const isNeg = match[1] === '-'
  const rawInt = match[2].replace(/^0+(?=\d)/, '')
  const rawFrac = (match[3] ?? '').slice(0, 2).padEnd(2, '0')
  const grouped = rawInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const symbol = opts?.currency === false ? '' : '฿'
  const isZero = rawInt === '0' && rawFrac === '00'
  const sign = isNeg && !isZero ? '−' : opts?.signed && !isZero ? '+' : ''
  return `${sign}${symbol}${grouped}.${rawFrac}`
}

/** Format an ISO datetime string as "28 Nov 2026, 12:30" in USER_TZ. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: USER_TZ,
  }).format(new Date(iso))
}

/** YYYY-MM-DD calendar date in USER_TZ. */
export function dateKeyInTz(input: string | Date = new Date()): string {
  const d = typeof input === 'string' ? new Date(input) : input
  return new Intl.DateTimeFormat('en-CA', { timeZone: USER_TZ }).format(d)
}

/** HH:MM 24-hour time in USER_TZ (safe for <input type="time">). */
export function timeInTz(input: string | Date = new Date()): string {
  const d = typeof input === 'string' ? new Date(input) : input
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: USER_TZ,
  }).formatToParts(d)
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00'
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00'
  return `${h}:${m}`
}

/** YYYY-MM month key in USER_TZ. */
export function monthKeyInTz(date: Date = new Date()): string {
  return dateKeyInTz(date).slice(0, 7)
}

/** "November 2026" for a YYYY-MM key. */
export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number)
  if (!y || !m) return monthKey
  return new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 15)))
}

/** Shift a YYYY-MM key by delta months. */
export function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Inclusive ISO date range for a YYYY-MM month. */
export function monthBounds(monthKey: string): { from: string; to: string } {
  const [y, m] = monthKey.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return {
    from: `${monthKey}-01`,
    to: `${monthKey}-${String(lastDay).padStart(2, '0')}`,
  }
}
