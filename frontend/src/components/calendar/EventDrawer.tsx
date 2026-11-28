import { Bell, Plus, Repeat, Trash2, X } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import {
  createEvent,
  deleteEvent,
  deleteOccurrence,
  getEvent,
  notifyCalendarChanged,
  patchOccurrence,
  updateEvent,
} from '../../lib/calendarApi'
import type {
  Calendar,
  CalendarEventPayload,
  OccurrenceChanges,
  OccurrenceScope,
} from '../../lib/calendarTypes'
import { dateTimeToTzIso, type EventDraft } from '../../lib/calendarUtils'
import { addDays, todayKey } from '../../lib/localDb'
import {
  buildRrule,
  defaultRecurrence,
  describeRecurrence,
  NTH_OPTIONS,
  parseRrule,
  WEEKDAY_CODES,
  WEEKDAY_SHORT,
  type MonthlyMode,
  type RecurrenceEndMode,
  type RecurrenceFreq,
  type RecurrenceState,
  type WeekdayCode,
} from '../../lib/rrule'
import { Button } from '../ui/Button'
import { FormField } from '../ui/FormField'
import { Drawer } from '../ui/Overlay'
import { SelectField, TextAreaField } from '../ui/SelectField'
import { ScopeModal } from './ScopeModal'

interface EventDrawerProps {
  open: boolean
  draft: EventDraft | null
  calendars: Calendar[]
  onClose: () => void
  onSaved: () => void
}

const REMINDER_PRESETS = [
  { minutes: 0, label: 'At start' },
  { minutes: 5, label: '5m' },
  { minutes: 10, label: '10m' },
  { minutes: 15, label: '15m' },
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1h' },
  { minutes: 1440, label: '1d' },
]

function formatReminderChip(mins: number): string {
  if (mins === 0) return 'At start'
  if (mins < 60) return `${mins}m before`
  if (mins % 1440 === 0) {
    const d = mins / 1440
    return `${d}d before`
  }
  if (mins % 60 === 0) {
    const h = mins / 60
    return `${h}h before`
  }
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return `${h}h ${m}m before`
}

function EventDrawerInner({
  draft,
  calendars,
  onClose,
  onSaved,
}: {
  draft: EventDraft
  calendars: Calendar[]
  onClose: () => void
  onSaved: () => void
}) {
  const existing = draft.occurrence
  const [title, setTitle] = useState(draft.title)
  const [calendarId, setCalendarId] = useState<number>(draft.calendarId || calendars[0]?.id || 0)
  const [allDay, setAllDay] = useState(draft.allDay)
  const [startDate, setStartDate] = useState(draft.startDate)
  const [endDate, setEndDate] = useState(draft.endDate)
  const [startTime, setStartTime] = useState(draft.startTime)
  const [endTime, setEndTime] = useState(draft.endTime)
  const [location, setLocation] = useState(draft.location)
  const [description, setDescription] = useState(draft.description)
  const [recurrence, setRecurrence] = useState<RecurrenceState>(() => defaultRecurrence(draft.startDate))
  const [initialRrule, setInitialRrule] = useState('')
  const [loadingRrule, setLoadingRrule] = useState(Boolean(existing?.recurring))
  const [reminders, setReminders] = useState<number[]>(draft.reminders)
  const [customMin, setCustomMin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [scopePrompt, setScopePrompt] = useState<'edit' | 'delete' | null>(null)
  const [confirmOneOffDelete, setConfirmOneOffDelete] = useState(false)

  useEffect(() => {
    if (!existing?.recurring) return
    let cancelled = false
    getEvent(existing.event_id)
      .then((ev) => {
        if (cancelled) return
        const parsed = parseRrule(ev.rrule ?? '', draft.startDate)
        setRecurrence(parsed)
        setInitialRrule(buildRrule(parsed, draft.allDay))
      })
      .catch(() => {
        /* keep default recurrence if fetch fails */
      })
      .finally(() => {
        if (!cancelled) setLoadingRrule(false)
      })
    return () => {
      cancelled = true
    }
  }, [existing, draft.startDate, draft.allDay])

  const addReminder = (mins: number) => {
    if (!Number.isInteger(mins) || mins < 0 || mins > 40320) {
      setError('Reminders must be between 0 and 40,320 minutes (28 days).')
      return
    }
    if (reminders.includes(mins)) return
    if (reminders.length >= 5) {
      setError('Up to 5 reminders per event.')
      return
    }
    setError(null)
    setReminders([...reminders, mins].sort((a, b) => a - b))
  }

  const removeReminder = (mins: number) => {
    setReminders((prev) => prev.filter((m) => m !== mins))
  }

  const addCustomReminder = () => {
    const trimmed = customMin.trim()
    if (!trimmed) return
    const n = Number(trimmed)
    if (!Number.isInteger(n) || n < 0 || n > 40320) {
      setError('Enter a whole number between 0 and 40320 minutes.')
      return
    }
    addReminder(n)
    setCustomMin('')
  }

  const toggleWeekday = (wd: WeekdayCode) => {
    setRecurrence((prev) => {
      const has = prev.byDay.includes(wd)
      const next = has ? prev.byDay.filter((d) => d !== wd) : [...prev.byDay, wd]
      return { ...prev, byDay: next.length > 0 ? next : [wd] }
    })
  }

  const validateAndBuildPayload = (): CalendarEventPayload | null => {
    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('Give the event a title.')
      return null
    }
    if (trimmedTitle.length > 200) {
      setError('Keep the title under 200 characters.')
      return null
    }
    if (!calendarId) {
      setError('Choose a calendar.')
      return null
    }
    if (!startDate || !endDate) {
      setError('Set both start and end dates.')
      return null
    }

    const rrule = buildRrule(recurrence, allDay)

    if (allDay) {
      if (endDate < startDate) {
        setError('End date must be on or after the start date.')
        return null
      }
      return {
        calendar: calendarId,
        title: trimmedTitle,
        description: description.trim(),
        location: location.trim(),
        all_day: true,
        start_at: null,
        end_at: null,
        start_date: startDate,
        end_date: addDays(endDate, 1), // exclusive per §3.2
        rrule,
        reminders,
      }
    }

    const startIso = dateTimeToTzIso(startDate, startTime)
    const endIso = dateTimeToTzIso(endDate, endTime)
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      setError('End time must be after the start time.')
      return null
    }

    return {
      calendar: calendarId,
      title: trimmedTitle,
      description: description.trim(),
      location: location.trim(),
      all_day: false,
      start_at: startIso,
      end_at: endIso,
      start_date: null,
      end_date: null,
      rrule,
      reminders,
    }
  }

  const seriesOnlyFieldsChanged = (): boolean => {
    if (!existing) return false
    const nextRrule = buildRrule(recurrence, allDay)
    const rruleChanged = nextRrule !== initialRrule
    const calChanged = calendarId !== existing.calendar_id
    const allDayChanged = allDay !== existing.all_day
    const remChanged =
      reminders.length !== (existing.reminders?.length ?? 0) ||
      reminders.some((m, i) => m !== [...(existing.reminders ?? [])].sort((a, b) => a - b)[i])
    return rruleChanged || calChanged || allDayChanged || remChanged
  }

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault()
    setError(null)
    const payload = validateAndBuildPayload()
    if (!payload) return

    if (existing?.recurring) {
      setScopePrompt('edit')
      return
    }

    setBusy(true)
    try {
      if (existing) {
        await updateEvent(existing.event_id, payload)
      } else {
        await createEvent(payload)
      }
      notifyCalendarChanged()
      onSaved()
      onClose()
    } catch (err) {
      setError((err as Error).message || 'Could not save event.')
    } finally {
      setBusy(false)
    }
  }

  const handleScopedSave = async (scope: OccurrenceScope) => {
    if (!existing) return
    const payload = validateAndBuildPayload()
    if (!payload) {
      setScopePrompt(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const changes: OccurrenceChanges =
        scope === 'this'
          ? {
              title: payload.title,
              description: payload.description,
              location: payload.location,
              ...(payload.all_day
                ? { start_date: payload.start_date, end_date: payload.end_date }
                : { start_at: payload.start_at, end_at: payload.end_at }),
            }
          : payload
      await patchOccurrence(existing.event_id, {
        original_start: existing.original_start,
        scope,
        changes,
      })
      notifyCalendarChanged()
      setScopePrompt(null)
      onSaved()
      onClose()
    } catch (err) {
      setScopePrompt(null)
      setError((err as Error).message || 'Could not update recurring event.')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteClick = () => {
    if (!existing) return
    if (existing.recurring) {
      setScopePrompt('delete')
    } else {
      setConfirmOneOffDelete(true)
    }
  }

  const handleOneOffDelete = async () => {
    if (!existing) return
    setBusy(true)
    setError(null)
    try {
      await deleteEvent(existing.event_id)
      notifyCalendarChanged()
      onSaved()
      onClose()
    } catch (err) {
      setError((err as Error).message || 'Could not delete event.')
    } finally {
      setBusy(false)
    }
  }

  const handleScopedDelete = async (scope: OccurrenceScope) => {
    if (!existing) return
    setBusy(true)
    setError(null)
    try {
      await deleteOccurrence(existing.event_id, {
        original_start: existing.original_start,
        scope,
      })
      notifyCalendarChanged()
      setScopePrompt(null)
      onSaved()
      onClose()
    } catch (err) {
      setScopePrompt(null)
      setError((err as Error).message || 'Could not delete recurring event.')
    } finally {
      setBusy(false)
    }
  }

  const builtRrule = buildRrule(recurrence, allDay)

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title={existing ? 'Edit event' : 'New event'}
        side="right"
        size="lg"
      >
        <div className="flex flex-col h-full">
          {/* Header */}
          <div className="px-5 pr-12 h-12 shrink-0 border-b-2 border-border-strong flex items-center gap-2.5 bg-surface-sunken">
            <span className="micro text-accent-strong">{existing ? 'EDIT' : 'NEW'}</span>
            <h2 className="font-display font-medium text-ink truncate">
              {existing ? 'Event record' : 'New event'}
            </h2>
          </div>

          {/* Scrollable form body */}
          <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4">
            {error && (
              <div role="alert" className="p-3 border border-danger bg-danger-wash rounded-xs text-[13px] text-ink">
                {error}
              </div>
            )}

            <FormField
              label="Title"
              placeholder="e.g. Study group, Dentist, Gym"
              maxLength={200}
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />

            <SelectField
              label="Calendar"
              value={String(calendarId)}
              onChange={(e) => setCalendarId(Number(e.target.value))}
              options={calendars.map((c) => ({ value: String(c.id), label: c.name }))}
            />

            <label className="flex items-center gap-2.5 text-[13.5px] text-ink cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allDay}
                onChange={(e) => {
                  const next = e.target.checked
                  setAllDay(next)
                  if (next && endDate < startDate) setEndDate(startDate)
                }}
                className="h-4 w-4 accent-accent"
              />
              <span>All-day event</span>
            </label>

            {/* Start / End date & time */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField
                label="Start date"
                type="date"
                mono
                value={startDate}
                onChange={(e) => {
                  const val = e.target.value
                  setStartDate(val)
                  if (val && endDate < val) setEndDate(val)
                }}
              />
              {!allDay && (
                <FormField
                  label="Start time"
                  type="time"
                  mono
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              )}
              <FormField
                label="End date"
                type="date"
                mono
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => setEndDate(e.target.value)}
              />
              {!allDay && (
                <FormField
                  label="End time"
                  type="time"
                  mono
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              )}
            </div>

            <FormField
              label="Location"
              placeholder="Optional"
              maxLength={200}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />

            <TextAreaField
              label="Description"
              placeholder="Notes, links, details…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />

            {/* Recurrence picker */}
            <div className="pt-3 border-t border-rule flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="micro !text-ink inline-flex items-center gap-1.5">
                  <Repeat size={13} aria-hidden="true" />
                  Repeat
                </span>
                {loadingRrule && <span className="tabular text-[11px] text-ink-muted">Loading rule…</span>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SelectField
                  label="Frequency"
                  value={recurrence.freq}
                  disabled={loadingRrule}
                  onChange={(e) => {
                    const freq = e.target.value as RecurrenceFreq
                    setRecurrence((prev) => {
                      const base = defaultRecurrence(startDate || todayKey())
                      return {
                        ...prev,
                        freq,
                        byDay: prev.byDay.length ? prev.byDay : base.byDay,
                        monthDay: prev.monthDay || base.monthDay,
                        nthWeekday: prev.nthWeekday || base.nthWeekday,
                      }
                    })
                  }}
                  options={[
                    { value: 'NONE', label: 'Does not repeat' },
                    { value: 'DAILY', label: 'Daily' },
                    { value: 'WEEKLY', label: 'Weekly' },
                    { value: 'MONTHLY', label: 'Monthly' },
                    { value: 'YEARLY', label: 'Yearly' },
                  ]}
                />

                {recurrence.freq !== 'NONE' && (
                  <FormField
                    label="Every"
                    type="number"
                    mono
                    min={1}
                    max={99}
                    value={recurrence.interval}
                    onChange={(e) =>
                      setRecurrence((prev) => ({
                        ...prev,
                        interval: Math.max(1, Math.min(99, Math.floor(Number(e.target.value)) || 1)),
                      }))
                    }
                  />
                )}
              </div>

              {recurrence.freq === 'WEEKLY' && (
                <div className="flex flex-col gap-1.5">
                  <span className="micro">On days</span>
                  <div className="grid grid-cols-7 gap-1">
                    {WEEKDAY_CODES.map((wd) => {
                      const active = recurrence.byDay.includes(wd)
                      return (
                        <button
                          key={wd}
                          type="button"
                          onClick={() => toggleWeekday(wd)}
                          aria-pressed={active}
                          className={
                            'h-8 rounded-xs border tabular text-[11.5px] font-medium cursor-pointer transition-colors ' +
                            (active
                              ? 'bg-accent-wash border-accent text-accent-strong'
                              : 'bg-surface-sunken border-border text-ink-muted hover:text-ink hover:border-border-strong')
                          }
                        >
                          {WEEKDAY_SHORT[wd]}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {recurrence.freq === 'MONTHLY' && (
                <div className="flex flex-col gap-2.5">
                  <SelectField
                    label="Monthly pattern"
                    value={recurrence.monthlyMode}
                    onChange={(e) =>
                      setRecurrence((prev) => ({ ...prev, monthlyMode: e.target.value as MonthlyMode }))
                    }
                    options={[
                      { value: 'day_of_month', label: 'On a specific day of the month' },
                      { value: 'nth_weekday', label: 'On the Nth weekday' },
                    ]}
                  />
                  {recurrence.monthlyMode === 'day_of_month' ? (
                    <FormField
                      label="Day of month (1–31)"
                      type="number"
                      mono
                      min={1}
                      max={31}
                      value={recurrence.monthDay}
                      onChange={(e) =>
                        setRecurrence((prev) => ({
                          ...prev,
                          monthDay: Math.max(1, Math.min(31, Math.floor(Number(e.target.value)) || 1)),
                        }))
                      }
                    />
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <SelectField
                        label="Position"
                        value={String(recurrence.nthWeekdayPos)}
                        onChange={(e) =>
                          setRecurrence((prev) => ({ ...prev, nthWeekdayPos: Number(e.target.value) }))
                        }
                        options={NTH_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
                      />
                      <SelectField
                        label="Weekday"
                        value={recurrence.nthWeekday}
                        onChange={(e) =>
                          setRecurrence((prev) => ({ ...prev, nthWeekday: e.target.value as WeekdayCode }))
                        }
                        options={WEEKDAY_CODES.map((wd) => ({ value: wd, label: WEEKDAY_SHORT[wd] }))}
                      />
                    </div>
                  )}
                </div>
              )}

              {recurrence.freq !== 'NONE' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SelectField
                    label="Ends"
                    value={recurrence.endMode}
                    onChange={(e) =>
                      setRecurrence((prev) => ({ ...prev, endMode: e.target.value as RecurrenceEndMode }))
                    }
                    options={[
                      { value: 'never', label: 'Never' },
                      { value: 'until', label: 'On date' },
                      { value: 'count', label: 'After N occurrences' },
                    ]}
                  />
                  {recurrence.endMode === 'until' && (
                    <FormField
                      label="End date"
                      type="date"
                      mono
                      min={startDate || undefined}
                      value={recurrence.until}
                      onChange={(e) => setRecurrence((prev) => ({ ...prev, until: e.target.value }))}
                    />
                  )}
                  {recurrence.endMode === 'count' && (
                    <FormField
                      label="Occurrences"
                      type="number"
                      mono
                      min={1}
                      max={999}
                      value={recurrence.count}
                      onChange={(e) =>
                        setRecurrence((prev) => ({
                          ...prev,
                          count: Math.max(1, Math.min(999, Math.floor(Number(e.target.value)) || 1)),
                        }))
                      }
                    />
                  )}
                </div>
              )}

              {recurrence.freq !== 'NONE' && (
                <div className="px-3 py-2 bg-surface-sunken border border-rule rounded-xs text-[12px] text-ink-muted">
                  <div className="text-ink">{describeRecurrence(recurrence)}</div>
                  {builtRrule && <div className="tabular text-[11px] text-ink-faint mt-0.5 break-all">{builtRrule}</div>}
                </div>
              )}
            </div>

            {/* Reminders */}
            <div className="pt-3 border-t border-rule flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="micro !text-ink inline-flex items-center gap-1.5">
                  <Bell size={13} aria-hidden="true" />
                  Reminders
                </span>
                <span className="tabular text-[11px] text-ink-faint">{reminders.length}/5</span>
              </div>

              {reminders.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {reminders.map((m) => (
                    <span
                      key={m}
                      className="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-xs border border-border-strong bg-surface-sunken tabular text-[12px] text-ink"
                    >
                      {formatReminderChip(m)}
                      <button
                        type="button"
                        onClick={() => removeReminder(m)}
                        className="p-0.5 text-ink-muted hover:text-danger cursor-pointer"
                        aria-label={`Remove ${formatReminderChip(m)} reminder`}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-1">
                {REMINDER_PRESETS.map((p) => {
                  const chosen = reminders.includes(p.minutes)
                  return (
                    <button
                      key={p.minutes}
                      type="button"
                      disabled={chosen || reminders.length >= 5}
                      onClick={() => addReminder(p.minutes)}
                      className="h-7 px-2 rounded-xs border border-border bg-surface-sunken tabular text-[11.5px] text-ink-muted hover:text-ink hover:border-border-strong disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      +{p.label}
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={40320}
                  step={1}
                  placeholder="Custom minutes"
                  aria-label="Custom reminder minutes before start"
                  value={customMin}
                  onChange={(e) => setCustomMin(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addCustomReminder()
                    }
                  }}
                  className="h-9 flex-1 min-w-0 px-2.5 bg-surface-sunken border border-border-strong rounded-xs tabular text-[13px] text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={<Plus size={14} />}
                  disabled={!customMin.trim() || reminders.length >= 5}
                  onClick={addCustomReminder}
                >
                  Add
                </Button>
              </div>
            </div>

            {confirmOneOffDelete && existing && !existing.recurring && (
              <div className="p-3 border border-danger bg-danger-wash rounded-xs flex flex-col gap-2.5">
                <p className="text-[13px] text-ink">Delete &ldquo;{existing.title}&rdquo;? This cannot be undone.</p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    className="!bg-danger !border-danger !text-bg"
                    disabled={busy}
                    onClick={() => void handleOneOffDelete()}
                  >
                    {busy ? 'Deleting…' : 'Confirm delete'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmOneOffDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            <button type="submit" className="hidden" />
          </form>

          {/* Footer */}
          <div className="px-5 py-3 shrink-0 border-t border-rule bg-surface-sunken flex items-center justify-between gap-2">
            <div>
              {existing && !confirmOneOffDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 size={15} />}
                  disabled={busy}
                  onClick={handleDeleteClick}
                  className="!text-danger hover:!bg-danger-wash"
                >
                  Delete
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={busy || loadingRrule}
                onClick={() => void handleSubmit()}
              >
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        </div>
      </Drawer>

      <ScopeModal
        open={scopePrompt !== null}
        mode={scopePrompt ?? 'edit'}
        eventTitle={existing?.title ?? title}
        disableThis={scopePrompt === 'edit' && seriesOnlyFieldsChanged()}
        busy={busy}
        onCancel={() => setScopePrompt(null)}
        onConfirm={(scope) => {
          if (scopePrompt === 'delete') void handleScopedDelete(scope)
          else void handleScopedSave(scope)
        }}
      />
    </>
  )
}

export function EventDrawer({ open, draft, calendars, onClose, onSaved }: EventDrawerProps) {
  if (!open || !draft) return null
  const key = draft.occurrence
    ? `edit-${draft.occurrence.event_id}-${draft.occurrence.original_start}`
    : `new-${draft.startDate}-${draft.startTime}-${draft.endTime}-${draft.allDay}`
  return <EventDrawerInner key={key} draft={draft} calendars={calendars} onClose={onClose} onSaved={onSaved} />
}
