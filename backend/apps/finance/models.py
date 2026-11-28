from datetime import time
from decimal import Decimal

from django.conf import settings
from django.db import models
from django.db.models.functions import Lower

EXPENSE = "expense"
INCOME = "income"
KIND_CHOICES = [(EXPENSE, "Expense"), (INCOME, "Income")]


class Category(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="money_categories"
    )
    kind = models.CharField(max_length=7, choices=KIND_CHOICES)
    name = models.CharField(max_length=40)
    color = models.CharField(max_length=20, default="amber")
    archived = models.BooleanField(default=False)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["kind", "sort_order", "id"]
        verbose_name_plural = "categories"
        constraints = [
            models.UniqueConstraint(
                Lower("name"), "user", "kind", name="finance_category_unique_name"
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=[EXPENSE, INCOME]), name="finance_category_kind"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.kind})"


class RecurringRule(models.Model):
    WEEKLY = "weekly"
    MONTHLY = "monthly"
    YEARLY = "yearly"
    FREQUENCY_CHOICES = [(WEEKLY, "Weekly"), (MONTHLY, "Monthly"), (YEARLY, "Yearly")]

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="money_rules"
    )
    kind = models.CharField(max_length=7, choices=KIND_CHOICES)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="rules")
    merchant = models.CharField(max_length=120, blank=True)
    note = models.TextField(blank=True, max_length=2000)
    tags = models.JSONField(default=list, blank=True)
    frequency = models.CharField(max_length=7, choices=FREQUENCY_CHOICES)
    interval = models.PositiveIntegerField(default=1)
    start_date = models.DateField()
    end_date = models.DateField(null=True, blank=True)
    time_of_day = models.TimeField(default=time(9, 0))
    active = models.BooleanField(default=True)
    # Latest rule date an entry was made for; generation only looks after it, so entries the
    # user deleted are never recreated.
    last_generated_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["start_date", "id"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(amount__gt=Decimal("0")), name="finance_rule_amount_positive"
            ),
            models.CheckConstraint(
                condition=models.Q(interval__gte=1), name="finance_rule_interval_min"
            ),
            models.CheckConstraint(
                condition=models.Q(end_date__isnull=True)
                | models.Q(end_date__gte=models.F("start_date")),
                name="finance_rule_end_after_start",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.frequency} {self.amount} ({self.category})"


class Transaction(models.Model):
    VIA_APP = "app"
    VIA_API_KEY = "api_key"
    VIA_RECURRING = "recurring"
    VIA_CHOICES = [(VIA_APP, "App"), (VIA_API_KEY, "API key"), (VIA_RECURRING, "Recurring")]

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="money_entries"
    )
    kind = models.CharField(max_length=7, choices=KIND_CHOICES)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    occurred_at = models.DateTimeField()
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="entries")
    merchant = models.CharField(max_length=120, blank=True)
    note = models.TextField(blank=True, max_length=2000)
    tags = models.JSONField(default=list, blank=True)
    recurring_rule = models.ForeignKey(
        RecurringRule, null=True, blank=True, on_delete=models.SET_NULL, related_name="entries"
    )
    recurring_date = models.DateField(null=True, blank=True)
    created_via = models.CharField(max_length=10, choices=VIA_CHOICES, default=VIA_APP)
    api_key = models.ForeignKey(
        "accounts.ApiKey", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    api_key_name = models.CharField(max_length=60, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-occurred_at", "-id"]
        indexes = [
            models.Index(fields=["user", "occurred_at"], name="finance_tx_user_when"),
            models.Index(fields=["user", "deleted_at"], name="finance_tx_user_deleted"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(amount__gt=Decimal("0")), name="finance_tx_amount_positive"
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=[EXPENSE, INCOME]), name="finance_tx_kind"
            ),
            models.UniqueConstraint(
                fields=["recurring_rule", "recurring_date"],
                condition=models.Q(recurring_rule__isnull=False),
                name="finance_tx_one_per_rule_date",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.kind} {self.amount} on {self.occurred_at:%Y-%m-%d}"


class Budget(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="money_budgets"
    )
    category = models.OneToOneField(Category, on_delete=models.CASCADE, related_name="budget")
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category__kind", "category__sort_order", "category_id"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(amount__gt=Decimal("0")), name="finance_budget_amount_positive"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.category.name}: {self.amount}/month"


class ChangeLog(models.Model):
    """Append-only record of every change to money data, and who made it."""

    ENTITIES = ["transaction", "category", "budget", "recurring_rule"]
    ACTIONS = ["create", "update", "delete", "restore", "purge", "generate"]
    ACTORS = ["user", "api_key", "system"]

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="money_changes"
    )
    entity = models.CharField(max_length=20, choices=[(e, e) for e in ENTITIES])
    entity_id = models.PositiveBigIntegerField()
    action = models.CharField(max_length=10, choices=[(a, a) for a in ACTIONS])
    actor = models.CharField(max_length=10, choices=[(a, a) for a in ACTORS])
    api_key = models.ForeignKey(
        "accounts.ApiKey", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    api_key_name = models.CharField(max_length=60, blank=True)
    before = models.JSONField(null=True, blank=True)
    after = models.JSONField(null=True, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-at", "-id"]
        indexes = [models.Index(fields=["user", "entity", "entity_id"], name="finance_log_entity")]

    def __str__(self) -> str:
        return f"{self.action} {self.entity} #{self.entity_id} by {self.actor}"
