"""Business logic for calendars and events (spec §3.1–§3.3)."""

import re
from datetime import UTC, datetime
from typing import Any

from dateutil.rrule import rrulestr
from django.db import IntegrityError, transaction

from .models import Calendar

DEFAULT_CALENDAR_NAME = "Personal"
DEFAULT_CALENDAR_COLOR = "teal"

MAX_RRULE_LENGTH = 500
ALLOWED_RRULE_KEYS = ("FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "COUNT", "UNTIL")
ALLOWED_RRULE_KEY_SET = frozenset(ALLOWED_RRULE_KEYS)
ALLOWED_FREQS = frozenset({"DAILY", "WEEKLY", "MONTHLY", "YEARLY"})
_BYDAY_TOKEN_RE = re.compile(r"^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$")

MAX_REMINDERS = 5
MAX_REMINDER_MINUTES = 40320


class LastCalendarError(Exception):
    """Raised when attempting to delete the user's only remaining calendar."""


def ensure_default_calendar(user) -> Calendar:
    """Create the user's default "Personal" calendar on first access (idempotent)."""
    existing = Calendar.objects.filter(user=user).order_by("sort_order", "id").first()
    if existing is not None:
        return existing
    try:
        with transaction.atomic():
            return Calendar.objects.create(
                user=user,
                name=DEFAULT_CALENDAR_NAME,
                color=DEFAULT_CALENDAR_COLOR,
                sort_order=0,
            )
    except IntegrityError:
        return Calendar.objects.filter(user=user).order_by("sort_order", "id").first()


def delete_calendar(calendar: Calendar) -> None:
    """Delete a calendar unless it is the user's last remaining one."""
    with transaction.atomic():
        cal_ids = list(
            Calendar.objects.select_for_update()
            .filter(user_id=calendar.user_id)
            .values_list("id", flat=True)
        )
        if len(cal_ids) <= 1 and calendar.id in cal_ids:
            raise LastCalendarError("Cannot delete the last calendar.")
        calendar.delete()


def validate_rrule(value: str) -> str:
    """Validate and normalise an RFC 5545 RRULE within the §3.2 subset.

    Allowed keys: FREQ (DAILY|WEEKLY|MONTHLY|YEARLY), INTERVAL, BYDAY,
    BYMONTHDAY, COUNT, UNTIL. COUNT and UNTIL cannot both be present.
    Returns the normalised string with upper-case keys and no ``RRULE:`` prefix.
    Raises ValueError on any invalid input.
    """
    if not isinstance(value, str):
        raise ValueError("Recurrence rule must be a string.")

    raw = value.strip()
    if not raw:
        return ""

    if "\n" in raw or "\r" in raw:
        raise ValueError("Recurrence rule must be a single line.")

    if raw.upper().startswith("RRULE:"):
        raw = raw[6:].strip()
        if not raw:
            raise ValueError("Recurrence rule cannot be empty.")

    parts: dict[str, str] = {}
    for segment in raw.split(";"):
        if not segment.strip():
            raise ValueError("Recurrence rule contains an empty clause.")
        key, sep, val = segment.partition("=")
        if not sep:
            raise ValueError(f"Malformed recurrence clause: {segment!r}.")
        key = key.strip().upper()
        val = val.strip().upper()
        if not key or not val:
            raise ValueError(f"Malformed recurrence clause: {segment!r}.")
        if key not in ALLOWED_RRULE_KEY_SET:
            raise ValueError(f"Unsupported recurrence rule key: {key}.")
        if key in parts:
            raise ValueError(f"Duplicate recurrence rule key: {key}.")
        parts[key] = val

    freq = parts.get("FREQ")
    if freq not in ALLOWED_FREQS:
        raise ValueError("FREQ must be one of DAILY, WEEKLY, MONTHLY, YEARLY.")

    if "COUNT" in parts and "UNTIL" in parts:
        raise ValueError("COUNT and UNTIL cannot be used together.")

    if "INTERVAL" in parts:
        if not parts["INTERVAL"].isdigit() or int(parts["INTERVAL"]) < 1:
            raise ValueError("INTERVAL must be a positive integer.")

    if "COUNT" in parts:
        if not parts["COUNT"].isdigit() or int(parts["COUNT"]) < 1:
            raise ValueError("COUNT must be a positive integer.")

    if "BYDAY" in parts:
        for token in parts["BYDAY"].split(","):
            match = _BYDAY_TOKEN_RE.match(token)
            if not match:
                raise ValueError(f"Invalid BYDAY value: {token!r}.")
            ordinal = match.group(1)
            if ordinal is not None:
                if freq not in {"MONTHLY", "YEARLY"}:
                    raise ValueError("Ordinal BYDAY is only allowed with MONTHLY or YEARLY.")
                if int(ordinal) == 0:
                    raise ValueError("BYDAY ordinal cannot be zero.")

    normalised = ";".join(f"{k}={parts[k]}" for k in ALLOWED_RRULE_KEYS if k in parts)
    if len(normalised) > MAX_RRULE_LENGTH:
        raise ValueError(f"Recurrence rule exceeds {MAX_RRULE_LENGTH} characters.")

    # Verify with dateutil using a matching aware/naive dtstart for UNTIL compatibility.
    until_val = parts.get("UNTIL", "")
    dtstart = datetime(2026, 1, 1, tzinfo=UTC) if until_val.endswith("Z") else datetime(2026, 1, 1)
    try:
        rrulestr(normalised, dtstart=dtstart)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid recurrence rule: {exc}") from exc

    return normalised


def normalize_reminders(value: Any) -> list[int]:
    """Validate and normalise event reminders (spec §3.2).

    Accepts a list of at most 5 integers in 0..40320 (minutes before start).
    Returns a sorted, de-duplicated list of ints. Raises ValueError on invalid input.
    """
    if not isinstance(value, list):
        raise ValueError("Reminders must be a list of integers.")

    if len(value) > MAX_REMINDERS:
        raise ValueError(f"At most {MAX_REMINDERS} reminders are allowed.")

    seen: set[int] = set()
    for item in value:
        if isinstance(item, bool) or not isinstance(item, int):
            raise ValueError("Each reminder must be an integer number of minutes.")
        if item < 0 or item > MAX_REMINDER_MINUTES:
            raise ValueError(f"Each reminder must be between 0 and {MAX_REMINDER_MINUTES} minutes.")
        seen.add(item)

    return sorted(seen)
