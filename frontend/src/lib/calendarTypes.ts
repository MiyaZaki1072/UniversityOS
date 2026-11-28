/** Types and token palette mappings for the Calendar API (spec addendum §3). */

export interface Calendar {
  id: number
  name: string
  color: string
  is_visible: boolean
  include_in_feed: boolean
  sort_order: number
}

export interface CalendarCreatePayload {
  name: string
  color?: string
  is_visible?: boolean
  include_in_feed?: boolean
  sort_order?: number
}

export type CalendarUpdatePayload = Partial<CalendarCreatePayload>

export interface CalendarEvent {
  id: number
  calendar: number
  title: string
  description: string
  location: string
  all_day: boolean
  start_at: string | null
  end_at: string | null
  start_date: string | null
  end_date: string | null
  rrule: string
  reminders: number[]
  created_at: string
  updated_at: string
}

export interface CalendarEventPayload {
  calendar: number
  title: string
  description?: string
  location?: string
  all_day: boolean
  start_at?: string | null
  end_at?: string | null
  start_date?: string | null
  end_date?: string | null
  rrule?: string
  reminders?: number[]
}

export type CalendarEventUpdatePayload = Partial<CalendarEventPayload>

export interface CalendarOccurrence {
  event_id: number
  calendar_id: number
  color: string
  title: string
  description: string
  location: string
  all_day: boolean
  /** ISO datetime (timed) or YYYY-MM-DD (all-day). */
  start: string
  /** ISO datetime (timed) or YYYY-MM-DD exclusive (all-day). */
  end: string
  /** ISO datetime (timed) or YYYY-MM-DD (all-day). */
  original_start: string
  recurring: boolean
  is_exception: boolean
  reminders: number[]
}

export type OccurrenceScope = 'this' | 'following' | 'all'

export interface OccurrenceChanges {
  calendar?: number
  title?: string
  description?: string
  location?: string
  all_day?: boolean
  start_at?: string | null
  end_at?: string | null
  start_date?: string | null
  end_date?: string | null
  rrule?: string
  reminders?: number[]
}

export interface PatchOccurrencePayload {
  original_start: string
  scope: OccurrenceScope
  changes: OccurrenceChanges
}

export interface DeleteOccurrencePayload {
  original_start: string
  scope: OccurrenceScope
}

export interface PaginatedResponse<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

export type CalendarViewMode = 'month' | 'week' | 'day'

export type ReadOnlyLayerKey = 'classes' | 'exams' | 'deadlines'

export interface CalendarLayerVisibility {
  classes: boolean
  exams: boolean
  deadlines: boolean
}

export const LAYERS_STORAGE_KEY = 'lifeos:calendar-layers'

export const DEFAULT_LAYER_VISIBILITY: CalendarLayerVisibility = {
  classes: true,
  exams: true,
  deadlines: true,
}

export function loadLayerVisibility(): CalendarLayerVisibility {
  try {
    const raw = window.localStorage.getItem(LAYERS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_LAYER_VISIBILITY }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_LAYER_VISIBILITY }
    const o = parsed as Record<string, unknown>
    return {
      classes: typeof o.classes === 'boolean' ? o.classes : true,
      exams: typeof o.exams === 'boolean' ? o.exams : true,
      deadlines: typeof o.deadlines === 'boolean' ? o.deadlines : true,
    }
  } catch {
    return { ...DEFAULT_LAYER_VISIBILITY }
  }
}

export function saveLayerVisibility(layers: CalendarLayerVisibility): void {
  try {
    window.localStorage.setItem(LAYERS_STORAGE_KEY, JSON.stringify(layers))
  } catch {
    /* storage unavailable */
  }
}

/* ------------------------------------------------------------------ */
/* Calendar color palette (design tokens only)                         */
/* ------------------------------------------------------------------ */

export interface CalendarTone {
  key: string
  label: string
  dot: string
  /** Left accent stripe on event blocks. */
  bar: string
  /** Timed / pill surface + border + text. */
  block: string
  /** Subtle text accent. */
  text: string
}

export const CALENDAR_PALETTE: CalendarTone[] = [
  {
    key: 'amber',
    label: 'Amber',
    dot: 'bg-accent',
    bar: 'bg-accent',
    block: 'bg-accent-wash border-accent text-ink',
    text: 'text-accent-strong',
  },
  {
    key: 'mustard',
    label: 'Mustard',
    dot: 'bg-mustard',
    bar: 'bg-mustard',
    block: 'bg-mustard-wash border-mustard text-ink',
    text: 'text-mustard-ink',
  },
  {
    key: 'sage',
    label: 'Sage',
    dot: 'bg-sage',
    bar: 'bg-sage',
    block: 'bg-sage-wash border-sage text-ink',
    text: 'text-sage-ink',
  },
  {
    key: 'teal',
    label: 'Moss',
    dot: 'bg-olive',
    bar: 'bg-olive',
    block: 'bg-surface-2 border-olive text-ink',
    text: 'text-sage-ink',
  },
  {
    key: 'rust',
    label: 'Rust',
    dot: 'bg-danger',
    bar: 'bg-danger',
    block: 'bg-danger-wash border-danger text-ink',
    text: 'text-danger',
  },
  {
    key: 'slate',
    label: 'Parchment',
    dot: 'bg-border-strong',
    bar: 'bg-border-strong',
    block: 'bg-surface-2 border-border-strong text-ink',
    text: 'text-ink-muted',
  },
]

const TONE_BY_KEY = new Map<string, CalendarTone>(CALENDAR_PALETTE.map((t) => [t.key, t]))

const COLOR_ALIASES: Record<string, string> = {
  orange: 'amber',
  accent: 'amber',
  gold: 'mustard',
  yellow: 'mustard',
  green: 'sage',
  mint: 'sage',
  olive: 'teal',
  red: 'rust',
  coral: 'rust',
  crimson: 'rust',
  danger: 'rust',
  rose: 'rust',
  stone: 'slate',
  gray: 'slate',
  blue: 'teal',
  indigo: 'slate',
  purple: 'slate',
}

export function calendarTone(colorKey: string | null | undefined): CalendarTone {
  const norm = (colorKey ?? '').trim().toLowerCase()
  const resolved = TONE_BY_KEY.get(norm) ?? TONE_BY_KEY.get(COLOR_ALIASES[norm] ?? '')
  return resolved ?? CALENDAR_PALETTE[0]
}
