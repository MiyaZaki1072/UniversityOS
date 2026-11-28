from datetime import date, datetime, time
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.accounts.models import ApiKey
from apps.finance import services
from apps.finance.models import Budget, Category, ChangeLog, RecurringRule, Transaction

pytestmark = pytest.mark.django_db
BKK = ZoneInfo("Asia/Bangkok")
TX = "/api/v1/finance/transactions/"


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
def cats(user):
    services.ensure_default_categories(user)
    return {(c.kind, c.name): c for c in Category.objects.filter(user=user)}


def make_tx(user, cat, amount="100.00", when=None, **kw):
    return Transaction.objects.create(
        user=user,
        kind=cat.kind,
        amount=Decimal(amount),
        category=cat,
        occurred_at=when or datetime(2026, 11, 15, 12, 0, tzinfo=BKK),
        **kw,
    )


# --- categories ----------------------------------------------------------------------------


def test_default_categories_seeded_once(client, user):
    r = client.get("/api/v1/finance/categories/")
    assert r.status_code == 200
    names = {(c["kind"], c["name"]) for c in r.data}
    assert ("expense", "Food") in names and ("income", "Allowance") in names
    client.get("/api/v1/finance/categories/")
    assert Category.objects.filter(user=user).count() == 12


def test_category_create_and_duplicate_name(client, cats):
    r = client.post(
        "/api/v1/finance/categories/", {"kind": "expense", "name": "Coffee"}, format="json"
    )
    assert r.status_code == 201
    dup = client.post(
        "/api/v1/finance/categories/", {"kind": "expense", "name": "coffee"}, format="json"
    )
    assert dup.status_code == 400 and "name" in dup.data["fields"]
    # Same name is fine for the other kind.
    ok = client.post(
        "/api/v1/finance/categories/", {"kind": "income", "name": "Coffee"}, format="json"
    )
    assert ok.status_code == 201


def test_category_in_use_cannot_be_deleted(client, user, cats):
    food = cats[("expense", "Food")]
    make_tx(user, food)
    r = client.delete(f"/api/v1/finance/categories/{food.pk}/")
    assert r.status_code == 409 and r.data["code"] == "category_in_use"
    unused = cats[("expense", "Health")]
    assert client.delete(f"/api/v1/finance/categories/{unused.pk}/").status_code == 204


def test_other_users_category_is_404(client, other):
    services.ensure_default_categories(other)
    theirs = Category.objects.filter(user=other).first()
    assert (
        client.patch(
            f"/api/v1/finance/categories/{theirs.pk}/", {"name": "x"}, format="json"
        ).status_code
        == 404
    )


def test_finance_needs_login():
    c = APIClient()
    assert c.get(TX).status_code == 403
    assert c.get("/api/v1/finance/summary/").status_code == 403


# --- creating entries ----------------------------------------------------------------------


def test_create_by_category_name_with_tags_and_local_time(client, user, cats):
    r = client.post(
        TX,
        {
            "kind": "expense",
            "amount": "125.50",
            "occurred_at": "2026-11-28T12:30:00",  # naive = Bangkok time
            "category_name": "  FOOD ",
            "merchant": "7-Eleven",
            "tags": ["Campus", "campus ", "", "Lunch"],
        },
        format="json",
    )
    assert r.status_code == 201, r.data
    assert r.data["amount"] == "125.50"
    assert r.data["category"]["name"] == "Food"
    assert r.data["tags"] == ["campus", "lunch"]
    assert r.data["occurred_at"].startswith("2026-11-28T12:30:00+07:00") or r.data[
        "occurred_at"
    ].startswith("2026-11-28T05:30:00")
    entry = Transaction.objects.get(pk=r.data["id"])
    assert entry.occurred_at == datetime(2026, 11, 28, 12, 30, tzinfo=BKK)
    assert entry.created_via == "app"


def test_occurred_at_defaults_to_now(client, cats):
    r = client.post(TX, {"kind": "income", "amount": "1", "category_name": "Salary"}, format="json")
    assert r.status_code == 201
    assert r.data["occurred_at"]


@pytest.mark.parametrize(
    "payload,field",
    [
        ({"kind": "expense", "amount": "0", "category_name": "Food"}, "amount"),
        ({"kind": "expense", "amount": "-5", "category_name": "Food"}, "amount"),
        ({"kind": "expense", "amount": "1.234", "category_name": "Food"}, "amount"),
        ({"kind": "expense", "amount": "abc", "category_name": "Food"}, "amount"),
        ({"kind": "expense", "amount": "5"}, "category"),
        ({"kind": "expense", "amount": "5", "category_name": "Nope"}, "category"),
        ({"kind": "expense", "amount": "5", "category_name": "Salary"}, "category"),
        ({"kind": "spend", "amount": "5", "category_name": "Food"}, "kind"),
        ({"kind": "expense", "amount": "5", "category_name": "Food", "tags": "x"}, "tags"),
        (
            {"kind": "expense", "amount": "5", "category_name": "Food", "tags": ["a" * 33]},
            "tags",
        ),
        (
            {
                "kind": "expense",
                "amount": "5",
                "category_name": "Food",
                "tags": [str(i) for i in range(11)],
            },
            "tags",
        ),
    ],
)
def test_create_validation(client, cats, payload, field):
    r = client.post(TX, payload, format="json")
    assert r.status_code == 400
    assert r.data["code"] == "validation_error"
    assert field in r.data["fields"]


def test_unknown_category_name_lists_valid_names(client, cats):
    r = client.post(
        TX, {"kind": "expense", "amount": "5", "category_name": "Snacks"}, format="json"
    )
    assert "Food" in r.data["fields"]["category"][0]


def test_category_id_and_name_together_rejected(client, cats):
    food = cats[("expense", "Food")]
    r = client.post(
        TX,
        {"kind": "expense", "amount": "5", "category": food.pk, "category_name": "Food"},
        format="json",
    )
    assert r.status_code == 400


def test_cannot_use_other_users_category(client, other, cats):
    services.ensure_default_categories(other)
    theirs = Category.objects.get(user=other, kind="expense", name="Food")
    r = client.post(TX, {"kind": "expense", "amount": "5", "category": theirs.pk}, format="json")
    assert r.status_code == 400
    assert not Transaction.objects.exists()


def test_archived_category_not_matched_by_name(client, cats):
    food = cats[("expense", "Food")]
    food.archived = True
    food.save()
    r = client.post(TX, {"kind": "expense", "amount": "5", "category_name": "Food"}, format="json")
    assert r.status_code == 400


# --- reading, editing, trash ---------------------------------------------------------------


def test_list_filters_by_local_day_bounds(client, user, cats):
    food = cats[("expense", "Food")]
    salary = cats[("income", "Salary")]
    # 00:30 Bangkok on 1 Nov is 31 Oct in UTC; it must count as 1 Nov.
    a = make_tx(user, food, when=datetime(2026, 11, 1, 0, 30, tzinfo=BKK), tags=["x"])
    b = make_tx(user, food, when=datetime(2026, 10, 31, 23, 59, tzinfo=BKK))
    c = make_tx(user, salary, when=datetime(2026, 11, 30, 23, 59, tzinfo=BKK), merchant="Acme")
    make_tx(user, food, when=datetime(2026, 12, 1, 0, 0, tzinfo=BKK))

    r = client.get(TX, {"from": "2026-11-01", "to": "2026-11-30"})
    assert r.status_code == 200
    assert [e["id"] for e in r.data["results"]] == [c.pk, a.pk]
    assert r.data["count"] == 2
    assert [e["id"] for e in client.get(TX, {"tag": "X"}).data["results"]] == [a.pk]
    assert [e["id"] for e in client.get(TX, {"q": "acm"}).data["results"]] == [c.pk]
    assert [e["id"] for e in client.get(TX, {"kind": "income"}).data["results"]] == [c.pk]
    assert b.pk in [e["id"] for e in client.get(TX, {"to": "2026-10-31"}).data["results"]]
    assert client.get(TX, {"from": "nope"}).status_code == 400


def test_list_is_paginated(client, user, cats):
    food = cats[("expense", "Food")]
    for _ in range(25):
        make_tx(user, food)
    r = client.get(TX)
    assert r.data["count"] == 25 and len(r.data["results"]) == 20 and r.data["next"]
    assert len(client.get(TX, {"page_size": 500}).data["results"]) == 25


def test_patch_entry_and_kind_change_rechecks_category(client, user, cats):
    entry = make_tx(user, cats[("expense", "Food")])
    r = client.patch(f"{TX}{entry.pk}/", {"amount": "99.99", "note": "x"}, format="json")
    assert r.status_code == 200 and r.data["amount"] == "99.99"
    bad = client.patch(f"{TX}{entry.pk}/", {"kind": "income"}, format="json")
    assert bad.status_code == 400
    good = client.patch(
        f"{TX}{entry.pk}/", {"kind": "income", "category_name": "Salary"}, format="json"
    )
    assert good.status_code == 200 and good.data["category"]["name"] == "Salary"


def test_put_not_allowed(client, user, cats):
    entry = make_tx(user, cats[("expense", "Food")])
    assert client.put(f"{TX}{entry.pk}/", {}, format="json").status_code == 405


def test_soft_delete_restore_purge(client, user, cats):
    entry = make_tx(user, cats[("expense", "Food")])
    assert client.delete(f"{TX}{entry.pk}/").status_code == 204
    entry.refresh_from_db()
    assert entry.deleted_at is not None
    assert client.get(TX).data["count"] == 0
    assert [e["id"] for e in client.get(TX, {"deleted": "true"}).data["results"]] == [entry.pk]

    r = client.patch(f"{TX}{entry.pk}/", {"amount": "1"}, format="json")
    assert r.status_code == 409 and r.data["code"] == "in_trash"

    assert client.post(f"{TX}{entry.pk}/restore/").status_code == 200
    r = client.delete(f"{TX}{entry.pk}/purge/")
    assert r.status_code == 409 and r.data["code"] == "not_in_trash"

    client.delete(f"{TX}{entry.pk}/")
    assert client.delete(f"{TX}{entry.pk}/purge/").status_code == 204
    assert not Transaction.objects.filter(pk=entry.pk).exists()

    actions = list(
        ChangeLog.objects.filter(entity="transaction", entity_id=entry.pk)
        .order_by("id")
        .values_list("action", flat=True)
    )
    assert actions == ["delete", "restore", "delete", "purge"]


def test_other_users_entry_is_404(client, other):
    services.ensure_default_categories(other)
    theirs = make_tx(other, Category.objects.get(user=other, kind="expense", name="Food"))
    assert client.get(f"{TX}{theirs.pk}/").status_code == 404
    assert client.patch(f"{TX}{theirs.pk}/", {"amount": "1"}, format="json").status_code == 404
    assert client.delete(f"{TX}{theirs.pk}/").status_code == 404
    assert client.post(f"{TX}{theirs.pk}/restore/").status_code == 404
    theirs.refresh_from_db()
    assert theirs.deleted_at is None
    assert client.get(TX).data["count"] == 0


# --- change log ----------------------------------------------------------------------------


def test_change_log_records_api_key_actor(user, client, cats):
    key, token = ApiKey.issue(user, "home bot", ["finance"])
    bot = APIClient()
    bot.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    r = bot.post(TX, {"kind": "expense", "amount": "42", "category_name": "Food"}, format="json")
    assert r.status_code == 201
    assert r.data["created_via"] == "api_key" and r.data["api_key_name"] == "home bot"
    bot.patch(f"{TX}{r.data['id']}/", {"amount": "43"}, format="json")

    log = client.get("/api/v1/finance/changes/", {"entity": "transaction"}).data["results"]
    assert [(e["action"], e["actor"], e["api_key_name"]) for e in log] == [
        ("update", "api_key", "home bot"),
        ("create", "api_key", "home bot"),
    ]
    assert log[0]["before"]["amount"] == "42.00" and log[0]["after"]["amount"] == "43.00"

    key.delete()  # the log keeps the name
    assert ChangeLog.objects.filter(api_key_name="home bot").count() == 2


def test_change_log_is_per_user(client, other):
    services.ensure_default_categories(other)
    make_tx(other, Category.objects.get(user=other, kind="expense", name="Food"))
    ChangeLog.objects.create(
        user=other, entity="transaction", entity_id=1, action="create", actor="user"
    )
    assert client.get("/api/v1/finance/changes/").data["count"] == 0


# --- budgets and summary -------------------------------------------------------------------


def test_budget_validation(client, cats):
    food = cats[("expense", "Food")]
    salary = cats[("income", "Salary")]
    r = client.post("/api/v1/finance/budgets/", {"category": food.pk, "amount": "5000"})
    assert r.status_code == 201 and r.data["amount"] == "5000.00"
    dup = client.post("/api/v1/finance/budgets/", {"category": food.pk, "amount": "1"})
    assert dup.status_code == 400
    inc = client.post("/api/v1/finance/budgets/", {"category": salary.pk, "amount": "1"})
    assert inc.status_code == 400
    zero = client.post(
        "/api/v1/finance/budgets/", {"category": cats[("expense", "Bills")].pk, "amount": "0"}
    )
    assert zero.status_code == 400


def test_summary_totals_budgets_and_month_bounds(client, user, cats):
    food, bills = cats[("expense", "Food")], cats[("expense", "Bills")]
    salary = cats[("income", "Salary")]
    Budget.objects.create(user=user, category=food, amount=Decimal("100.00"))
    Budget.objects.create(user=user, category=bills, amount=Decimal("500.00"))
    make_tx(user, food, "60.10", when=datetime(2026, 11, 1, 0, 0, tzinfo=BKK))
    make_tx(user, food, "50.00", when=datetime(2026, 11, 30, 23, 59, tzinfo=BKK))
    make_tx(user, food, "999.00", when=datetime(2026, 10, 31, 23, 59, tzinfo=BKK))
    make_tx(user, salary, "1000.00", when=datetime(2026, 11, 5, tzinfo=BKK))
    trashed = make_tx(user, bills, "300.00", when=datetime(2026, 11, 5, tzinfo=BKK))
    trashed.deleted_at = trashed.occurred_at
    trashed.save()

    r = client.get("/api/v1/finance/summary/", {"month": "2026-11"})
    assert r.status_code == 200
    assert (r.data["income"], r.data["expense"], r.data["net"]) == (
        "1000.00",
        "110.10",
        "889.90",
    )
    by_name = {c["name"]: c for c in r.data["categories"] if c["kind"] == "expense"}
    assert by_name["Food"]["total"] == "110.10"
    assert by_name["Food"]["remaining"] == "-10.10" and by_name["Food"]["over_budget"] is True
    assert by_name["Bills"]["total"] == "0.00" and by_name["Bills"]["remaining"] == "500.00"
    assert by_name["Health"]["budget"] is None and by_name["Health"]["remaining"] is None
    assert client.get("/api/v1/finance/summary/", {"month": "2026-13"}).status_code == 400


# --- recurring entries ---------------------------------------------------------------------


def make_rule(user, cat, **kw):
    defaults = {
        "kind": cat.kind,
        "amount": Decimal("100.00"),
        "category": cat,
        "frequency": RecurringRule.MONTHLY,
        "interval": 1,
        "start_date": date(2026, 1, 31),
        "time_of_day": time(9, 0),
    }
    return RecurringRule.objects.create(user=user, **{**defaults, **kw})


def entry_dates(rule):
    return list(
        Transaction.objects.filter(recurring_rule=rule)
        .order_by("recurring_date")
        .values_list("recurring_date", flat=True)
    )


def test_monthly_rule_clamps_short_months(user, cats):
    rule = make_rule(user, cats[("expense", "Housing")], start_date=date(2028, 1, 31))
    services.generate_due_entries(user, today=date(2028, 4, 30))
    assert entry_dates(rule) == [
        date(2028, 1, 31),
        date(2028, 2, 29),  # leap year
        date(2028, 3, 31),
        date(2028, 4, 30),
    ]
    first = Transaction.objects.get(recurring_rule=rule, recurring_date=date(2028, 1, 31))
    assert first.occurred_at == datetime(2028, 1, 31, 9, 0, tzinfo=BKK)
    assert first.created_via == "recurring"


def test_yearly_feb_29_and_weekly_interval(user, cats):
    yearly = make_rule(
        user,
        cats[("expense", "Bills")],
        frequency=RecurringRule.YEARLY,
        start_date=date(2028, 2, 29),
    )
    weekly = make_rule(
        user,
        cats[("income", "Allowance")],
        frequency=RecurringRule.WEEKLY,
        interval=2,
        start_date=date(2026, 11, 2),
        end_date=date(2026, 11, 30),
    )
    services.generate_due_entries(user, today=date(2030, 3, 1))
    assert entry_dates(yearly) == [date(2028, 2, 29), date(2029, 2, 28), date(2030, 2, 28)]
    assert entry_dates(weekly) == [date(2026, 11, 2), date(2026, 11, 16), date(2026, 11, 30)]


def test_generation_is_idempotent_and_never_recreates_deleted(user, cats):
    rule = make_rule(user, cats[("expense", "Housing")], start_date=date(2026, 9, 1))
    assert services.generate_due_entries(user, today=date(2026, 10, 15)) == 2
    assert services.generate_due_entries(user, today=date(2026, 10, 15)) == 0
    sept = Transaction.objects.get(recurring_rule=rule, recurring_date=date(2026, 9, 1))
    sept.delete()  # purged
    assert services.generate_due_entries(user, today=date(2026, 11, 1)) == 1
    assert entry_dates(rule) == [date(2026, 10, 1), date(2026, 11, 1)]
    assert ChangeLog.objects.filter(action="generate", actor="system").count() == 3


def test_inactive_and_future_rules_make_nothing(user, cats):
    make_rule(user, cats[("expense", "Bills")], active=False, start_date=date(2026, 1, 1))
    make_rule(user, cats[("expense", "Bills")], start_date=date(2027, 1, 1))
    assert services.generate_due_entries(user, today=date(2026, 11, 28)) == 0


def test_list_endpoint_generates_due_entries(client, user, cats):
    make_rule(user, cats[("expense", "Housing")], start_date=date(2026, 1, 1))
    r = client.get(TX, {"page_size": 100})
    assert r.data["count"] >= 10
    assert all(e["created_via"] == "recurring" for e in r.data["results"])


def test_rule_api_validation_and_ownership(client, other, cats):
    housing = cats[("expense", "Housing")]
    base = {
        "kind": "expense",
        "amount": "4500",
        "category": housing.pk,
        "frequency": "monthly",
        "start_date": "2026-12-01",
    }
    assert client.post("/api/v1/finance/recurring/", base, format="json").status_code == 201
    bad_end = {**base, "end_date": "2026-11-01"}
    assert client.post("/api/v1/finance/recurring/", bad_end, format="json").status_code == 400
    wrong_kind = {**base, "category": cats[("income", "Salary")].pk}
    assert client.post("/api/v1/finance/recurring/", wrong_kind, format="json").status_code == 400
    services.ensure_default_categories(other)
    theirs = make_rule(other, Category.objects.get(user=other, kind="expense", name="Food"))
    assert client.get(f"/api/v1/finance/recurring/{theirs.pk}/").status_code == 404
