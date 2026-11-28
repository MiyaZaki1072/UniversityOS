from datetime import datetime
from decimal import Decimal

from django.utils import timezone
from rest_framework import serializers

from common.timezone import user_tz

from . import services
from .models import KIND_CHOICES, Budget, Category, ChangeLog, RecurringRule, Transaction

MAX_TAGS = 10
MAX_TAG_LENGTH = 32
AMOUNT_KWARGS = {
    "max_digits": 12,
    "decimal_places": 2,
    "min_value": Decimal("0.01"),
    "coerce_to_string": True,
}


def clean_tags(value) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(t, str) for t in value):
        raise serializers.ValidationError("Must be a list of strings.")
    out: list[str] = []
    for raw in value:
        tag = raw.strip().lower()
        if not tag:
            continue
        if len(tag) > MAX_TAG_LENGTH:
            raise serializers.ValidationError(
                f"Each tag can be at most {MAX_TAG_LENGTH} characters."
            )
        if tag not in out:
            out.append(tag)
    if len(out) > MAX_TAGS:
        raise serializers.ValidationError(f"At most {MAX_TAGS} tags.")
    return out


class LocalDateTimeField(serializers.DateTimeField):
    """Leaves naive input naive so the view can read it in the user's timezone."""

    def enforce_timezone(self, value):
        if timezone.is_naive(value):
            return value
        return super().enforce_timezone(value)


class TagsField(serializers.JSONField):
    def to_internal_value(self, data):
        return clean_tags(super().to_internal_value(data))


def request_user(serializer):
    return serializer.context["request"].user


# --- categories ----------------------------------------------------------------------------


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ["id", "kind", "name", "color", "archived", "sort_order"]

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        return value

    def validate(self, attrs):
        kind = attrs.get("kind", getattr(self.instance, "kind", None))
        name = attrs.get("name", getattr(self.instance, "name", None))
        if self.instance is not None and "kind" in attrs and attrs["kind"] != self.instance.kind:
            if self.instance.entries.exists() or self.instance.rules.exists():
                raise serializers.ValidationError(
                    {"kind": ["Can't change the kind of a used category."]}
                )
        clash = Category.objects.filter(user=request_user(self), kind=kind, name__iexact=name)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError(
                {"name": ["A category with this name already exists."]}
            )
        return attrs


class CategoryRefSerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ["id", "name", "color"]


# --- transactions --------------------------------------------------------------------------


class TransactionReadSerializer(serializers.ModelSerializer):
    category = CategoryRefSerializer(read_only=True)
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)

    class Meta:
        model = Transaction
        fields = [
            "id",
            "kind",
            "amount",
            "occurred_at",
            "category",
            "merchant",
            "note",
            "tags",
            "recurring_rule",
            "created_via",
            "api_key_name",
            "deleted_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields


class TransactionWriteSerializer(serializers.Serializer):
    """Create or PATCH an entry. Give `category` (id) or `category_name`, not both."""

    kind = serializers.ChoiceField(choices=KIND_CHOICES)
    amount = serializers.DecimalField(**AMOUNT_KWARGS)
    occurred_at = LocalDateTimeField(required=False)
    category = serializers.IntegerField(required=False, allow_null=True)
    category_name = serializers.CharField(required=False, allow_blank=False, max_length=40)
    merchant = serializers.CharField(required=False, allow_blank=True, max_length=120)
    note = serializers.CharField(required=False, allow_blank=True, max_length=2000)
    tags = TagsField(required=False)

    def validate_occurred_at(self, value: datetime) -> datetime:
        if timezone.is_naive(value):
            value = value.replace(tzinfo=user_tz(request_user(self)))
        return value

    def validate(self, attrs):
        user = request_user(self)
        inst: Transaction | None = self.instance
        kind = attrs.get("kind", inst.kind if inst else None)
        has_id = attrs.get("category") is not None
        has_name = "category_name" in attrs

        if has_id and has_name:
            raise serializers.ValidationError(
                {"category": ["Give either category or category_name, not both."]}
            )
        if has_id or has_name:
            if has_id:
                cat = services.find_category(user, kind, pk=attrs["category"])
            else:
                cat = services.find_category(user, kind, name=attrs["category_name"])
            if cat is None:
                names = ", ".join(services.category_names(user, kind)) or "none yet"
                raise serializers.ValidationError(
                    {"category": [f"No {kind} category matches. Valid names: {names}."]}
                )
        elif inst is None:
            raise serializers.ValidationError({"category": ["This field is required."]})
        else:
            cat = inst.category
            if cat.kind != kind:
                raise serializers.ValidationError(
                    {"category": [f"Category {cat.name!r} is not an {kind} category."]}
                )

        attrs.pop("category_name", None)
        attrs["category"] = cat
        return attrs

    def to_representation(self, instance):
        return TransactionReadSerializer(instance, context=self.context).data


# --- budgets -------------------------------------------------------------------------------


class BudgetSerializer(serializers.ModelSerializer):
    category = serializers.IntegerField()
    amount = serializers.DecimalField(**AMOUNT_KWARGS)

    class Meta:
        model = Budget
        fields = ["id", "category", "amount"]

    def validate_category(self, value: int) -> Category:
        cat = Category.objects.filter(user=request_user(self), pk=value).first()
        if cat is None:
            raise serializers.ValidationError("Not found.")
        if cat.kind != "expense":
            raise serializers.ValidationError("Budgets are for expense categories only.")
        clash = Budget.objects.filter(category=cat)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError("This category already has a budget.")
        return cat

    def to_representation(self, instance):
        return {"id": instance.pk, "category": instance.category_id, "amount": str(instance.amount)}


# --- recurring rules -----------------------------------------------------------------------


class RecurringRuleSerializer(serializers.ModelSerializer):
    category = serializers.IntegerField(write_only=True)
    amount = serializers.DecimalField(**AMOUNT_KWARGS)
    tags = TagsField(required=False)
    interval = serializers.IntegerField(min_value=1, max_value=99, required=False)

    class Meta:
        model = RecurringRule
        fields = [
            "id",
            "kind",
            "amount",
            "category",
            "merchant",
            "note",
            "tags",
            "frequency",
            "interval",
            "start_date",
            "end_date",
            "time_of_day",
            "active",
            "last_generated_date",
        ]
        read_only_fields = ["last_generated_date"]

    def validate(self, attrs):
        user = request_user(self)
        inst = self.instance
        kind = attrs.get("kind", inst.kind if inst else None)
        if "category" in attrs:
            cat = services.find_category(user, kind, pk=attrs["category"])
            if cat is None:
                raise serializers.ValidationError({"category": ["No such category for this kind."]})
            attrs["category"] = cat
        elif inst is not None and inst.category.kind != kind:
            raise serializers.ValidationError({"category": ["Category doesn't match the kind."]})
        start = attrs.get("start_date", inst.start_date if inst else None)
        end = attrs.get("end_date", inst.end_date if inst else None)
        if start and end and end < start:
            raise serializers.ValidationError({"end_date": ["Must be on or after the start date."]})
        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["category"] = instance.category_id
        return data


# --- change log ----------------------------------------------------------------------------


class ChangeLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChangeLog
        fields = [
            "id",
            "entity",
            "entity_id",
            "action",
            "actor",
            "api_key_name",
            "before",
            "after",
            "at",
        ]
        read_only_fields = fields
