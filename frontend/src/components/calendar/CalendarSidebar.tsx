import { Check, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  CALENDAR_PALETTE,
  calendarTone,
  type Calendar,
  type CalendarCreatePayload,
  type CalendarLayerVisibility,
  type CalendarUpdatePayload,
  type ReadOnlyLayerKey,
} from '../../lib/calendarTypes'
import { Button } from '../ui/Button'
import { FormField } from '../ui/FormField'
import { Modal } from '../ui/Overlay'
import { MiniMonth } from './MiniMonth'

interface CalendarSidebarProps {
  selectedDate: string
  today: string
  onSelectDate: (dateKey: string) => void
  hasCalendarApi: boolean
  calendars: Calendar[]
  calendarsLoading: boolean
  onToggleCalendar: (cal: Calendar) => void
  onCreateCalendar: (payload: CalendarCreatePayload) => Promise<void>
  onUpdateCalendar: (id: number, payload: CalendarUpdatePayload) => Promise<void>
  onDeleteCalendar: (id: number) => Promise<void>
  layers: CalendarLayerVisibility
  onToggleLayer: (layer: ReadOnlyLayerKey) => void
}

const LAYER_ITEMS: { key: ReadOnlyLayerKey; label: string; dotClass: string }[] = [
  { key: 'classes', label: 'Classes', dotClass: 'bg-olive' },
  { key: 'exams', label: 'Exams', dotClass: 'bg-mustard' },
  { key: 'deadlines', label: 'Deadlines', dotClass: 'bg-accent' },
]

export function CalendarSidebar({
  selectedDate,
  today,
  onSelectDate,
  hasCalendarApi,
  calendars,
  calendarsLoading,
  onToggleCalendar,
  onCreateCalendar,
  onUpdateCalendar,
  onDeleteCalendar,
  layers,
  onToggleLayer,
}: CalendarSidebarProps) {
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Calendar | null>(null)
  const [name, setName] = useState('')
  const [color, setColor] = useState(CALENDAR_PALETTE[0].key)
  const [includeInFeed, setIncludeInFeed] = useState(true)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [deleting, setDeleting] = useState<Calendar | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const openCreate = () => {
    setEditing(null)
    setFormError(null)
    setName('')
    setColor(CALENDAR_PALETTE[calendars.length % CALENDAR_PALETTE.length].key)
    setIncludeInFeed(true)
    setFormOpen(true)
  }

  const openEdit = (cal: Calendar) => {
    setEditing(cal)
    setFormError(null)
    setName(cal.name)
    setColor(calendarTone(cal.color).key)
    setIncludeInFeed(cal.include_in_feed)
    setFormOpen(true)
  }

  const submitForm = async (e?: FormEvent) => {
    e?.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setFormError('Give the calendar a name.')
      return
    }
    if (trimmed.length > 60) {
      setFormError('Keep the name under 60 characters.')
      return
    }
    setSaving(true)
    setFormError(null)
    try {
      if (editing) {
        await onUpdateCalendar(editing.id, { name: trimmed, color, include_in_feed: includeInFeed })
      } else {
        await onCreateCalendar({ name: trimmed, color, include_in_feed: includeInFeed, is_visible: true })
      }
      setFormOpen(false)
    } catch (err) {
      setFormError((err as Error).message || 'Could not save calendar.')
    } finally {
      setSaving(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await onDeleteCalendar(deleting.id)
      setDeleting(null)
    } catch (err) {
      setDeleteError((err as Error).message || 'Could not delete calendar.')
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <MiniMonth selectedDate={selectedDate} today={today} onSelectDate={onSelectDate} />

      {/* Personal calendars */}
      <div className="pt-4 border-t border-rule">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span className="micro">My Calendars</span>
          {hasCalendarApi && (
            <button
              type="button"
              onClick={openCreate}
              className="h-6 px-1.5 inline-flex items-center gap-1 rounded-xs text-[11.5px] font-medium text-accent-strong hover:bg-surface-2 cursor-pointer"
              aria-label="Add calendar"
            >
              <Plus size={13} aria-hidden="true" />
              Add
            </button>
          )}
        </div>

        {!hasCalendarApi ? (
          <p className="text-[12.5px] text-ink-muted leading-relaxed">
            Connect to your LifeOS server to add your own events.
          </p>
        ) : calendarsLoading && calendars.length === 0 ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <div className="h-6 bg-surface-2 rounded-xs animate-pulse" />
            <div className="h-6 w-3/4 bg-surface-2 rounded-xs animate-pulse" />
          </div>
        ) : calendars.length === 0 ? (
          <p className="text-[12.5px] text-ink-muted">No calendars yet.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {calendars.map((cal) => {
              const tone = calendarTone(cal.color)
              const isLast = calendars.length <= 1
              return (
                <li
                  key={cal.id}
                  className="group flex items-center gap-2 py-1 px-1.5 -mx-1.5 rounded-xs hover:bg-surface-2"
                >
                  <button
                    type="button"
                    onClick={() => onToggleCalendar(cal)}
                    aria-pressed={cal.is_visible}
                    aria-label={`${cal.is_visible ? 'Hide' : 'Show'} ${cal.name}`}
                    className={
                      'w-4 h-4 shrink-0 rounded-[2px] border grid place-items-center cursor-pointer transition-colors ' +
                      (cal.is_visible ? `${tone.dot} border-transparent text-bg` : 'border-border-strong bg-surface-sunken')
                    }
                  >
                    {cal.is_visible && <Check size={11} strokeWidth={3} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleCalendar(cal)}
                    className={`min-w-0 flex-1 text-left text-[13.5px] truncate cursor-pointer ${
                      cal.is_visible ? 'text-ink' : 'text-ink-faint line-through'
                    }`}
                  >
                    {cal.name}
                  </button>
                  <div className="flex items-center shrink-0 opacity-80 group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => openEdit(cal)}
                      className="p-1 text-ink-muted hover:text-ink cursor-pointer"
                      aria-label={`Edit calendar ${cal.name}`}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={isLast}
                      title={isLast ? 'Cannot delete your last calendar' : `Delete ${cal.name}`}
                      onClick={() => {
                        setDeleteError(null)
                        setDeleting(cal)
                      }}
                      className="p-1 text-ink-muted hover:text-danger disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                      aria-label={`Delete calendar ${cal.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Read-only planner layers */}
      <div className="pt-4 border-t border-rule">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span className="micro">Academic Layers</span>
          <span className="micro !text-[9.5px] text-ink-faint">Read-only</span>
        </div>
        <ul className="flex flex-col gap-1">
          {LAYER_ITEMS.map((item) => {
            const on = layers[item.key]
            return (
              <li key={item.key} className="flex items-center gap-2 py-1 px-1.5 -mx-1.5 rounded-xs hover:bg-surface-2">
                <button
                  type="button"
                  onClick={() => onToggleLayer(item.key)}
                  aria-pressed={on}
                  aria-label={`${on ? 'Hide' : 'Show'} ${item.label}`}
                  className={
                    'w-4 h-4 shrink-0 rounded-[2px] border grid place-items-center cursor-pointer transition-colors ' +
                    (on ? `${item.dotClass} border-transparent text-bg` : 'border-border-strong bg-surface-sunken')
                  }
                >
                  {on && <Check size={11} strokeWidth={3} />}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleLayer(item.key)}
                  className={`min-w-0 flex-1 text-left text-[13.5px] cursor-pointer ${
                    on ? 'text-ink-muted' : 'text-ink-faint line-through'
                  }`}
                >
                  {item.label}
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      {/* Create / Edit Calendar modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        label="CALENDAR"
        title={editing ? 'Edit calendar' : 'New calendar'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitForm()} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void submitForm(e)} className="grid gap-4">
          <FormField
            label="Name"
            placeholder="e.g. Personal, Clubs, Study"
            maxLength={60}
            autoFocus
            value={name}
            error={formError ?? undefined}
            onChange={(e) => setName(e.target.value)}
          />

          <div className="flex flex-col gap-1.5">
            <span className="micro !text-ink">Color</span>
            <div className="flex flex-wrap gap-2">
              {CALENDAR_PALETTE.map((t) => {
                const active = color === t.key
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setColor(t.key)}
                    aria-pressed={active}
                    className={
                      'h-8 px-2.5 inline-flex items-center gap-2 rounded-xs border text-[12.5px] cursor-pointer transition-colors ' +
                      (active
                        ? 'border-ink bg-surface-2 text-ink font-medium'
                        : 'border-border bg-surface-sunken text-ink-muted hover:border-border-strong')
                    }
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${t.dot}`} aria-hidden="true" />
                    {t.label}
                  </button>
                )
              })}
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-[13.5px] text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={includeInFeed}
              onChange={(e) => setIncludeInFeed(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            <span>Include in private .ics calendar feed</span>
          </label>
          <button type="submit" className="hidden" />
        </form>
      </Modal>

      {/* Delete Calendar confirmation modal */}
      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        label="DELETE CALENDAR"
        title={deleting ? `Delete "${deleting.name}"?` : 'Delete calendar'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)} disabled={deleteBusy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void confirmDelete()}
              disabled={deleteBusy}
              className="!bg-danger !border-danger !text-bg"
            >
              {deleteBusy ? 'Deleting…' : 'Delete calendar'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-[13.5px] text-ink-muted">
            Deleting this calendar permanently removes all events inside it. This cannot be undone.
          </p>
          {deleteError && <p className="text-[13px] text-danger">{deleteError}</p>}
        </div>
      </Modal>
    </div>
  )
}
