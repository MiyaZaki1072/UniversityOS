import {
  ChevronLeft,
  ChevronRight,
  Info,
  PanelLeft,
  Plus,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarSidebar } from '../components/calendar/CalendarSidebar'
import { EventDrawer } from '../components/calendar/EventDrawer'
import { MonthView } from '../components/calendar/MonthView'
import { ReadOnlyPopover } from '../components/calendar/ReadOnlyPopover'
import { ScopeModal } from '../components/calendar/ScopeModal'
import { TimeGridView, type EventTimeUpdate, type TimeSlotSelection } from '../components/calendar/TimeGridView'
import { Button } from '../components/ui/Button'
import { Drawer } from '../components/ui/Overlay'
import { ErrorNotice, PageHeader, RecordCard, SkeletonRows } from '../components/ui/Panels'
import { DATA_MODE } from '../lib/api'
import {
  createCalendar,
  deleteCalendar,
  listCalendars,
  listOccurrences,
  notifyCalendarChanged,
  patchOccurrence,
  updateCalendar,
  updateEvent,
} from '../lib/calendarApi'
import {
  loadLayerVisibility,
  saveLayerVisibility,
  type Calendar,
  type CalendarCreatePayload,
  type CalendarLayerVisibility,
  type CalendarOccurrence,
  type CalendarUpdatePayload,
  type CalendarViewMode,
  type OccurrenceScope,
  type ReadOnlyLayerKey,
} from '../lib/calendarTypes'
import {
  buildReadOnlyItems,
  computeVisibleRange,
  formatMinuteMark,
  occurrenceToDraft,
  stepAnchor,
  type EventDraft,
  type ReadOnlyCalendarItem,
} from '../lib/calendarUtils'
import { todayKey } from '../lib/localDb'
import { useAppData } from '../lib/store'

const HAS_CALENDAR_API = DATA_MODE === 'server' || DATA_MODE === 'api'

function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false,
  )
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    const onChange = (e: MediaQueryListEvent) => setNarrow(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return narrow
}

function useMinuteNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

export function CalendarPage() {
  const { db, data } = useAppData()
  const isNarrow = useIsNarrow()
  const now = useMinuteNow()
  const today = todayKey(now)

  const [view, setView] = useState<CalendarViewMode>('week')
  const [anchorDate, setAnchorDate] = useState<string>(() => (DATA_MODE === 'sample' && data?.date ? data.date : todayKey()))
  const [sidebarOpenDesktop, setSidebarOpenDesktop] = useState(true)
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false)

  const [layers, setLayers] = useState<CalendarLayerVisibility>(loadLayerVisibility)

  // Server calendar state (derived loading avoids synchronous setState inside effects)
  const [reloadSeq, setReloadSeq] = useState(0)
  const [calState, setCalState] = useState<{ seq: number; items: Calendar[]; error: string | null }>({
    seq: -1,
    items: [],
    error: null,
  })
  const [occState, setOccState] = useState<{ key: string; items: CalendarOccurrence[]; error: string | null }>({
    key: '',
    items: [],
    error: null,
  })
  const [actionError, setActionError] = useState<string | null>(null)

  // Overlays
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [eventDraft, setEventDraft] = useState<EventDraft | null>(null)
  const [selectedReadOnly, setSelectedReadOnly] = useState<ReadOnlyCalendarItem | null>(null)
  const [pendingDragUpdate, setPendingDragUpdate] = useState<EventTimeUpdate | null>(null)
  const [dragSaving, setDragSaving] = useState(false)

  const range = useMemo(() => computeVisibleRange(anchorDate, view, isNarrow), [anchorDate, view, isNarrow])
  const occKey = `${range.from}|${range.toExclusive}|${reloadSeq}`
  const calendars = calState.items
  const calendarsLoading = HAS_CALENDAR_API && calState.seq !== reloadSeq
  const occurrences = occState.items
  const occLoading = HAS_CALENDAR_API && occState.key !== occKey
  const loadError = occState.error ?? calState.error

  const refetchAll = useCallback(() => {
    setReloadSeq((n) => n + 1)
  }, [])

  // Load calendars (server mode only)
  useEffect(() => {
    if (!HAS_CALENDAR_API) return
    let cancelled = false
    listCalendars()
      .then((list) => {
        if (!cancelled) setCalState({ seq: reloadSeq, items: list, error: null })
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setCalState((prev) => ({ seq: reloadSeq, items: prev.items, error: err.message || 'Could not load calendars.' }))
        }
      })
    return () => {
      cancelled = true
    }
  }, [reloadSeq])

  // Load expanded occurrences for the visible range (server mode only)
  useEffect(() => {
    if (!HAS_CALENDAR_API) return
    let cancelled = false
    listOccurrences({ from: range.from, to: range.toExclusive })
      .then((items) => {
        if (!cancelled) setOccState({ key: occKey, items, error: null })
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setOccState((prev) => ({
            key: occKey,
            items: prev.items,
            error: err.message || 'Could not load calendar events.',
          }))
        }
      })
    return () => {
      cancelled = true
    }
  }, [range.from, range.toExclusive, occKey])

  const readonlyItems = useMemo(
    () => buildReadOnlyItems(db, data, range.from, range.toInclusive, layers),
    [db, data, range.from, range.toInclusive, layers],
  )

  const defaultCalendarId = useMemo(() => {
    const visible = calendars.find((c) => c.is_visible)
    return visible?.id ?? calendars[0]?.id ?? 0
  }, [calendars])

  const toggleLayer = (key: ReadOnlyLayerKey) => {
    setLayers((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      saveLayerVisibility(next)
      return next
    })
  }

  const handleToggleCalendar = async (cal: Calendar) => {
    setActionError(null)
    // Optimistically update visibility, then refetch occurrences.
    setCalState((prev) => ({
      ...prev,
      items: prev.items.map((c) => (c.id === cal.id ? { ...c, is_visible: !c.is_visible } : c)),
    }))
    try {
      await updateCalendar(cal.id, { is_visible: !cal.is_visible })
      notifyCalendarChanged()
      refetchAll()
    } catch (err) {
      setCalState((prev) => ({
        ...prev,
        items: prev.items.map((c) => (c.id === cal.id ? { ...c, is_visible: cal.is_visible } : c)),
      }))
      setActionError((err as Error).message || 'Could not update calendar visibility.')
    }
  }

  const handleCreateCalendar = async (payload: CalendarCreatePayload) => {
    await createCalendar(payload)
    notifyCalendarChanged()
    refetchAll()
  }

  const handleUpdateCalendar = async (id: number, payload: CalendarUpdatePayload) => {
    await updateCalendar(id, payload)
    notifyCalendarChanged()
    refetchAll()
  }

  const handleDeleteCalendar = async (id: number) => {
    await deleteCalendar(id)
    notifyCalendarChanged()
    refetchAll()
  }

  const openNewEvent = (opts?: { dateKey?: string; startMin?: number; endMin?: number; allDay?: boolean }) => {
    if (!HAS_CALENDAR_API || calendars.length === 0) return
    const dateKey = opts?.dateKey ?? anchorDate
    const startMin = opts?.startMin ?? 9 * 60
    const endMin = opts?.endMin ?? Math.min(24 * 60, startMin + 60)
    const endIsMidnight = endMin >= 24 * 60
    setEventDraft({
      occurrence: null,
      title: '',
      calendarId: defaultCalendarId,
      allDay: Boolean(opts?.allDay),
      startDate: dateKey,
      endDate: dateKey,
      startTime: formatMinuteMark(startMin),
      endTime: endIsMidnight ? '23:59' : formatMinuteMark(endMin),
      location: '',
      description: '',
      reminders: [10],
    })
    setDrawerOpen(true)
  }

  const handleCreateSlot = useCallback(
    (slot: TimeSlotSelection) => {
      if (!HAS_CALENDAR_API || calendars.length === 0) return
      const endIsMidnight = slot.endMin >= 24 * 60
      setEventDraft({
        occurrence: null,
        title: '',
        calendarId: defaultCalendarId,
        allDay: false,
        startDate: slot.dateKey,
        endDate: slot.dateKey,
        startTime: formatMinuteMark(slot.startMin),
        endTime: endIsMidnight ? '23:59' : formatMinuteMark(slot.endMin),
        location: '',
        description: '',
        reminders: [10],
      })
      setDrawerOpen(true)
    },
    [calendars.length, defaultCalendarId],
  )

  const handleCreateAllDay = useCallback(
    (dateKey: string) => {
      if (!HAS_CALENDAR_API || calendars.length === 0) return
      setEventDraft({
        occurrence: null,
        title: '',
        calendarId: defaultCalendarId,
        allDay: true,
        startDate: dateKey,
        endDate: dateKey,
        startTime: '09:00',
        endTime: '10:00',
        location: '',
        description: '',
        reminders: [],
      })
      setDrawerOpen(true)
    },
    [calendars.length, defaultCalendarId],
  )

  const handleClickPersonal = useCallback((occ: CalendarOccurrence) => {
    setEventDraft(occurrenceToDraft(occ))
    setDrawerOpen(true)
  }, [])

  const handleMoveOrResize = useCallback(
    (update: EventTimeUpdate) => {
      setActionError(null)
      if (update.occurrence.recurring) {
        setPendingDragUpdate(update)
        return
      }
      setDragSaving(true)
      updateEvent(update.occurrence.event_id, {
        start_at: update.newStartIso,
        end_at: update.newEndIso,
      })
        .then(() => {
          notifyCalendarChanged()
          refetchAll()
        })
        .catch((err: Error) => {
          setActionError(err.message || 'Could not update event time.')
        })
        .finally(() => setDragSaving(false))
    },
    [refetchAll],
  )

  const handleConfirmDragScope = async (scope: OccurrenceScope) => {
    if (!pendingDragUpdate) return
    setDragSaving(true)
    setActionError(null)
    try {
      await patchOccurrence(pendingDragUpdate.occurrence.event_id, {
        original_start: pendingDragUpdate.occurrence.original_start,
        scope,
        changes: {
          start_at: pendingDragUpdate.newStartIso,
          end_at: pendingDragUpdate.newEndIso,
        },
      })
      notifyCalendarChanged()
      setPendingDragUpdate(null)
      refetchAll()
    } catch (err) {
      setPendingDragUpdate(null)
      setActionError((err as Error).message || 'Could not move recurring event.')
    } finally {
      setDragSaving(false)
    }
  }

  const sidebarContent = (
    <CalendarSidebar
      selectedDate={anchorDate}
      today={today}
      onSelectDate={(d) => {
        setAnchorDate(d)
        setSidebarOpenMobile(false)
      }}
      hasCalendarApi={HAS_CALENDAR_API}
      calendars={calendars}
      calendarsLoading={calendarsLoading}
      onToggleCalendar={(cal) => void handleToggleCalendar(cal)}
      onCreateCalendar={handleCreateCalendar}
      onUpdateCalendar={handleUpdateCalendar}
      onDeleteCalendar={handleDeleteCalendar}
      layers={layers}
      onToggleLayer={toggleLayer}
    />
  )

  const hasAnyItems = occurrences.length > 0 || readonlyItems.length > 0
  const initialLoading = HAS_CALENDAR_API && occLoading && occurrences.length === 0 && calendarsLoading

  return (
    <>
      <PageHeader
        division="Division 02 · Temporal Scheduling"
        title="Calendar"
        subtitle={<span className="tabular">{range.title}</span>}
        aside={
          HAS_CALENDAR_API ? (
            <Button
              variant="primary"
              size="md"
              icon={<Plus size={16} />}
              disabled={calendars.length === 0}
              onClick={() => openNewEvent()}
            >
              New event
            </Button>
          ) : undefined
        }
      />

      {!HAS_CALENDAR_API && (
        <div
          role="status"
          className="mb-4 px-4 py-3 border border-border-strong bg-surface-sunken rounded-sm flex items-start gap-2.5 text-[13.5px] text-ink-muted"
        >
          <Info size={16} className="shrink-0 text-accent-strong mt-0.5" aria-hidden="true" />
          <span>Connect to your LifeOS server to add your own events.</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="mb-4 px-4 py-3 border-[1.5px] border-danger bg-danger-wash rounded-xs flex items-start gap-3 text-[13.5px] text-ink"
        >
          <span className="flex-1">{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="p-0.5 text-ink-muted hover:text-ink cursor-pointer"
            aria-label="Dismiss error"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Calendar toolbar */}
      <RecordCard className="mb-4 px-3 sm:px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Sidebar toggle */}
          <Button
            variant="secondary"
            size="sm"
            icon={<PanelLeft size={15} />}
            onClick={() => {
              if (window.matchMedia('(min-width: 1024px)').matches) {
                setSidebarOpenDesktop((v) => !v)
              } else {
                setSidebarOpenMobile(true)
              }
            }}
            aria-label="Toggle calendars panel"
            title="Calendars & layers"
          >
            <span className="hidden sm:inline">Calendars</span>
          </Button>

          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setAnchorDate(today)}
            >
              Today
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<ChevronLeft size={15} />}
              aria-label="Previous period"
              onClick={() => setAnchorDate((a) => stepAnchor(a, view, isNarrow, -1))}
            />
            <Button
              variant="secondary"
              size="sm"
              icon={<ChevronRight size={15} />}
              aria-label="Next period"
              onClick={() => setAnchorDate((a) => stepAnchor(a, view, isNarrow, 1))}
            />
          </div>

          <div className="font-display text-[15px] sm:text-[16px] font-medium text-ink min-w-0 truncate">
            {range.title}
          </div>

          {(occLoading || dragSaving) && HAS_CALENDAR_API && (
            <span className="tabular text-[11px] text-ink-faint">Syncing…</span>
          )}

          {/* View switcher */}
          <div
            role="tablist"
            aria-label="Calendar view"
            className="ml-auto inline-flex items-center rounded-xs border border-border-strong bg-surface-sunken p-0.5"
          >
            {(
              [
                { id: 'month', label: 'Month' },
                { id: 'week', label: isNarrow ? '3-Day' : 'Week' },
                { id: 'day', label: 'Day' },
              ] as const
            ).map((opt) => {
              const active = view === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setView(opt.id)}
                  className={
                    'h-7 px-2.5 rounded-[2px] micro cursor-pointer transition-colors ' +
                    (active
                      ? 'bg-accent-wash text-accent-strong border border-accent'
                      : 'text-ink-muted hover:text-ink border border-transparent')
                  }
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>
      </RecordCard>

      {loadError && HAS_CALENDAR_API && (
        <div className="mb-4">
          <RecordCard>
            <ErrorNotice message={loadError} onRetry={refetchAll} />
          </RecordCard>
        </div>
      )}

      {/* Main layout: collapsible side panel + calendar surface */}
      <div className="flex items-start gap-4 min-w-0">
        {sidebarOpenDesktop && (
          <aside className="hidden lg:block w-[252px] shrink-0">
            <RecordCard className="p-4">{sidebarContent}</RecordCard>
          </aside>
        )}

        <div className="flex-1 min-w-0 flex flex-col gap-3">
          {initialLoading ? (
            <RecordCard>
              <SkeletonRows rows={6} />
            </RecordCard>
          ) : view === 'month' ? (
            <MonthView
              days={range.days}
              anchorDate={anchorDate}
              today={today}
              personal={HAS_CALENDAR_API ? occurrences : []}
              readonlyItems={readonlyItems}
              canCreate={HAS_CALENDAR_API && calendars.length > 0}
              onSelectDay={(d) => {
                setAnchorDate(d)
                setView('day')
              }}
              onCreateOnDay={(d) => openNewEvent({ dateKey: d, allDay: true })}
              onClickPersonal={handleClickPersonal}
              onClickReadOnly={setSelectedReadOnly}
            />
          ) : (
            <TimeGridView
              days={range.days}
              today={today}
              now={now}
              personal={HAS_CALENDAR_API ? occurrences : []}
              readonlyItems={readonlyItems}
              canEdit={HAS_CALENDAR_API && calendars.length > 0}
              onCreateSlot={handleCreateSlot}
              onCreateAllDay={handleCreateAllDay}
              onClickPersonal={handleClickPersonal}
              onClickReadOnly={setSelectedReadOnly}
              onMoveOrResize={handleMoveOrResize}
            />
          )}

          {!initialLoading && !occLoading && !hasAnyItems && (
            <p className="text-center text-[12.5px] text-ink-faint py-1">
              Nothing scheduled in this range.
              {HAS_CALENDAR_API && calendars.length > 0 && ' Click or drag any slot to add an event.'}
            </p>
          )}
        </div>
      </div>

      {/* Mobile collapsible sidebar drawer */}
      <Drawer
        open={sidebarOpenMobile}
        onClose={() => setSidebarOpenMobile(false)}
        title="Calendars and layers"
        side="left"
      >
        <div className="flex flex-col h-full">
          <div className="px-4 pr-12 h-12 shrink-0 border-b border-rule flex items-center bg-surface-sunken">
            <span className="micro text-accent-strong">Calendars &amp; Layers</span>
          </div>
          <div className="flex-1 overflow-y-auto p-4">{sidebarContent}</div>
        </div>
      </Drawer>

      {/* Personal event create / edit drawer */}
      {HAS_CALENDAR_API && (
        <EventDrawer
          open={drawerOpen}
          draft={eventDraft}
          calendars={calendars}
          onClose={() => setDrawerOpen(false)}
          onSaved={refetchAll}
        />
      )}

      {/* Scope prompt when moving / resizing a recurring occurrence */}
      <ScopeModal
        open={pendingDragUpdate !== null}
        mode="edit"
        eventTitle={pendingDragUpdate?.occurrence.title ?? ''}
        busy={dragSaving}
        onCancel={() => setPendingDragUpdate(null)}
        onConfirm={(scope) => void handleConfirmDragScope(scope)}
      />

      {/* Read-only academic item popover */}
      <ReadOnlyPopover item={selectedReadOnly} onClose={() => setSelectedReadOnly(null)} />
    </>
  )
}
