from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest
from django.contrib.auth import get_user_model
from icalendar import Calendar as Ics
from rest_framework.test import APIClient

from apps.planner.models import CalendarFeed
from apps.scheduling.models import Calendar, Event, EventException

pytestmark = pytest.mark.django_db
BKK = ZoneInfo("Asia/Bangkok")
OCC = "/api/v1/calendar/occurrences/"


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
def cal(user):
    return Calendar.objects.create(user=user, name="Personal", color="teal")


def timed(cal, start, end, rrule="", **kw):
    return Event.objects.create(
        calendar=cal, title=kw.pop("title", "Gym"), start_at=start, end_at=end, rrule=rrule, **kw
    )


def allday(cal, start, end, rrule="", **kw):
    return Event.objects.create(
        calendar=cal,
        title=kw.pop("title", "Trip"),
        all_day=True,
        start_date=start,
        end_date=end,
        rrule=rrule,
        **kw,
    )


def bkk(*args):
    return datetime(*args, tzinfo=BKK)


def get(client, frm, to, **extra):
    r = client.get(OCC, {"from": frm, "to": to, **extra})
    assert r.status_code == 200, r.data
    return r.data


def starts(data):
    return [o["start"] for o in data]


# --- expansion -----------------------------------------------------------------------------


def test_weekly_series_keeps_local_time(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=WEEKLY;BYDAY=MO,WE")
    data = get(client, "2026-11-01", "2026-11-15")
    assert starts(data) == [
        "2026-11-02T02:00:00Z",
        "2026-11-04T02:00:00Z",
        "2026-11-09T02:00:00Z",
        "2026-11-11T02:00:00Z",
    ]
    first = data[0]
    assert first["end"] == "2026-11-02T03:00:00Z"
    assert first["original_start"] == first["start"]
    assert first["event_id"] == ev.pk and first["recurring"] is True
    assert first["color"] == "teal" and first["is_exception"] is False


def test_one_off_and_overlap_from_previous_day(client, cal):
    # 23:00 to 01:00 overlaps the window that starts at local midnight.
    timed(cal, bkk(2026, 11, 30, 23), bkk(2026, 12, 1, 1), title="Late")
    allday(cal, date(2026, 11, 29), date(2026, 12, 2), title="Trip")
    data = get(client, "2026-12-01", "2026-12-02")
    assert [o["title"] for o in data] == ["Trip", "Late"] or [o["title"] for o in data] == [
        "Late",
        "Trip",
    ]
    trip = next(o for o in data if o["title"] == "Trip")
    assert trip["start"] == "2026-11-29" and trip["end"] == "2026-12-02"
    assert trip["all_day"] is True and trip["recurring"] is False


def test_count_until_and_monthly_nth_weekday(client, cal):
    timed(cal, bkk(2026, 11, 1, 8), bkk(2026, 11, 1, 9), "FREQ=DAILY;COUNT=3", title="A")
    timed(cal, bkk(2026, 11, 1, 10), bkk(2026, 11, 1, 11), "FREQ=DAILY;UNTIL=20261103", title="B")
    timed(cal, bkk(2026, 11, 10, 18), bkk(2026, 11, 10, 19), "FREQ=MONTHLY;BYDAY=2TU", title="C")
    data = get(client, "2026-11-01", "2027-01-01")
    days = lambda t: [o["start"][:10] for o in data if o["title"] == t]  # noqa: E731
    assert days("A") == ["2026-11-01", "2026-11-02", "2026-11-03"]
    assert days("B") == ["2026-11-01", "2026-11-02", "2026-11-03"]  # UNTIL day included
    assert days("C") == ["2026-11-10", "2026-12-08"]


def test_all_day_yearly_series(client, cal):
    allday(cal, date(2026, 12, 25), date(2026, 12, 26), "FREQ=YEARLY", title="Xmas")
    data = get(client, "2027-12-01", "2028-01-01")
    assert [(o["start"], o["end"]) for o in data] == [("2027-12-25", "2027-12-26")]


def test_hidden_calendars_and_other_users(client, user, other, cal):
    hidden = Calendar.objects.create(user=user, name="Work", is_visible=False)
    timed(hidden, bkk(2026, 11, 3, 9), bkk(2026, 11, 3, 10), title="Hidden")
    theirs = Calendar.objects.create(user=other, name="Personal")
    timed(theirs, bkk(2026, 11, 3, 9), bkk(2026, 11, 3, 10), title="Theirs")
    assert [o["title"] for o in get(client, "2026-11-01", "2026-11-08")] == []
    shown = get(client, "2026-11-01", "2026-11-08", include_hidden="true")
    assert [o["title"] for o in shown] == ["Hidden"]


@pytest.mark.parametrize(
    "params",
    [
        {"from": "2026-11-01", "to": "2027-01-15"},  # 75 days
        {"from": "2026-11-10", "to": "2026-11-10"},
        {"from": "nope", "to": "2026-11-10"},
        {},
    ],
)
def test_occurrence_range_validation(client, params):
    r = client.get(OCC, params)
    assert r.status_code == 400
    assert r.data["code"] == "validation_error"


def test_occurrences_need_login():
    assert APIClient().get(OCC, {"from": "2026-11-01", "to": "2026-11-08"}).status_code == 403


# --- editing one occurrence ----------------------------------------------------------------


def edit(client, ev, original, scope, changes=None, method="patch"):
    body = {"original_start": original, "scope": scope}
    if changes is not None:
        body["changes"] = changes
    return getattr(client, method)(
        f"/api/v1/calendar/events/{ev.pk}/occurrence/", body, format="json"
    )


def test_move_this_occurrence_only(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY;COUNT=5")
    r = edit(
        client,
        ev,
        "2026-11-03T02:00:00Z",
        "this",
        {"start_at": "2026-11-03T14:00:00+07:00", "title": "Gym (late)"},
    )
    assert r.status_code == 200, r.data
    assert r.data["start"] == "2026-11-03T07:00:00Z" and r.data["end"] == "2026-11-03T08:00:00Z"
    data = get(client, "2026-11-01", "2026-11-08")
    moved = [o for o in data if o["is_exception"]]
    assert len(data) == 5 and len(moved) == 1
    assert moved[0]["title"] == "Gym (late)"
    assert moved[0]["original_start"] == "2026-11-03T02:00:00Z"

    # Editing the same occurrence again updates the same exception.
    edit(client, ev, "2026-11-03T02:00:00Z", "this", {"end_at": "2026-11-03T16:00:00+07:00"})
    assert EventException.objects.filter(event=ev).count() == 1
    again = [o for o in get(client, "2026-11-01", "2026-11-08") if o["is_exception"]][0]
    assert again["start"] == "2026-11-03T07:00:00Z" and again["end"] == "2026-11-03T09:00:00Z"


def test_moved_occurrence_shows_in_its_new_week(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=WEEKLY")
    edit(client, ev, "2026-11-09T02:00:00Z", "this", {"start_at": "2026-11-17T09:00:00+07:00"})
    week3 = starts(get(client, "2026-11-16", "2026-11-23"))
    assert week3 == ["2026-11-16T02:00:00Z", "2026-11-17T02:00:00Z"]
    assert starts(get(client, "2026-11-09", "2026-11-16")) == []


def test_delete_this_occurrence(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY;COUNT=3")
    assert edit(client, ev, "2026-11-03T02:00:00Z", "this", method="delete").status_code == 204
    assert starts(get(client, "2026-11-01", "2026-11-08")) == [
        "2026-11-02T02:00:00Z",
        "2026-11-04T02:00:00Z",
    ]


def test_edit_this_and_following_splits_series_and_count(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY;COUNT=5")
    r = edit(
        client,
        ev,
        "2026-11-04T02:00:00Z",
        "following",
        {"start_at": "2026-11-04T18:00:00+07:00", "end_at": "2026-11-04T19:00:00+07:00"},
    )
    assert r.status_code == 200, r.data
    ev.refresh_from_db()
    assert ev.rrule == "FREQ=DAILY;UNTIL=20261104T015959Z"
    assert r.data["rrule"] == "FREQ=DAILY;COUNT=3"
    assert starts(get(client, "2026-11-01", "2026-11-10")) == [
        "2026-11-02T02:00:00Z",
        "2026-11-03T02:00:00Z",
        "2026-11-04T11:00:00Z",
        "2026-11-05T11:00:00Z",
        "2026-11-06T11:00:00Z",
    ]


def test_delete_following(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY")
    EventException.objects.create(
        event=ev, original_start_at=bkk(2026, 11, 6, 9), title="later change"
    )
    assert edit(client, ev, "2026-11-04T02:00:00Z", "following", method="delete").status_code == 204
    assert starts(get(client, "2026-11-01", "2026-11-30")) == [
        "2026-11-02T02:00:00Z",
        "2026-11-03T02:00:00Z",
    ]
    assert not EventException.objects.filter(event=ev).exists()


def test_following_from_first_occurrence_edits_whole_series(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY;COUNT=2")
    edit(client, ev, "2026-11-02T02:00:00Z", "following", {"title": "Run"})
    assert Event.objects.count() == 1
    assert {o["title"] for o in get(client, "2026-11-01", "2026-11-08")} == {"Run"}


def test_drag_all_shifts_every_occurrence_and_exceptions(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY;COUNT=3")
    edit(client, ev, "2026-11-04T02:00:00Z", "this", {"title": "Special"})
    # Drag the 3rd occurrence 1 hour later and make it 30 minutes longer, for all.
    r = edit(
        client,
        ev,
        "2026-11-03T02:00:00Z",
        "all",
        {"start_at": "2026-11-03T10:00:00+07:00", "end_at": "2026-11-03T11:30:00+07:00"},
    )
    assert r.status_code == 200, r.data
    data = get(client, "2026-11-01", "2026-11-08")
    assert starts(data) == [
        "2026-11-02T03:00:00Z",
        "2026-11-03T03:00:00Z",
        "2026-11-04T03:00:00Z",
    ]
    assert all(o["end"][11:16] == "04:30" for o in data)
    special = next(o for o in data if o["is_exception"])
    assert special["title"] == "Special" and special["original_start"] == "2026-11-04T03:00:00Z"


def test_switch_series_to_all_day(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=WEEKLY;COUNT=2")
    r = edit(
        client,
        ev,
        "2026-11-09T02:00:00Z",
        "all",
        {"all_day": True, "start_date": "2026-11-09", "end_date": "2026-11-10"},
    )
    assert r.status_code == 200, r.data
    data = get(client, "2026-11-01", "2026-11-20")
    assert [(o["start"], o["end"], o["all_day"]) for o in data] == [
        ("2026-11-02", "2026-11-03", True),
        ("2026-11-09", "2026-11-10", True),
    ]


def test_all_day_series_move_this(client, cal):
    ev = allday(cal, date(2026, 11, 2), date(2026, 11, 3), "FREQ=WEEKLY;COUNT=3")
    r = edit(client, ev, "2026-11-09", "this", {"start_date": "2026-11-11"})
    assert r.status_code == 200, r.data
    assert (r.data["start"], r.data["end"]) == ("2026-11-11", "2026-11-12")


def test_one_off_event_ignores_scope(client, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10))
    r = edit(client, ev, "2026-11-02T02:00:00Z", "this", {"start_at": "2026-11-02T11:00:00+07:00"})
    assert r.status_code == 200
    ev.refresh_from_db()
    assert ev.start_at == bkk(2026, 11, 2, 11) and ev.end_at == bkk(2026, 11, 2, 12)


@pytest.mark.parametrize(
    "original,scope,changes,field",
    [
        ("2026-11-02T05:00:00Z", "this", {}, "original_start"),  # not an occurrence
        ("garbage", "this", {}, "original_start"),
        ("2026-11-02T02:00:00Z", "sometimes", {}, "scope"),
        ("2026-11-02T02:00:00Z", "this", {"calendar": 1}, "changes"),
        ("2026-11-02T02:00:00Z", "this", {"rrule": "FREQ=DAILY"}, "changes"),
        ("2026-11-02T02:00:00Z", "this", {"start_date": "2026-11-02"}, "changes"),
        ("2026-11-02T02:00:00Z", "this", {"end_at": "2026-11-02T08:00:00+07:00"}, "end_at"),
        ("2026-11-02T02:00:00Z", "all", {"rrule": "FREQ=HOURLY"}, "rrule"),
    ],
)
def test_occurrence_edit_validation(client, cal, original, scope, changes, field):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY")
    r = edit(client, ev, original, scope, changes)
    assert r.status_code == 400, r.data
    assert field in r.data["fields"]


def test_other_users_event_is_404(client, other):
    theirs = Calendar.objects.create(user=other, name="Personal")
    ev = timed(theirs, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY")
    assert edit(client, ev, "2026-11-02T02:00:00Z", "all", {"title": "x"}).status_code == 404
    assert edit(client, ev, "2026-11-02T02:00:00Z", "all", method="delete").status_code == 404
    assert Event.objects.filter(pk=ev.pk, title="Gym").exists()


# --- .ics feed -----------------------------------------------------------------------------


def test_feed_includes_personal_events(user, cal):
    ev = timed(cal, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), "FREQ=DAILY;COUNT=5")
    EventException.objects.create(event=ev, original_start_at=bkk(2026, 11, 3, 9), cancelled=True)
    EventException.objects.create(
        event=ev, original_start_at=bkk(2026, 11, 4, 9), start_at=bkk(2026, 11, 4, 15),
        end_at=bkk(2026, 11, 4, 16), title="Moved",
    )  # fmt: skip
    private = Calendar.objects.create(user=user, name="Private", include_in_feed=False)
    timed(private, bkk(2026, 11, 2, 9), bkk(2026, 11, 2, 10), title="Secret")
    allday(cal, date(2026, 12, 25), date(2026, 12, 26), title="Holiday")
    feed = CalendarFeed.objects.create(user=user, token="t" * 40)

    r = APIClient().get(f"/api/v1/planner/calendar/{feed.token}.ics")
    assert r.status_code == 200
    comps = [c for c in Ics.from_ical(r.content).walk("VEVENT")]
    by_summary = {str(c["summary"]): c for c in comps}
    assert "Secret" not in by_summary
    series = by_summary["Gym"]
    assert str(series["uid"]) == f"event-{ev.pk}@lifeos"
    assert series["rrule"]["FREQ"] == ["DAILY"] and series["rrule"]["COUNT"] == [5]
    assert series["exdate"].dts[0].dt == bkk(2026, 11, 3, 9)
    moved = by_summary["Moved"]
    assert str(moved["uid"]) == f"event-{ev.pk}@lifeos"
    assert moved["recurrence-id"].dt == bkk(2026, 11, 4, 9)
    assert moved["dtstart"].dt == bkk(2026, 11, 4, 15)
    assert by_summary["Holiday"]["dtstart"].dt == date(2026, 12, 25)
