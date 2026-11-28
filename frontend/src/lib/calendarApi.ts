/** Typed API client for the Calendar endpoints (spec addendum §3.4). */
import { apiFetch } from './api'
import type {
  Calendar,
  CalendarCreatePayload,
  CalendarEvent,
  CalendarEventPayload,
  CalendarEventUpdatePayload,
  CalendarOccurrence,
  CalendarUpdatePayload,
  DeleteOccurrencePayload,
  PaginatedResponse,
  PatchOccurrencePayload,
} from './calendarTypes'

export const CALENDAR_CHANGED_EVENT = 'lifeos:calendar-changed'

export function notifyCalendarChanged(): void {
  window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT))
}

export async function listCalendars(): Promise<Calendar[]> {
  const res = await apiFetch<Calendar[] | PaginatedResponse<Calendar>>('/calendar/calendars/')
  return Array.isArray(res) ? res : res.results
}

export function createCalendar(payload: CalendarCreatePayload): Promise<Calendar> {
  return apiFetch<Calendar>('/calendar/calendars/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateCalendar(id: number, payload: CalendarUpdatePayload): Promise<Calendar> {
  return apiFetch<Calendar>(`/calendar/calendars/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteCalendar(id: number): Promise<void> {
  return apiFetch<void>(`/calendar/calendars/${id}/`, {
    method: 'DELETE',
  })
}

export function listEvents(params?: { calendar?: number; page?: number; page_size?: number }): Promise<PaginatedResponse<CalendarEvent>> {
  const q = new URLSearchParams()
  if (params?.calendar !== undefined) q.set('calendar', String(params.calendar))
  if (params?.page !== undefined) q.set('page', String(params.page))
  if (params?.page_size !== undefined) q.set('page_size', String(params.page_size))
  const suffix = q.toString() ? `?${q.toString()}` : ''
  return apiFetch<PaginatedResponse<CalendarEvent>>(`/calendar/events/${suffix}`)
}

export function getEvent(id: number): Promise<CalendarEvent> {
  return apiFetch<CalendarEvent>(`/calendar/events/${id}/`)
}

export function createEvent(payload: CalendarEventPayload): Promise<CalendarEvent> {
  return apiFetch<CalendarEvent>('/calendar/events/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateEvent(id: number, payload: CalendarEventUpdatePayload): Promise<CalendarEvent> {
  return apiFetch<CalendarEvent>(`/calendar/events/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteEvent(id: number): Promise<void> {
  return apiFetch<void>(`/calendar/events/${id}/`, {
    method: 'DELETE',
  })
}

export async function listOccurrences(params: {
  from: string
  to: string
  include_hidden?: boolean
}): Promise<CalendarOccurrence[]> {
  const q = new URLSearchParams({ from: params.from, to: params.to })
  if (params.include_hidden) q.set('include_hidden', 'true')
  const res = await apiFetch<CalendarOccurrence[] | PaginatedResponse<CalendarOccurrence>>(
    `/calendar/occurrences/?${q.toString()}`,
  )
  return Array.isArray(res) ? res : res.results
}

export function patchOccurrence(
  eventId: number,
  payload: PatchOccurrencePayload,
): Promise<CalendarEvent | CalendarOccurrence | void> {
  return apiFetch<CalendarEvent | CalendarOccurrence | void>(`/calendar/events/${eventId}/occurrence/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteOccurrence(eventId: number, payload: DeleteOccurrencePayload): Promise<void> {
  return apiFetch<void>(`/calendar/events/${eventId}/occurrence/`, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  })
}
