"""Serializers for personal calendars and events (spec §3.1–§3.4)."""

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from common.mixins import validate_owned_fk

from .models import Calendar, Event
from .services import normalize_reminders, validate_rrule


class CalendarSerializer(serializers.ModelSerializer):
    class Meta:
        model = Calendar
        fields = [
            "id",
            "name",
            "color",
            "is_visible",
            "include_in_feed",
            "sort_order",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_name(self, value: str) -> str:
        name = value.strip()
        if not name:
            raise serializers.ValidationError("Name cannot be blank.")
        request = self.context.get("request")
        if request is not None and request.user.is_authenticated:
            qs = Calendar.objects.filter(user=request.user, name__iexact=name)
            if self.instance is not None:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError("A calendar with this name already exists.")
        return name

    def validate_color(self, value: str) -> str:
        color = value.strip()
        if not color:
            raise serializers.ValidationError("Color cannot be blank.")
        return color


@extend_schema_field(int)
class OwnedCalendarField(serializers.Field):
    """Calendar foreign key field verified against request.user via validate_owned_fk."""

    def to_representation(self, value: Calendar) -> int:
        return value.pk

    def to_internal_value(self, data):
        if isinstance(data, bool):
            raise serializers.ValidationError("A valid integer is required.")
        try:
            pk = int(data)
        except (TypeError, ValueError) as exc:
            raise serializers.ValidationError("A valid integer is required.") from exc
        request = self.context.get("request")
        user = request.user if request is not None else None
        return validate_owned_fk(Calendar, pk, user)


class EventSerializer(serializers.ModelSerializer):
    calendar = OwnedCalendarField()
    description = serializers.CharField(allow_blank=True, required=False, default="")
    location = serializers.CharField(max_length=200, allow_blank=True, required=False, default="")
    rrule = serializers.CharField(max_length=500, allow_blank=True, required=False, default="")
    reminders = serializers.JSONField(required=False, default=list)

    class Meta:
        model = Event
        fields = [
            "id",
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
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_title(self, value: str) -> str:
        title = value.strip()
        if not title:
            raise serializers.ValidationError("Title cannot be blank.")
        return title

    def validate_rrule(self, value: str) -> str:
        try:
            return validate_rrule(value)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc

    def validate_reminders(self, value) -> list[int]:
        try:
            return normalize_reminders(value)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc

    def validate(self, attrs: dict) -> dict:
        instance = self.instance
        all_day = (
            attrs["all_day"] if "all_day" in attrs else (instance.all_day if instance else False)
        )
        switching_mode = (
            instance is not None and "all_day" in attrs and attrs["all_day"] != instance.all_day
        )

        errors: dict[str, list[str]] = {}

        if all_day:
            if switching_mode:
                if attrs.get("start_at") is not None:
                    errors["start_at"] = ["Must be null for all-day events."]
                if attrs.get("end_at") is not None:
                    errors["end_at"] = ["Must be null for all-day events."]
                if "start_at" not in errors:
                    attrs["start_at"] = None
                if "end_at" not in errors:
                    attrs["end_at"] = None
            else:
                start_at = (
                    attrs["start_at"]
                    if "start_at" in attrs
                    else (instance.start_at if instance else None)
                )
                end_at = (
                    attrs["end_at"]
                    if "end_at" in attrs
                    else (instance.end_at if instance else None)
                )
                if start_at is not None:
                    errors["start_at"] = ["Must be null for all-day events."]
                if end_at is not None:
                    errors["end_at"] = ["Must be null for all-day events."]

            start_date = (
                attrs["start_date"]
                if "start_date" in attrs
                else (instance.start_date if instance else None)
            )
            end_date = (
                attrs["end_date"]
                if "end_date" in attrs
                else (instance.end_date if instance else None)
            )
            if start_date is None:
                errors["start_date"] = ["This field is required for all-day events."]
            if end_date is None:
                errors["end_date"] = ["This field is required for all-day events."]
            elif start_date is not None and end_date <= start_date:
                errors["end_date"] = ["End date must be after start date."]
        else:
            if switching_mode:
                if attrs.get("start_date") is not None:
                    errors["start_date"] = ["Must be null for timed events."]
                if attrs.get("end_date") is not None:
                    errors["end_date"] = ["Must be null for timed events."]
                if "start_date" not in errors:
                    attrs["start_date"] = None
                if "end_date" not in errors:
                    attrs["end_date"] = None
            else:
                start_date = (
                    attrs["start_date"]
                    if "start_date" in attrs
                    else (instance.start_date if instance else None)
                )
                end_date = (
                    attrs["end_date"]
                    if "end_date" in attrs
                    else (instance.end_date if instance else None)
                )
                if start_date is not None:
                    errors["start_date"] = ["Must be null for timed events."]
                if end_date is not None:
                    errors["end_date"] = ["Must be null for timed events."]

            start_at = (
                attrs["start_at"]
                if "start_at" in attrs
                else (instance.start_at if instance else None)
            )
            end_at = (
                attrs["end_at"] if "end_at" in attrs else (instance.end_at if instance else None)
            )
            if start_at is None:
                errors["start_at"] = ["This field is required for timed events."]
            if end_at is None:
                errors["end_at"] = ["This field is required for timed events."]
            elif start_at is not None and end_at <= start_at:
                errors["end_at"] = ["End time must be after start time."]

        if errors:
            raise serializers.ValidationError(errors)

        return attrs
