"""Money endpoints. Views stay thin; rules live in serializers and services."""

from datetime import date, timedelta

from django.db import transaction as db_transaction
from django.db.models import ProtectedError, Q
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common.mixins import OwnedQuerysetMixin
from common.pagination import StandardPagination

from . import services
from .models import Budget, Category, ChangeLog, RecurringRule, Transaction
from .serializers import (
    BudgetSerializer,
    CategorySerializer,
    ChangeLogSerializer,
    RecurringRuleSerializer,
    TransactionReadSerializer,
    TransactionWriteSerializer,
)

FINANCE = "finance"


class Conflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Conflict."
    default_code = "conflict"

    def __init__(self, detail: str, code: str):
        super().__init__(detail)
        self.error_code = code


def with_conflict_code(response, exc):
    if isinstance(exc, Conflict) and response is not None:
        response.data["code"] = exc.error_code
    return response


class LoggedModelViewSet(OwnedQuerysetMixin, viewsets.ModelViewSet):
    """CRUD that writes a ChangeLog row for every create / update / delete."""

    entity = ""
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def actor(self):
        return services.Actor.from_request(self.request)

    def snapshot(self, instance):
        return self.get_serializer(instance).data

    def perform_create(self, serializer):
        with db_transaction.atomic():
            obj = serializer.save(user=self.request.user)
            services.log_change(
                self.request.user,
                self.entity,
                obj.pk,
                "create",
                self.actor(),
                None,
                self.snapshot(obj),
            )

    def perform_update(self, serializer):
        with db_transaction.atomic():
            before = self.snapshot(serializer.instance)
            obj = serializer.save()
            services.log_change(
                self.request.user,
                self.entity,
                obj.pk,
                "update",
                self.actor(),
                before,
                self.snapshot(obj),
            )

    def perform_destroy(self, instance):
        with db_transaction.atomic():
            before, pk = self.snapshot(instance), instance.pk
            instance.delete()
            services.log_change(
                self.request.user, self.entity, pk, "delete", self.actor(), before, None
            )

    def handle_exception(self, exc):
        return with_conflict_code(super().handle_exception(exc), exc)


# --- categories ----------------------------------------------------------------------------


@extend_schema_view(
    list=extend_schema(
        parameters=[
            OpenApiParameter("kind", str, enum=["expense", "income"]),
            OpenApiParameter("include_archived", bool),
        ]
    )
)
class CategoryViewSet(LoggedModelViewSet):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer
    pagination_class = None
    entity = "category"
    api_key_scope = FINANCE
    api_key_actions = {"list"}

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action == "list":
            kind = self.request.query_params.get("kind")
            if kind:
                qs = qs.filter(kind=kind)
            if self.request.query_params.get("include_archived") != "true":
                qs = qs.filter(archived=False)
        return qs

    def list(self, request, *args, **kwargs):
        services.ensure_default_categories(request.user)
        return super().list(request, *args, **kwargs)

    def perform_destroy(self, instance):
        if instance.entries.exists() or instance.rules.exists():
            raise Conflict(
                "This category is used by entries. Archive it instead.", "category_in_use"
            )
        try:
            super().perform_destroy(instance)
        except ProtectedError as err:
            raise Conflict(
                "This category is in use. Archive it instead.", "category_in_use"
            ) from err


# --- transactions --------------------------------------------------------------------------


def parse_day(value: str, field: str) -> date:
    try:
        return date.fromisoformat(value[:10])
    except ValueError as err:
        raise serializers.ValidationError({field: ["Use YYYY-MM-DD."]}) from err


@extend_schema_view(
    list=extend_schema(
        parameters=[
            OpenApiParameter("from", str, description="First day (YYYY-MM-DD, inclusive)"),
            OpenApiParameter("to", str, description="Last day (YYYY-MM-DD, inclusive)"),
            OpenApiParameter("kind", str, enum=["expense", "income"]),
            OpenApiParameter("category", int),
            OpenApiParameter("tag", str),
            OpenApiParameter("q", str, description="Search merchant and note"),
            OpenApiParameter("deleted", bool, description="true = trash only"),
        ],
        responses=TransactionReadSerializer(many=True),
    ),
    retrieve=extend_schema(responses=TransactionReadSerializer),
    create=extend_schema(
        request=TransactionWriteSerializer, responses={201: TransactionReadSerializer}
    ),
    partial_update=extend_schema(
        request=TransactionWriteSerializer, responses=TransactionReadSerializer
    ),
)
class TransactionViewSet(
    OwnedQuerysetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    queryset = Transaction.objects.select_related("category")
    pagination_class = StandardPagination
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]
    api_key_scope = FINANCE
    api_key_actions = {"list", "retrieve", "create", "partial_update", "destroy", "restore"}

    def get_serializer_class(self):
        if self.action in ("create", "partial_update"):
            return TransactionWriteSerializer
        return TransactionReadSerializer

    def actor(self):
        return services.Actor.from_request(self.request)

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action != "list":
            return qs
        p = self.request.query_params
        user = self.request.user
        qs = qs.filter(deleted_at__isnull=p.get("deleted") != "true")
        if p.get("from"):
            qs = qs.filter(occurred_at__gte=services.day_start(user, parse_day(p["from"], "from")))
        if p.get("to"):
            last = parse_day(p["to"], "to")
            qs = qs.filter(occurred_at__lt=services.day_start(user, last + timedelta(days=1)))
        if p.get("kind"):
            qs = qs.filter(kind=p["kind"])
        if p.get("category"):
            try:
                qs = qs.filter(category_id=int(p["category"]))
            except ValueError as err:
                raise serializers.ValidationError({"category": ["Must be a number."]}) from err
        if p.get("tag"):
            qs = qs.filter(tags__contains=[p["tag"].strip().lower()])
        if p.get("q"):
            qs = qs.filter(Q(merchant__icontains=p["q"]) | Q(note__icontains=p["q"]))
        return qs

    def list(self, request, *args, **kwargs):
        services.ensure_default_categories(request.user)
        services.generate_due_entries(request.user)
        return super().list(request, *args, **kwargs)

    def create(self, request, *args, **kwargs):
        # A script's very first call may be a create, so make sure categories exist.
        services.ensure_default_categories(request.user)
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        actor = self.actor()
        extra = {"user": self.request.user, "created_via": Transaction.VIA_APP}
        if actor.api_key:
            extra.update(
                created_via=Transaction.VIA_API_KEY,
                api_key=actor.api_key,
                api_key_name=actor.api_key.name,
            )
        data = dict(serializer.validated_data)
        data.setdefault("occurred_at", timezone.now())
        with db_transaction.atomic():
            obj = Transaction.objects.create(**data, **extra)
            serializer.instance = obj
            services.log_change(
                obj.user,
                "transaction",
                obj.pk,
                "create",
                actor,
                None,
                TransactionReadSerializer(obj).data,
            )

    def perform_update(self, serializer):
        obj: Transaction = serializer.instance
        if obj.deleted_at is not None:
            raise Conflict("This entry is in the trash. Restore it first.", "in_trash")
        with db_transaction.atomic():
            before = TransactionReadSerializer(obj).data
            for field, value in serializer.validated_data.items():
                setattr(obj, field, value)
            obj.save()
            services.log_change(
                obj.user,
                "transaction",
                obj.pk,
                "update",
                self.actor(),
                before,
                TransactionReadSerializer(obj).data,
            )

    def perform_destroy(self, instance: Transaction):
        if instance.deleted_at is not None:
            return  # already in the trash
        with db_transaction.atomic():
            before = TransactionReadSerializer(instance).data
            instance.deleted_at = timezone.now()
            instance.save(update_fields=["deleted_at", "updated_at"])
            services.log_change(
                instance.user,
                "transaction",
                instance.pk,
                "delete",
                self.actor(),
                before,
                TransactionReadSerializer(instance).data,
            )

    @extend_schema(request=None, responses=TransactionReadSerializer)
    @action(detail=True, methods=["post"])
    def restore(self, request: Request, pk=None) -> Response:
        obj = self.get_object()
        if obj.deleted_at is not None:
            with db_transaction.atomic():
                before = TransactionReadSerializer(obj).data
                obj.deleted_at = None
                obj.save(update_fields=["deleted_at", "updated_at"])
                services.log_change(
                    obj.user,
                    "transaction",
                    obj.pk,
                    "restore",
                    self.actor(),
                    before,
                    TransactionReadSerializer(obj).data,
                )
        return Response(TransactionReadSerializer(obj).data)

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=["delete"])
    def purge(self, request: Request, pk=None) -> Response:
        obj = self.get_object()
        if obj.deleted_at is None:
            raise Conflict("Move the entry to the trash first.", "not_in_trash")
        with db_transaction.atomic():
            before, entry_id = TransactionReadSerializer(obj).data, obj.pk
            obj.delete()
            services.log_change(
                request.user, "transaction", entry_id, "purge", self.actor(), before, None
            )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def handle_exception(self, exc):
        return with_conflict_code(super().handle_exception(exc), exc)


# --- budgets, recurring rules, change log --------------------------------------------------


class BudgetViewSet(LoggedModelViewSet):
    queryset = Budget.objects.select_related("category")
    serializer_class = BudgetSerializer
    pagination_class = None
    entity = "budget"


class RecurringRuleViewSet(LoggedModelViewSet):
    """Deleting a rule keeps the entries it already made (their link is cleared)."""

    queryset = RecurringRule.objects.select_related("category")
    serializer_class = RecurringRuleSerializer
    pagination_class = StandardPagination
    entity = "recurring_rule"


@extend_schema_view(
    list=extend_schema(
        parameters=[
            OpenApiParameter("entity", str, enum=ChangeLog.ENTITIES),
            OpenApiParameter("entity_id", int),
        ]
    )
)
class ChangeLogViewSet(OwnedQuerysetMixin, viewsets.ReadOnlyModelViewSet):
    queryset = ChangeLog.objects.all()
    serializer_class = ChangeLogSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        qs = super().get_queryset()
        p = self.request.query_params
        if p.get("entity"):
            qs = qs.filter(entity=p["entity"])
        if p.get("entity_id"):
            try:
                qs = qs.filter(entity_id=int(p["entity_id"]))
            except ValueError as err:
                raise serializers.ValidationError({"entity_id": ["Must be a number."]}) from err
        return qs


# --- summary -------------------------------------------------------------------------------


class SummaryView(APIView):
    api_key_scope = FINANCE

    @extend_schema(
        summary="Income, spending and budgets for one month",
        parameters=[OpenApiParameter("month", str, description="YYYY-MM (default: this month)")],
        responses={200: dict},
    )
    def get(self, request: Request) -> Response:
        user = request.user
        raw = request.query_params.get("month")
        if raw:
            try:
                year, month = (int(x) for x in raw.split("-"))
                date(year, month, 1)
            except ValueError as err:
                raise serializers.ValidationError({"month": ["Use YYYY-MM."]}) from err
        else:
            today = services.local_today(user)
            year, month = today.year, today.month
        services.ensure_default_categories(user)
        services.generate_due_entries(user)
        return Response(services.month_summary(user, year, month))
