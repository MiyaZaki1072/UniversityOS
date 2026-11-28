from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower


class Calendar(models.Model):
    """A user-owned calendar grouping personal events (spec §3.1)."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="calendars",
    )
    name = models.CharField(max_length=60)
    color = models.CharField(max_length=20, default="teal")
    is_visible = models.BooleanField(default=True)
    include_in_feed = models.BooleanField(default=True)
    sort_order = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "id"]
        constraints = [
            models.UniqueConstraint(
                Lower("name"),
                "user",
                name="uniq_calendar_user_name_ci",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.user_id})"


class Event(models.Model):
    """A single personal event or recurring event series (spec §3.2)."""

    calendar = models.ForeignKey(
        Calendar,
        on_delete=models.CASCADE,
        related_name="events",
    )
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True, default="")
    location = models.CharField(max_length=200, blank=True, default="")
    all_day = models.BooleanField(default=False)
    start_at = models.DateTimeField(null=True, blank=True)
    end_at = models.DateTimeField(null=True, blank=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    rrule = models.CharField(max_length=500, blank=True, default="")
    reminders = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["id"]
        indexes = [
            models.Index(fields=["calendar", "start_at"]),
            models.Index(fields=["calendar", "start_date"]),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    (
                        Q(all_day=False)
                        & Q(start_at__isnull=False)
                        & Q(end_at__isnull=False)
                        & Q(start_date__isnull=True)
                        & Q(end_date__isnull=True)
                    )
                    | (
                        Q(all_day=True)
                        & Q(start_date__isnull=False)
                        & Q(end_date__isnull=False)
                        & Q(start_at__isnull=True)
                        & Q(end_at__isnull=True)
                    )
                ),
                name="event_timed_or_all_day_fields",
            ),
            models.CheckConstraint(
                condition=Q(all_day=True) | Q(end_at__gt=F("start_at")),
                name="event_end_at_after_start_at",
            ),
            models.CheckConstraint(
                condition=Q(all_day=False) | Q(end_date__gt=F("start_date")),
                name="event_end_date_after_start_date",
            ),
        ]

    def __str__(self) -> str:
        return self.title


class EventException(models.Model):
    """A changed or cancelled occurrence of a recurring event (spec §3.3)."""

    event = models.ForeignKey(
        Event,
        on_delete=models.CASCADE,
        related_name="exceptions",
    )
    original_start_at = models.DateTimeField(null=True, blank=True)
    original_start_date = models.DateField(null=True, blank=True)
    cancelled = models.BooleanField(default=False)
    title = models.CharField(max_length=200, null=True, blank=True)
    description = models.TextField(null=True, blank=True)
    location = models.CharField(max_length=200, null=True, blank=True)
    start_at = models.DateTimeField(null=True, blank=True)
    end_at = models.DateTimeField(null=True, blank=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=(
                    (Q(original_start_at__isnull=False) & Q(original_start_date__isnull=True))
                    | (Q(original_start_at__isnull=True) & Q(original_start_date__isnull=False))
                ),
                name="event_exception_single_original_start",
            ),
            models.CheckConstraint(
                condition=(
                    Q(start_at__isnull=True) | Q(end_at__isnull=True) | Q(end_at__gt=F("start_at"))
                ),
                name="event_exception_end_at_after_start_at",
            ),
            models.CheckConstraint(
                condition=(
                    Q(start_date__isnull=True)
                    | Q(end_date__isnull=True)
                    | Q(end_date__gt=F("start_date"))
                ),
                name="event_exception_end_date_after_start_date",
            ),
            models.UniqueConstraint(
                fields=["event", "original_start_at"],
                condition=Q(original_start_at__isnull=False),
                name="uniq_event_exception_original_start_at",
            ),
            models.UniqueConstraint(
                fields=["event", "original_start_date"],
                condition=Q(original_start_date__isnull=False),
                name="uniq_event_exception_original_start_date",
            ),
        ]

    def __str__(self) -> str:
        origin = self.original_start_at or self.original_start_date
        return f"Exception for event {self.event_id} at {origin}"
