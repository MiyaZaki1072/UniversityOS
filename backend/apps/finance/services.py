"""Money business logic: default categories, change log, recurring entries, monthly summary."""

import calendar
import json
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction as db_transaction
from django.db.models import Q, Sum
from django.utils import timezone

from apps.accounts.models import ApiKey
from common.timezone import user_tz

from .models import EXPENSE, INCOME, Budget, Category, ChangeLog, RecurringRule, Transaction

DEFAULT_CATEGORIES = {
    EXPENSE: [
        ("Food", "amber"),
        ("Transport", "teal"),
        ("Housing", "olive"),
        ("Bills", "rust"),
        ("Shopping", "plum"),
        ("Education", "slate"),
        ("Health", "sage"),
        ("Entertainment", "coral"),
        ("Other", "stone"),
    ],
    INCOME: [("Allowance", "teal"), ("Salary", "olive"), ("Other", "stone")],
}

# Safety cap so a rule with a very old start date can't create an unbounded batch at once.
MAX_GENERATED_PER_RULE = 500


# --- who made a change ---------------------------------------------------------------------


@dataclass(frozen=True)
class Actor:
    kind: str  # "user" | "api_key" | "system"
    api_key: ApiKey | None = None

    @classmethod
    def from_request(cls, request) -> "Actor":
        auth = getattr(request, "auth", None)
        if isinstance(auth, ApiKey):
            return cls("api_key", auth)
        return cls("user")


SYSTEM = Actor("system")


def to_json(data) -> dict | None:
    """Make serializer output JSON-safe (decimals and datetimes become strings)."""
    if data is None:
        return None
    return json.loads(json.dumps(data, cls=DjangoJSONEncoder))


def log_change(user, entity: str, entity_id: int, action: str, actor: Actor, before, after):
    ChangeLog.objects.create(
        user=user,
        entity=entity,
        entity_id=entity_id,
        action=action,
        actor=actor.kind,
        api_key=actor.api_key,
        api_key_name=actor.api_key.name if actor.api_key else "",
        before=to_json(before),
        after=to_json(after),
    )


# --- categories ----------------------------------------------------------------------------


def ensure_default_categories(user) -> None:
    """Create the starter categories the first time a user opens money features."""
    if Category.objects.filter(user=user).exists():
        return
    with db_transaction.atomic():
        if Category.objects.select_for_update().filter(user=user).exists():
            return
        Category.objects.bulk_create(
            Category(user=user, kind=kind, name=name, color=color, sort_order=i)
            for kind, items in DEFAULT_CATEGORIES.items()
            for i, (name, color) in enumerate(items)
        )


def find_category(user, kind: str, *, pk=None, name: str | None = None) -> Category | None:
    qs = Category.objects.filter(user=user, kind=kind)
    if pk is not None:
        return qs.filter(pk=pk).first()
    return qs.filter(name__iexact=(name or "").strip(), archived=False).first()


def category_names(user, kind: str) -> list[str]:
    return list(
        Category.objects.filter(user=user, kind=kind, archived=False).values_list("name", flat=True)
    )


# --- dates ---------------------------------------------------------------------------------


def local_today(user) -> date:
    return timezone.now().astimezone(user_tz(user)).date()


def day_start(user, day: date) -> datetime:
    """Midnight at the start of `day` in the user's timezone, as an aware datetime."""
    return datetime.combine(day, datetime.min.time(), tzinfo=user_tz(user))


def month_bounds(user, year: int, month: int) -> tuple[datetime, datetime]:
    first = date(year, month, 1)
    nxt = date(year + (month == 12), month % 12 + 1, 1)
    return day_start(user, first), day_start(user, nxt)


def _add_months(d: date, months: int, day: int) -> date:
    total = d.month - 1 + months
    year, month = d.year + total // 12, total % 12 + 1
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def rule_date(rule: RecurringRule, n: int) -> date:
    """The n-th date (0-based) of a rule. Days that don't exist in a month are clamped."""
    start = rule.start_date
    if rule.frequency == RecurringRule.WEEKLY:
        return start + timedelta(weeks=n * rule.interval)
    if rule.frequency == RecurringRule.MONTHLY:
        return _add_months(start, n * rule.interval, start.day)
    return _add_months(start, 12 * n * rule.interval, start.day)  # yearly


def rule_dates_between(rule: RecurringRule, after: date | None, until: date) -> list[date]:
    """Rule dates strictly after `after` and on or before `until` (and the rule's end)."""
    last = min(until, rule.end_date) if rule.end_date else until
    out: list[date] = []
    n = 0
    while len(out) < MAX_GENERATED_PER_RULE:
        d = rule_date(rule, n)
        if d > last:
            break
        if after is None or d > after:
            out.append(d)
        n += 1
    return out


# --- recurring generation ------------------------------------------------------------------


def generate_due_entries(user, today: date | None = None) -> int:
    """Create the entries recurring rules owe up to `today`. Safe to call on every request."""
    today = today or local_today(user)
    due = RecurringRule.objects.filter(user=user, active=True, start_date__lte=today).filter(
        Q(last_generated_date__isnull=True) | Q(last_generated_date__lt=today)
    )
    if not due.exists():
        return 0

    from .serializers import TransactionReadSerializer  # avoid import cycle

    created = 0
    tz = user_tz(user)
    with db_transaction.atomic():
        for rule in due.select_for_update().select_related("category"):
            dates = rule_dates_between(rule, rule.last_generated_date, today)
            for d in dates:
                entry, made = Transaction.objects.get_or_create(
                    recurring_rule=rule,
                    recurring_date=d,
                    defaults={
                        "user": user,
                        "kind": rule.kind,
                        "amount": rule.amount,
                        "occurred_at": datetime.combine(d, rule.time_of_day, tzinfo=tz),
                        "category": rule.category,
                        "merchant": rule.merchant,
                        "note": rule.note,
                        "tags": list(rule.tags),
                        "created_via": Transaction.VIA_RECURRING,
                    },
                )
                if made:
                    created += 1
                    after = TransactionReadSerializer(entry).data
                    log_change(user, "transaction", entry.pk, "generate", SYSTEM, None, after)
            # Everything up to today is now handled, even when no date fell in the window.
            # (A capped batch stops at its last date so the rest follows on the next call.)
            if len(dates) >= MAX_GENERATED_PER_RULE:
                rule.last_generated_date = dates[-1]
            else:
                rule.last_generated_date = min(today, rule.end_date) if rule.end_date else today
            rule.save(update_fields=["last_generated_date", "updated_at"])
    return created


# --- monthly summary -----------------------------------------------------------------------


def month_summary(user, year: int, month: int) -> dict:
    start, end = month_bounds(user, year, month)
    entries = Transaction.objects.filter(
        user=user, deleted_at__isnull=True, occurred_at__gte=start, occurred_at__lt=end
    )
    totals = {
        row["kind"]: row["total"] for row in entries.values("kind").annotate(total=Sum("amount"))
    }
    income = totals.get(INCOME) or Decimal("0.00")
    expense = totals.get(EXPENSE) or Decimal("0.00")

    by_category = {
        row["category"]: row["total"]
        for row in entries.values("category").annotate(total=Sum("amount"))
    }
    budgets = {b.category_id: b.amount for b in Budget.objects.filter(user=user)}

    categories = []
    for cat in Category.objects.filter(user=user).order_by("kind", "sort_order", "id"):
        total = by_category.get(cat.pk) or Decimal("0.00")
        if cat.archived and not total:
            continue
        budget = budgets.get(cat.pk) if cat.kind == EXPENSE else None
        categories.append(
            {
                "id": cat.pk,
                "name": cat.name,
                "kind": cat.kind,
                "color": cat.color,
                "total": _money(total),
                "budget": _money(budget) if budget is not None else None,
                "remaining": _money(budget - total) if budget is not None else None,
                "over_budget": budget is not None and total > budget,
            }
        )

    return {
        "month": f"{year:04d}-{month:02d}",
        "income": _money(income),
        "expense": _money(expense),
        "net": _money(income - expense),
        "categories": categories,
    }


def _money(value: Decimal) -> str:
    return str(value.quantize(Decimal("0.01")))
