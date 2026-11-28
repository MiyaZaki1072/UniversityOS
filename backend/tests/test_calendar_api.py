from datetime import UTC, date, datetime

import pytest
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from apps.scheduling.models import Calendar, Event, EventException
from apps.scheduling.services import (
    ensure_default_calendar,
    normalize_reminders,
    validate_rrule,
)

pytestmark = pytest.mark.django_db

CALENDARS_URL = "/api/v1/calendar/calendars/"
EVENTS_URL = "/api/v1/calendar/events/"


@pytest.fixture
def user():
    return get_user_model().objects.create_user("freyr", password="correct-horse-1")


@pytest.fixture
def other():
    return get_user_model().objects.create_user("other", password="correct-horse-2")


@pytest.fixture
def client(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.fixture
def other_client(other):
    c = APIClient()
    c.force_authenticate(other)
    return c


@pytest.fixture
def personal_cal(user):
    return ensure_default_calendar(user)


@pytest.fixture
def other_cal(other):
    return ensure_default_calendar(other)


def timed_payload(calendar_id: int, **overrides) -> dict:
    data = {
        "calendar": calendar_id,
        "title": "Gym",
        "description": "Leg day",
        "location": "Campus rec",
        "all_day": False,
        "start_at": "2026-12-01T11:00:00Z",
        "end_at": "2026-12-01T12:00:00Z",
        "rrule": "",
        "reminders": [10],
    }
    data.update(overrides)
    return data


def allday_payload(calendar_id: int, **overrides) -> dict:
    data = {
        "calendar": calendar_id,
        "title": "Holiday",
        "all_day": True,
        "start_date": "2026-12-05",
        "end_date": "2026-12-06",
    }
    data.update(overrides)
    return data


# --- Authentication ----------------------------------------------------------


def test_endpoints_require_authentication(personal_cal):
    ev = Event.objects.create(
        calendar=personal_cal,
        title="Private",
        all_day=False,
        start_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
        end_at=datetime(2026, 12, 1, 11, 0, tzinfo=UTC),
    )
    anon = APIClient()
    for method, url in [
        ("get", CALENDARS_URL),
        ("post", CALENDARS_URL),
        ("get", f"{CALENDARS_URL}{personal_cal.id}/"),
        ("patch", f"{CALENDARS_URL}{personal_cal.id}/"),
        ("delete", f"{CALENDARS_URL}{personal_cal.id}/"),
        ("get", EVENTS_URL),
        ("post", EVENTS_URL),
        ("get", f"{EVENTS_URL}{ev.id}/"),
        ("patch", f"{EVENTS_URL}{ev.id}/"),
        ("delete", f"{EVENTS_URL}{ev.id}/"),
    ]:
        r = getattr(anon, method)(url, {}, format="json")
        assert r.status_code in (401, 403), f"{method.upper()} {url} returned {r.status_code}"


# --- Calendars CRUD ----------------------------------------------------------


def test_list_calendars_creates_default_once_and_is_not_paginated(client, user):
    r1 = client.get(CALENDARS_URL)
    assert r1.status_code == 200
    body = r1.json()
    assert isinstance(body, list)
    assert len(body) == 1
    assert body[0]["name"] == "Personal"
    assert body[0]["color"] == "teal"
    assert body[0]["is_visible"] is True
    assert body[0]["include_in_feed"] is True

    # Calling again is idempotent.
    r2 = client.get(CALENDARS_URL)
    assert r2.status_code == 200
    assert len(r2.json()) == 1
    assert r2.json()[0]["id"] == body[0]["id"]

    # Direct service call is also idempotent.
    c1 = ensure_default_calendar(user)
    c2 = ensure_default_calendar(user)
    assert c1.id == c2.id == body[0]["id"]
    assert Calendar.objects.filter(user=user).count() == 1


def test_default_calendar_not_recreated_after_rename(client, user):
    cal_id = client.get(CALENDARS_URL).json()[0]["id"]
    r = client.patch(f"{CALENDARS_URL}{cal_id}/", {"name": "Life"}, format="json")
    assert r.status_code == 200
    listed = client.get(CALENDARS_URL).json()
    assert [c["name"] for c in listed] == ["Life"]


def test_calendar_crud_happy_path(client, user):
    # Create first (via list) and a second calendar.
    personal_id = client.get(CALENDARS_URL).json()[0]["id"]

    r = client.post(
        CALENDARS_URL,
        {
            "name": "Work",
            "color": "amber",
            "is_visible": False,
            "include_in_feed": False,
            "sort_order": 2,
        },
        format="json",
    )
    assert r.status_code == 201
    work = r.json()
    assert work["name"] == "Work"
    assert work["color"] == "amber"
    assert work["is_visible"] is False
    assert work["include_in_feed"] is False
    assert work["sort_order"] == 2
    assert "user" not in work

    # Retrieve
    r = client.get(f"{CALENDARS_URL}{work['id']}/")
    assert r.status_code == 200
    assert r.json()["id"] == work["id"]

    # Patch
    r = client.patch(
        f"{CALENDARS_URL}{work['id']}/",
        {"name": "Studio", "is_visible": True},
        format="json",
    )
    assert r.status_code == 200
    assert r.json()["name"] == "Studio"
    assert r.json()["is_visible"] is True

    # Deleting a calendar cascades its events when another calendar exists.
    ev = Event.objects.create(
        calendar_id=work["id"],
        title="Meeting",
        all_day=False,
        start_at=datetime(2026, 12, 1, 9, 0, tzinfo=UTC),
        end_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
    )
    r = client.delete(f"{CALENDARS_URL}{work['id']}/")
    assert r.status_code == 204
    assert not Event.objects.filter(pk=ev.id).exists()
    assert Calendar.objects.filter(pk=personal_id).exists()


def test_delete_last_calendar_returns_409(client, personal_cal):
    r = client.delete(f"{CALENDARS_URL}{personal_cal.id}/")
    assert r.status_code == 409
    assert r.json() == {
        "detail": "Cannot delete the last calendar.",
        "code": "last_calendar",
        "fields": {},
    }
    assert Calendar.objects.filter(pk=personal_cal.id).exists()


def test_calendar_case_insensitive_duplicate_name_rejected(client, other_client, personal_cal):
    # Same user, different casing -> 400
    r = client.post(CALENDARS_URL, {"name": "personal"}, format="json")
    assert r.status_code == 400
    body = r.json()
    assert body["code"] == "validation_error"
    assert "name" in body["fields"]

    # Create a second calendar and try renaming it to "PERSONAL" -> 400
    work = client.post(CALENDARS_URL, {"name": "Work"}, format="json").json()
    r = client.patch(f"{CALENDARS_URL}{work['id']}/", {"name": "PERSONAL"}, format="json")
    assert r.status_code == 400
    assert "name" in r.json()["fields"]

    # Another user CAN have "Personal"
    r = other_client.post(CALENDARS_URL, {"name": "Personal"}, format="json")
    assert r.status_code == 201


def test_calendar_validation_errors(client, personal_cal):
    r = client.post(CALENDARS_URL, {"name": "   "}, format="json")
    assert r.status_code == 400
    assert "name" in r.json()["fields"]

    r = client.patch(f"{CALENDARS_URL}{personal_cal.id}/", {"color": "   "}, format="json")
    assert r.status_code == 400
    assert "color" in r.json()["fields"]


def test_calendar_ownership_isolation(client, other_cal):
    # List only returns own calendars.
    listed = client.get(CALENDARS_URL).json()
    assert all(c["id"] != other_cal.id for c in listed)

    # Retrieve, patch, delete another user's calendar -> 404.
    assert client.get(f"{CALENDARS_URL}{other_cal.id}/").status_code == 404
    r = client.patch(f"{CALENDARS_URL}{other_cal.id}/", {"name": "Hacked"}, format="json")
    assert r.status_code == 404
    assert client.delete(f"{CALENDARS_URL}{other_cal.id}/").status_code == 404


# --- Events CRUD -------------------------------------------------------------


def test_event_crud_timed_and_allday_happy_path(client, personal_cal):
    # Create timed recurring event
    r = client.post(
        EVENTS_URL,
        timed_payload(
            personal_cal.id,
            rrule="RRULE:freq=weekly;byday=mo,we",
            reminders=[30, 10, 30],
        ),
        format="json",
    )
    assert r.status_code == 201
    ev = r.json()
    assert ev["calendar"] == personal_cal.id
    assert ev["title"] == "Gym"
    assert ev["all_day"] is False
    assert ev["start_at"] == "2026-12-01T11:00:00Z"
    assert ev["end_at"] == "2026-12-01T12:00:00Z"
    assert ev["start_date"] is None
    assert ev["end_date"] is None
    assert ev["rrule"] == "FREQ=WEEKLY;BYDAY=MO,WE"
    assert ev["reminders"] == [10, 30]

    # Create all-day event
    r = client.post(EVENTS_URL, allday_payload(personal_cal.id), format="json")
    assert r.status_code == 201
    allday = r.json()
    assert allday["all_day"] is True
    assert allday["start_date"] == "2026-12-05"
    assert allday["end_date"] == "2026-12-06"
    assert allday["start_at"] is None
    assert allday["end_at"] is None

    # List is paginated
    r = client.get(EVENTS_URL)
    assert r.status_code == 200
    page = r.json()
    assert set(page.keys()) == {"count", "next", "previous", "results"}
    assert page["count"] == 2
    assert len(page["results"]) == 2

    # Retrieve
    r = client.get(f"{EVENTS_URL}{ev['id']}/")
    assert r.status_code == 200
    assert r.json()["title"] == "Gym"

    # Patch title & reminders
    r = client.patch(
        f"{EVENTS_URL}{ev['id']}/",
        {"title": "Heavy Gym", "reminders": [15, 0, 15]},
        format="json",
    )
    assert r.status_code == 200
    assert r.json()["title"] == "Heavy Gym"
    assert r.json()["reminders"] == [0, 15]
    assert r.json()["rrule"] == "FREQ=WEEKLY;BYDAY=MO,WE"

    # Patch converting timed -> all-day clears start_at/end_at cleanly
    r = client.patch(
        f"{EVENTS_URL}{ev['id']}/",
        {"all_day": True, "start_date": "2026-12-02", "end_date": "2026-12-03"},
        format="json",
    )
    assert r.status_code == 200
    assert r.json()["all_day"] is True
    assert r.json()["start_at"] is None
    assert r.json()["end_at"] is None
    assert r.json()["start_date"] == "2026-12-02"
    assert r.json()["end_date"] == "2026-12-03"

    # Delete
    r = client.delete(f"{EVENTS_URL}{ev['id']}/")
    assert r.status_code == 204
    assert not Event.objects.filter(pk=ev["id"]).exists()


def test_event_list_calendar_filter_and_pagination(client, user, personal_cal, other_cal):
    work_cal = Calendar.objects.create(user=user, name="Work", color="amber")
    for i in range(3):
        Event.objects.create(
            calendar=personal_cal,
            title=f"P{i}",
            all_day=True,
            start_date=date(2026, 12, 1 + i),
            end_date=date(2026, 12, 2 + i),
        )
    Event.objects.create(
        calendar=work_cal,
        title="W1",
        all_day=True,
        start_date=date(2026, 12, 10),
        end_date=date(2026, 12, 11),
    )
    Event.objects.create(
        calendar=other_cal,
        title="Other",
        all_day=True,
        start_date=date(2026, 12, 10),
        end_date=date(2026, 12, 11),
    )

    r = client.get(f"{EVENTS_URL}?calendar={work_cal.id}")
    assert r.status_code == 200
    assert [e["title"] for e in r.json()["results"]] == ["W1"]

    # Filtering by another user's calendar returns empty results.
    r = client.get(f"{EVENTS_URL}?calendar={other_cal.id}")
    assert r.status_code == 200
    assert r.json()["count"] == 0
    assert r.json()["results"] == []

    # Non-integer calendar filter -> 400
    r = client.get(f"{EVENTS_URL}?calendar=abc")
    assert r.status_code == 400
    assert "calendar" in r.json()["fields"]

    # Pagination page_size
    r = client.get(f"{EVENTS_URL}?page_size=2")
    assert r.status_code == 200
    assert r.json()["count"] == 4
    assert len(r.json()["results"]) == 2
    assert r.json()["next"] is not None


def test_event_ownership_and_cross_user_calendar_rejected(client, personal_cal, other_cal):
    other_ev = Event.objects.create(
        calendar=other_cal,
        title="Secret",
        all_day=False,
        start_at=datetime(2026, 12, 1, 9, 0, tzinfo=UTC),
        end_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
    )

    # Other user's event -> 404
    assert client.get(f"{EVENTS_URL}{other_ev.id}/").status_code == 404
    r = client.patch(f"{EVENTS_URL}{other_ev.id}/", {"title": "Nope"}, format="json")
    assert r.status_code == 404
    assert client.delete(f"{EVENTS_URL}{other_ev.id}/").status_code == 404

    # Pointing new event at another user's calendar -> 400
    r = client.post(EVENTS_URL, timed_payload(other_cal.id), format="json")
    assert r.status_code == 400
    assert "calendar" in r.json()["fields"]

    # Pointing existing event at another user's calendar via PATCH -> 400
    own_ev = client.post(EVENTS_URL, timed_payload(personal_cal.id), format="json").json()
    r = client.patch(f"{EVENTS_URL}{own_ev['id']}/", {"calendar": other_cal.id}, format="json")
    assert r.status_code == 400
    assert "calendar" in r.json()["fields"]


@pytest.mark.parametrize(
    "overrides,expected_field",
    [
        ({"end_at": None}, "end_at"),
        ({"start_at": None}, "start_at"),
        ({"end_at": "2026-12-01T11:00:00Z"}, "end_at"),
        ({"end_at": "2026-12-01T10:00:00Z"}, "end_at"),
        ({"start_date": "2026-12-01"}, "start_date"),
        (
            {
                "all_day": True,
                "start_at": None,
                "end_at": None,
                "start_date": "2026-12-01",
                "end_date": "2026-12-01",
            },
            "end_date",
        ),
        (
            {
                "all_day": True,
                "start_at": None,
                "end_at": None,
                "start_date": "2026-12-05",
                "end_date": "2026-12-04",
            },
            "end_date",
        ),
        ({"all_day": True, "start_date": "2026-12-05", "end_date": "2026-12-06"}, "start_at"),
        ({"title": "   "}, "title"),
    ],
)
def test_event_api_validation_errors(client, personal_cal, overrides, expected_field):
    r = client.post(EVENTS_URL, timed_payload(personal_cal.id, **overrides), format="json")
    assert r.status_code == 400
    body = r.json()
    assert body["code"] == "validation_error"
    assert expected_field in body["fields"]


# --- RRULE validation --------------------------------------------------------


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("", ""),
        ("   ", ""),
        ("FREQ=WEEKLY;BYDAY=MO,WE", "FREQ=WEEKLY;BYDAY=MO,WE"),
        ("RRULE:freq=weekly;byday=mo,we", "FREQ=WEEKLY;BYDAY=MO,WE"),
        ("FREQ=MONTHLY;BYDAY=2TU", "FREQ=MONTHLY;BYDAY=2TU"),
        ("FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYDAY=-1FR"),
        ("FREQ=MONTHLY;BYMONTHDAY=15", "FREQ=MONTHLY;BYMONTHDAY=15"),
        ("FREQ=DAILY;INTERVAL=2;COUNT=10", "FREQ=DAILY;INTERVAL=2;COUNT=10"),
        ("FREQ=YEARLY;UNTIL=20301231T235959Z", "FREQ=YEARLY;UNTIL=20301231T235959Z"),
        ("FREQ=DAILY;UNTIL=20261231", "FREQ=DAILY;UNTIL=20261231"),
    ],
)
def test_validate_rrule_accepts_subset(raw, expected):
    assert validate_rrule(raw) == expected


@pytest.mark.parametrize(
    "bad",
    [
        "FREQ=HOURLY",
        "FREQ=MINUTELY",
        "FREQ=WEEKLY;BYSETPOS=1",
        "FREQ=WEEKLY;WKST=SU",
        "FREQ=YEARLY;BYMONTH=6",
        "FREQ=DAILY;COUNT=5;UNTIL=20261231",
        "FREQ=DAILY;COUNT=5;UNTIL=20261231T000000Z",
        "FREQ=DAILY;INTERVAL=0",
        "FREQ=DAILY;COUNT=0",
        "FREQ=WEEKLY;BYDAY=2MO",
        "FREQ=WEEKLY;BYDAY=XX",
        "BYDAY=MO",
        "RRULE:",
        "FREQ=DAILY;FREQ=WEEKLY",
        "FREQ=DAILY\nEXDATE:20261202T000000Z",
        "NOT_A_RULE",
    ],
)
def test_validate_rrule_rejects_invalid(bad):
    with pytest.raises(ValueError):
        validate_rrule(bad)


def test_event_api_rejects_bad_rrule(client, personal_cal):
    for bad in ("FREQ=HOURLY", "FREQ=WEEKLY;BYSETPOS=1", "FREQ=DAILY;COUNT=3;UNTIL=20261231"):
        r = client.post(EVENTS_URL, timed_payload(personal_cal.id, rrule=bad), format="json")
        assert r.status_code == 400
        assert "rrule" in r.json()["fields"]


# --- Reminders normalisation -------------------------------------------------


@pytest.mark.parametrize(
    "raw,expected",
    [
        ([], []),
        ([0], [0]),
        ([40320], [40320]),
        ([30, 10, 30, 5], [5, 10, 30]),
        ([0, 5, 10, 15, 60], [0, 5, 10, 15, 60]),
    ],
)
def test_normalize_reminders_valid(raw, expected):
    assert normalize_reminders(raw) == expected


@pytest.mark.parametrize(
    "bad",
    [
        [-1],
        [40321],
        [1, 2, 3, 4, 5, 6],
        [True],
        ["10"],
        [10.5],
        "10",
        None,
    ],
)
def test_normalize_reminders_invalid(bad):
    with pytest.raises(ValueError):
        normalize_reminders(bad)


def test_event_api_rejects_bad_reminders(client, personal_cal):
    for bad in ([-1], [40321], [1, 2, 3, 4, 5, 6], [True]):
        r = client.post(EVENTS_URL, timed_payload(personal_cal.id, reminders=bad), format="json")
        assert r.status_code == 400
        assert "reminders" in r.json()["fields"]


# --- Database constraints ----------------------------------------------------


def test_db_constraint_calendar_name_ci_unique(user, personal_cal):
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Calendar.objects.create(user=user, name="PERSONAL")


def test_db_constraint_timed_event_without_end(personal_cal):
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Event.objects.create(
                calendar=personal_cal,
                title="Missing end",
                all_day=False,
                start_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
                end_at=None,
            )


def test_db_constraint_timed_event_end_before_or_equal_start(personal_cal):
    t = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    for end_at in (t, datetime(2026, 12, 1, 9, 0, tzinfo=UTC)):
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                Event.objects.create(
                    calendar=personal_cal,
                    title="Bad timed range",
                    all_day=False,
                    start_at=t,
                    end_at=end_at,
                )


def test_db_constraint_all_day_end_date_equal_or_before_start_date(personal_cal):
    for end_date in (date(2026, 12, 5), date(2026, 12, 4)):
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                Event.objects.create(
                    calendar=personal_cal,
                    title="Bad all-day range",
                    all_day=True,
                    start_date=date(2026, 12, 5),
                    end_date=end_date,
                )


def test_db_constraint_mixed_timed_and_all_day_fields(personal_cal):
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Event.objects.create(
                calendar=personal_cal,
                title="Mixed fields",
                all_day=False,
                start_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
                end_at=datetime(2026, 12, 1, 11, 0, tzinfo=UTC),
                start_date=date(2026, 12, 1),
            )


def test_db_constraints_event_exception(personal_cal):
    t1 = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    t2 = datetime(2026, 12, 1, 11, 0, tzinfo=UTC)
    ev = Event.objects.create(
        calendar=personal_cal,
        title="Series",
        all_day=False,
        start_at=t1,
        end_at=t2,
        rrule="FREQ=DAILY;COUNT=5",
    )

    # Neither original_start set -> rejected
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            EventException.objects.create(event=ev, cancelled=True)

    # Both original_start_at and original_start_date set -> rejected
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            EventException.objects.create(
                event=ev,
                original_start_at=t1,
                original_start_date=date(2026, 12, 1),
                cancelled=True,
            )

    # Duplicate (event, original_start_at) -> rejected
    EventException.objects.create(event=ev, original_start_at=t1, cancelled=True)
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            EventException.objects.create(event=ev, original_start_at=t1, title="Dup")

    # Duplicate (event, original_start_date) -> rejected
    EventException.objects.create(event=ev, original_start_date=date(2026, 12, 2), cancelled=True)
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            EventException.objects.create(
                event=ev, original_start_date=date(2026, 12, 2), title="Dup"
            )


# --- OpenAPI schema smoke test -----------------------------------------------


def test_openapi_schema_includes_calendar_paths(client):
    r = client.get("/api/schema/")
    assert r.status_code == 200
    body = r.content.decode("utf-8")
    assert "/api/v1/calendar/calendars/" in body
    assert "/api/v1/calendar/events/" in body
