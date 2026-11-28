"""Recurring event expansion, single-occurrence edits and the .ics export (spec §3.4, §3.5).

Times repeat on the wall clock of the user's timezone: a weekly 09:00 event stays at 09:00
local time. Timed events are expanded with an aware dtstart in that zone; all-day events are
expanded on plain dates.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from dateutil import rrule as du
from django.db import transaction
from icalendar import Event as IcsEvent
from rest_framework import serializers

from common.timezone import user_tz

from .models import Calendar, Event, EventException

MAX_RANGE_DAYS = 62
MAX_OCCURRENCES = 2000

FREQS = {"DAILY": du.DAILY, "WEEKLY": du.WEEKLY, "MONTHLY": du.MONTHLY, "YEARLY": du.YEARLY}
WEEKDAYS = {
    "MO": du.MO,
    "TU": du.TU,
    "WE": du.WE,
    "TH": du.TH,
    "FR": du.FR,
    "SA": du.SA,
    "SU": du.SU,
}
RULE_ORDER = ["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "COUNT", "UNTIL"]


# --- rule parsing --------------------------------------------------------------------------


def parse_rule(value: str) -> dict[str, str]:
    """Split a normalised RRULE ("FREQ=WEEKLY;BYDAY=MO") into a dict."""
    out: dict[str, str] = {}
    for part in value.split(";"):
        if part:
            key, _, val = part.partition("=")
            out[key.upper()] = val.upper()
    return out


def join_rule(parts: dict[str, str]) -> str:
    return ";".join(f"{k}={parts[k]}" for k in RULE_ORDER if k in parts)


def _byday(value: str) -> list:
    days = []
    for token in value.split(","):
        n, wd = token[:-2], token[-2:]
        day = WEEKDAYS[wd]
        days.append(day(int(n)) if n else day)
    return days


def _until_local(raw: str, tz: ZoneInfo) -> datetime:
    """UNTIL as an aware datetime. Date-only or floating values mean local time."""
    if len(raw) == 8:  # YYYYMMDD: the whole day counts
        d = datetime.strptime(raw, "%Y%m%d").date()
        return datetime.combine(d, time(23, 59, 59), tzinfo=tz)
    if raw.endswith("Z"):
        return datetime.strptime(raw, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
    return datetime.strptime(raw, "%Y%m%dT%H%M%S").replace(tzinfo=tz)


def build_rule(event: Event, tz: ZoneInfo) -> du.rrule | None:
    """A dateutil rule for the event's series, or None for a one-off event."""
    if not event.rrule:
        return None
    parts = parse_rule(event.rrule)
    kwargs: dict[str, Any] = {"interval": int(parts.get("INTERVAL", "1"))}
    if "BYDAY" in parts:
        kwargs["byweekday"] = _byday(parts["BYDAY"])
    if "BYMONTHDAY" in parts:
        kwargs["bymonthday"] = [int(x) for x in parts["BYMONTHDAY"].split(",")]
    if "COUNT" in parts:
        kwargs["count"] = int(parts["COUNT"])

    if event.all_day:
        dtstart = datetime.combine(event.start_date, time())
        if "UNTIL" in parts:
            kwargs["until"] = _until_local(parts["UNTIL"], tz).astimezone(tz).replace(tzinfo=None)
    else:
        dtstart = event.start_at.astimezone(tz)
        if "UNTIL" in parts:
            kwargs["until"] = _until_local(parts["UNTIL"], tz)
    return du.rrule(FREQS[parts["FREQ"]], dtstart=dtstart, cache=False, **kwargs)


def _point(event: Event, value, tz: ZoneInfo) -> datetime:
    """An original start in the form the event's rule works with."""
    if event.all_day:
        return datetime.combine(value, time())
    return value.astimezone(tz)


def first_start(event: Event):
    return event.start_date if event.all_day else event.start_at


def is_occurrence(event: Event, original, tz: ZoneInfo) -> bool:
    rule = build_rule(event, tz)
    if rule is None:
        return first_start(event) == original
    point = _point(event, original, tz)
    return bool(rule.between(point, point, inc=True))


def starts_before(event: Event, original, tz: ZoneInfo) -> int:
    """How many occurrences of the series come before `original`."""
    rule = build_rule(event, tz)
    first = _point(event, first_start(event), tz)
    point = _point(event, original, tz)
    return sum(1 for d in rule.between(first, point, inc=True) if d < point)


# --- occurrences ---------------------------------------------------------------------------


@dataclass
class Occurrence:
    event: Event
    start: datetime | date
    end: datetime | date
    original_start: datetime | date
    title: str
    description: str
    location: str
    is_exception: bool = False

    def payload(self) -> dict:
        ev = self.event
        return {
            "event_id": ev.pk,
            "calendar_id": ev.calendar_id,
            "color": ev.calendar.color,
            "title": self.title,
            "description": self.description,
            "location": self.location,
            "all_day": ev.all_day,
            "start": fmt(self.start),
            "end": fmt(self.end),
            "original_start": fmt(self.original_start),
            "recurring": bool(ev.rrule),
            "is_exception": self.is_exception,
            "reminders": list(ev.reminders or []),
        }


def fmt(value: datetime | date) -> str:
    if isinstance(value, datetime):
        return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    return value.isoformat()


def duration(event: Event) -> timedelta:
    if event.all_day:
        return event.end_date - event.start_date
    return event.end_at - event.start_at


def _exception_occurrence(exc: EventException, event: Event) -> Occurrence:
    dur = duration(event)
    if event.all_day:
        original = exc.original_start_date
        start = exc.start_date or original
        end = exc.end_date or (start + dur)
    else:
        original = exc.original_start_at
        start = exc.start_at or original
        end = exc.end_at or (start + dur)
    return Occurrence(
        event=event,
        start=start,
        end=end,
        original_start=original,
        title=exc.title if exc.title is not None else event.title,
        description=exc.description if exc.description is not None else event.description,
        location=exc.location if exc.location is not None else event.location,
        is_exception=True,
    )


def _overlaps(event: Event, start, end, first_day: date, last_exclusive: date, tz) -> bool:
    if event.all_day:
        return start < last_exclusive and end > first_day
    lo = datetime.combine(first_day, time(), tzinfo=tz)
    hi = datetime.combine(last_exclusive, time(), tzinfo=tz)
    return start < hi and end > lo


def _sort_key(value, tz: ZoneInfo) -> datetime:
    if isinstance(value, datetime):
        return value.astimezone(UTC)
    return datetime.combine(value, time(), tzinfo=tz).astimezone(UTC)


def expand(events, first_day: date, last_exclusive: date, tz: ZoneInfo) -> list[Occurrence]:
    """Every occurrence overlapping [first_day, last_exclusive) in the user's timezone."""
    out: list[Occurrence] = []
    for event in events:
        dur = duration(event)
        exceptions = list(event.exceptions.all())
        replaced = {
            (e.original_start_date if event.all_day else e.original_start_at) for e in exceptions
        }

        rule = build_rule(event, tz)
        if rule is None:
            starts = [first_start(event)]
        else:
            if event.all_day:
                lo = datetime.combine(first_day, time()) - dur
                hi = datetime.combine(last_exclusive, time())
            else:
                lo = datetime.combine(first_day, time(), tzinfo=tz) - dur
                hi = datetime.combine(last_exclusive, time(), tzinfo=tz)
            starts = [d for d in rule.between(lo, hi, inc=True) if d < hi]
            if event.all_day:
                starts = [d.date() for d in starts]

        for start in starts[:MAX_OCCURRENCES]:
            if start in replaced:
                continue
            end = start + dur
            if _overlaps(event, start, end, first_day, last_exclusive, tz):
                out.append(
                    Occurrence(
                        event, start, end, start, event.title, event.description, event.location
                    )
                )

        for exc in exceptions:
            if exc.cancelled:
                continue
            occ = _exception_occurrence(exc, event)
            if not is_occurrence(event, occ.original_start, tz):
                continue  # left over from an older version of the series
            if _overlaps(event, occ.start, occ.end, first_day, last_exclusive, tz):
                out.append(occ)

    out.sort(key=lambda o: (_sort_key(o.start, tz), o.event.pk))
    return out[:MAX_OCCURRENCES]


def occurrences_for(user, first_day: date, last_exclusive: date, include_hidden: bool) -> list:
    if last_exclusive <= first_day:
        raise serializers.ValidationError({"to": ["Must be after from."]})
    if (last_exclusive - first_day).days > MAX_RANGE_DAYS:
        raise serializers.ValidationError(
            {"to": [f"The range can be at most {MAX_RANGE_DAYS} days."]}
        )
    calendars = Calendar.objects.filter(user=user)
    if not include_hidden:
        calendars = calendars.filter(is_visible=True)
    events = (
        Event.objects.filter(calendar__in=calendars)
        .select_related("calendar")
        .prefetch_related("exceptions")
    )
    return [o.payload() for o in expand(events, first_day, last_exclusive, user_tz(user))]


# --- editing one occurrence ----------------------------------------------------------------

EVENT_FIELDS = {
    "calendar",
    "title",
    "description",
    "location",
    "all_day",
    "start_at",
    "end_at",
    "start_date",
    "end_date",
    "rrule",
    "reminders",
}
THIS_FIELDS = {"title", "description", "location", "start_at", "end_at", "start_date", "end_date"}


def validate_scope(raw: Any) -> str:
    if raw not in ("this", "following", "all"):
        raise serializers.ValidationError({"scope": ["Use this, following or all."]})
    return raw


def parse_original(event: Event, raw: Any, tz: ZoneInfo):
    """Read `original_start` and check it is a real occurrence of the series."""
    if not isinstance(raw, str) or not raw:
        raise serializers.ValidationError({"original_start": ["This field is required."]})
    try:
        if event.all_day:
            value = date.fromisoformat(raw[:10])
        else:
            value = datetime.fromisoformat(raw)
            if value.tzinfo is None:
                value = value.replace(tzinfo=tz)
            value = value.astimezone(UTC)
    except ValueError as err:
        raise serializers.ValidationError({"original_start": ["Not a valid date/time."]}) from err
    if not is_occurrence(event, value, tz):
        raise serializers.ValidationError(
            {"original_start": ["This is not an occurrence of the event."]}
        )
    return value


def _check_changes(changes: Any, allowed: set[str]) -> dict:
    if not isinstance(changes, dict):
        raise serializers.ValidationError({"changes": ["Must be an object."]})
    unknown = set(changes) - allowed
    if unknown:
        raise serializers.ValidationError(
            {"changes": [f"Can't change {', '.join(sorted(unknown))} for one occurrence."]}
        )
    return changes


def _event_serializer(*args, **kwargs):
    from .serializers import EventSerializer  # avoid an import cycle

    return EventSerializer(*args, **kwargs)


def _wire(value):
    return value.isoformat() if isinstance(value, (date, datetime)) else value


def _as_date(value, field: str) -> date:
    try:
        return serializers.DateField().to_internal_value(value)
    except serializers.ValidationError as err:
        raise serializers.ValidationError({field: err.detail}) from err


def _as_datetime(value, field: str) -> datetime:
    try:
        return serializers.DateTimeField().to_internal_value(value)
    except serializers.ValidationError as err:
        raise serializers.ValidationError({field: err.detail}) from err


def edit_this(event: Event, original, changes: Any) -> dict:
    """Change one occurrence only (writes an EventException)."""
    changes = _check_changes(changes, THIS_FIELDS)
    if event.all_day and {"start_at", "end_at"} & set(changes):
        raise serializers.ValidationError({"changes": ["Use start_date/end_date for all-day."]})
    if not event.all_day and {"start_date", "end_date"} & set(changes):
        raise serializers.ValidationError({"changes": ["Use start_at/end_at for timed events."]})

    key = {"original_start_date": original} if event.all_day else {"original_start_at": original}
    exc = EventException.objects.filter(event=event, **key).first()
    if exc is None:
        exc = EventException(event=event, **key)
    if "title" in changes:
        title = str(changes["title"] or "").strip()
        if not title:
            raise serializers.ValidationError({"title": ["Title cannot be blank."]})
        exc.title = title[:200]
    if "description" in changes:
        exc.description = str(changes["description"] or "")
    if "location" in changes:
        exc.location = str(changes["location"] or "")[:200]

    current = _exception_occurrence(exc, event)
    dur = current.end - current.start
    start, end = current.start, current.end
    # Only pin times when they change, so a title-only edit still follows series moves.
    if not ({"start_at", "end_at", "start_date", "end_date"} & set(changes)):
        pass
    elif event.all_day:
        if "start_date" in changes:
            start = _as_date(changes["start_date"], "start_date")
            end = start + dur
        if "end_date" in changes:
            end = _as_date(changes["end_date"], "end_date")
        if end <= start:
            raise serializers.ValidationError({"end_date": ["End date must be after start date."]})
        exc.start_date, exc.end_date = start, end
    else:
        if "start_at" in changes:
            start = _as_datetime(changes["start_at"], "start_at")
            end = start + dur
        if "end_at" in changes:
            end = _as_datetime(changes["end_at"], "end_at")
        if end <= start:
            raise serializers.ValidationError({"end_at": ["End time must be after start time."]})
        exc.start_at, exc.end_at = start, end
    exc.cancelled = False
    exc.save()
    return _exception_occurrence(exc, event).payload()


def _series_changes(event: Event, original, changes: dict, tz: ZoneInfo) -> dict:
    """Turn the edited occurrence's new times into series times (same shift for all)."""
    changes = dict(changes)
    first = first_start(event)
    switching = "all_day" in changes and bool(changes["all_day"]) != event.all_day
    occ_day = original if event.all_day else original.astimezone(tz).date()
    first_day = first if event.all_day else first.astimezone(tz).date()

    if switching and changes["all_day"]:
        new_start = _as_date(changes.get("start_date"), "start_date")
        new_end = _as_date(changes.get("end_date"), "end_date")
        changes["start_date"] = first_day + (new_start - occ_day)
        changes["end_date"] = changes["start_date"] + (new_end - new_start)
        return changes
    if switching:
        new_start = _as_datetime(changes.get("start_at"), "start_at")
        new_end = _as_datetime(changes.get("end_at"), "end_at")
        local = new_start.astimezone(tz)
        day = first_day + (local.date() - occ_day)
        changes["start_at"] = datetime.combine(day, local.time(), tzinfo=tz)
        changes["end_at"] = changes["start_at"] + (new_end - new_start)
        return changes

    dur = duration(event)
    if event.all_day:
        if "start_date" in changes:
            new_start = _as_date(changes["start_date"], "start_date")
            new_end = (
                _as_date(changes["end_date"], "end_date")
                if "end_date" in changes
                else new_start + dur
            )
            changes["start_date"] = first + (new_start - original)
            changes["end_date"] = changes["start_date"] + (new_end - new_start)
        elif "end_date" in changes:
            changes["end_date"] = first + (_as_date(changes["end_date"], "end_date") - original)
    else:
        if "start_at" in changes:
            new_start = _as_datetime(changes["start_at"], "start_at")
            new_end = (
                _as_datetime(changes["end_at"], "end_at")
                if "end_at" in changes
                else new_start + dur
            )
            # Shift on the local wall clock so zones with DST keep their local time.
            shift = new_start.astimezone(tz).replace(tzinfo=None) - original.astimezone(tz).replace(
                tzinfo=None
            )
            local_first = first.astimezone(tz).replace(tzinfo=None) + shift
            changes["start_at"] = local_first.replace(tzinfo=tz)
            changes["end_at"] = changes["start_at"] + (new_end - new_start)
        elif "end_at" in changes:
            changes["end_at"] = first + (_as_datetime(changes["end_at"], "end_at") - original)
    return changes


def edit_all(event: Event, original, changes: Any, tz: ZoneInfo, context) -> dict:
    """Change the whole series. Moving one occurrence moves all of them by the same amount."""
    changes = _check_changes(changes, EVENT_FIELDS)
    switching = "all_day" in changes and bool(changes["all_day"]) != event.all_day
    before = first_start(event)
    data = _series_changes(event, original, changes, tz)
    s = _event_serializer(
        event, data={k: _wire(v) for k, v in data.items()}, partial=True, context=context
    )
    s.is_valid(raise_exception=True)
    with transaction.atomic():
        s.save()
        event.refresh_from_db()
        if switching:
            event.exceptions.all().delete()
        else:
            delta = first_start(event) - before
            if delta:
                for exc in event.exceptions.all():
                    if event.all_day:
                        exc.original_start_date += delta
                    else:
                        exc.original_start_at += delta
                    exc.save()
    return _event_serializer(event, context=context).data


def _split(event: Event, original, tz: ZoneInfo) -> dict[str, str]:
    """End the series just before `original`; return the rule parts for the remainder."""
    parts = parse_rule(event.rrule)
    rest = dict(parts)
    if "COUNT" in parts:
        before = starts_before(event, original, tz)
        rest["COUNT"] = str(max(int(parts["COUNT"]) - before, 1))
        parts.pop("COUNT")
    if event.all_day:
        parts["UNTIL"] = (original - timedelta(days=1)).strftime("%Y%m%d")
    else:
        parts["UNTIL"] = (
            (original - timedelta(seconds=1)).astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
        )
    event.rrule = join_rule(parts)
    event.save(update_fields=["rrule", "updated_at"])
    key = "original_start_date__gte" if event.all_day else "original_start_at__gte"
    event.exceptions.filter(**{key: original}).delete()
    return rest


def edit_following(event: Event, original, changes: Any, tz: ZoneInfo, context) -> dict:
    """Split the series: the old one ends before this occurrence, a new one starts here."""
    if original == first_start(event):
        return edit_all(event, original, changes, tz, context)
    changes = _check_changes(changes, EVENT_FIELDS)
    dur = duration(event)
    data: dict[str, Any] = {
        "calendar": event.calendar_id,
        "title": event.title,
        "description": event.description,
        "location": event.location,
        "all_day": event.all_day,
        "reminders": list(event.reminders or []),
    }
    if event.all_day:
        data.update(start_date=original, end_date=original + dur, start_at=None, end_at=None)
    else:
        data.update(start_at=original, end_at=original + dur, start_date=None, end_date=None)

    with transaction.atomic():
        rest = _split(event, original, tz)
        data["rrule"] = join_rule(rest)
        data.update(changes)
        if "all_day" in changes and bool(changes["all_day"]) != event.all_day:
            for k in ("start_at", "end_at") if changes["all_day"] else ("start_date", "end_date"):
                data[k] = None
        s = _event_serializer(data={k: _wire(v) for k, v in data.items()}, context=context)
        s.is_valid(raise_exception=True)
        new = s.save()
    return _event_serializer(new, context=context).data


def delete_occurrence(event: Event, original, scope: str, tz: ZoneInfo) -> None:
    with transaction.atomic():
        whole = (
            not event.rrule
            or scope == "all"
            or (scope == "following" and original == first_start(event))
        )
        if whole:
            event.delete()
        elif scope == "following":
            _split(event, original, tz)
        else:
            key = (
                {"original_start_date": original}
                if event.all_day
                else {"original_start_at": original}
            )
            EventException.objects.update_or_create(
                event=event, **key, defaults={"cancelled": True}
            )


# --- .ics export ---------------------------------------------------------------------------


def ics_components(user, domain: str) -> list[IcsEvent]:
    """Personal events for the private feed: series with RRULE/EXDATE, changed ones apart."""
    tz = user_tz(user)
    out: list[IcsEvent] = []
    events = (
        Event.objects.filter(calendar__user=user, calendar__include_in_feed=True)
        .select_related("calendar")
        .prefetch_related("exceptions")
    )
    for event in events:
        uid = f"event-{event.pk}@{domain}"
        ev = _ics_event(uid, event.title, event.description, event.location, event.updated_at)
        if event.all_day:
            ev.add("dtstart", event.start_date)
            ev.add("dtend", event.end_date)
        else:
            ev.add("dtstart", event.start_at.astimezone(tz))
            ev.add("dtend", event.end_at.astimezone(tz))
        exceptions = list(event.exceptions.all()) if event.rrule else []
        if event.rrule:
            ev.add("rrule", _ics_rule(event, tz))
            cancelled = [
                e.original_start_date if event.all_day else e.original_start_at.astimezone(tz)
                for e in exceptions
                if e.cancelled
            ]
            if cancelled:
                ev.add("exdate", cancelled)
        out.append(ev)

        for exc in exceptions:
            if exc.cancelled:
                continue
            occ = _exception_occurrence(exc, event)
            moved = _ics_event(uid, occ.title, occ.description, occ.location, exc.updated_at)
            if event.all_day:
                moved.add("recurrence-id", occ.original_start)
                moved.add("dtstart", occ.start)
                moved.add("dtend", occ.end)
            else:
                moved.add("recurrence-id", occ.original_start.astimezone(tz))
                moved.add("dtstart", occ.start.astimezone(tz))
                moved.add("dtend", occ.end.astimezone(tz))
            out.append(moved)
    return out


def _ics_event(uid: str, title: str, description: str, location: str, stamp) -> IcsEvent:
    ev = IcsEvent()
    ev.add("uid", uid)
    ev.add("summary", title)
    ev.add("dtstamp", stamp)
    if description:
        ev.add("description", description)
    if location:
        ev.add("location", location)
    return ev


def _ics_rule(event: Event, tz: ZoneInfo) -> dict:
    parts = parse_rule(event.rrule)
    rule: dict[str, Any] = {"freq": parts["FREQ"].lower()}
    if "INTERVAL" in parts:
        rule["interval"] = int(parts["INTERVAL"])
    if "BYDAY" in parts:
        rule["byday"] = parts["BYDAY"].split(",")
    if "BYMONTHDAY" in parts:
        rule["bymonthday"] = [int(x) for x in parts["BYMONTHDAY"].split(",")]
    if "COUNT" in parts:
        rule["count"] = int(parts["COUNT"])
    if "UNTIL" in parts:
        until = _until_local(parts["UNTIL"], tz)
        rule["until"] = until.astimezone(tz).date() if event.all_day else until.astimezone(UTC)
    return rule
