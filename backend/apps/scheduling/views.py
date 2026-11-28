"""Calendar and event CRUD views (spec §3.4)."""

from datetime import date

from django.db import IntegrityError
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    extend_schema,
    extend_schema_view,
    inline_serializer,
)
from rest_framework import generics, serializers, status
from rest_framework.request import Request
from rest_framework.response import Response

from common.mixins import OwnedQuerysetMixin
from common.pagination import StandardPagination
from common.timezone import user_tz

from . import occurrences
from .models import Calendar, Event
from .serializers import CalendarSerializer, EventSerializer
from .services import LastCalendarError, delete_calendar, ensure_default_calendar

ErrorResponseSerializer = inline_serializer(
    "CalendarErrorResponse",
    {
        "detail": serializers.CharField(),
        "code": serializers.CharField(),
        "fields": serializers.DictField(),
    },
)


@extend_schema_view(
    get=extend_schema(summary="List user calendars"),
    post=extend_schema(summary="Create a calendar"),
)
class CalendarListCreateView(OwnedQuerysetMixin, generics.ListCreateAPIView):
    queryset = Calendar.objects.all()
    serializer_class = CalendarSerializer
    pagination_class = None

    def list(self, request: Request, *args, **kwargs) -> Response:
        ensure_default_calendar(request.user)
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer: CalendarSerializer) -> None:
        try:
            serializer.save(user=self.request.user)
        except IntegrityError as exc:
            raise serializers.ValidationError(
                {"name": ["A calendar with this name already exists."]}
            ) from exc


@extend_schema_view(
    get=extend_schema(summary="Retrieve a calendar"),
    patch=extend_schema(summary="Update a calendar"),
    delete=extend_schema(
        summary="Delete a calendar",
        responses={204: None, 409: ErrorResponseSerializer},
    ),
)
class CalendarDetailView(OwnedQuerysetMixin, generics.RetrieveUpdateDestroyAPIView):
    queryset = Calendar.objects.all()
    serializer_class = CalendarSerializer
    http_method_names = ["get", "patch", "delete", "head", "options"]

    def perform_update(self, serializer: CalendarSerializer) -> None:
        try:
            serializer.save()
        except IntegrityError as exc:
            raise serializers.ValidationError(
                {"name": ["A calendar with this name already exists."]}
            ) from exc

    def destroy(self, request: Request, *args, **kwargs) -> Response:
        calendar = self.get_object()
        try:
            delete_calendar(calendar)
        except LastCalendarError as exc:
            return Response(
                {"detail": str(exc), "code": "last_calendar", "fields": {}},
                status=status.HTTP_409_CONFLICT,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    get=extend_schema(
        summary="List events (not expanded)",
        parameters=[
            OpenApiParameter(
                name="calendar",
                type=OpenApiTypes.INT,
                location=OpenApiParameter.QUERY,
                required=False,
                description="Filter events by calendar ID.",
            ),
        ],
    ),
    post=extend_schema(summary="Create an event or recurring series"),
)
class EventListCreateView(OwnedQuerysetMixin, generics.ListCreateAPIView):
    owner_path = "calendar__user"
    queryset = Event.objects.select_related("calendar")
    serializer_class = EventSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        qs = super().get_queryset()
        calendar_param = self.request.query_params.get("calendar")
        if calendar_param is not None and calendar_param != "":
            try:
                calendar_id = int(calendar_param)
            except ValueError as exc:
                raise serializers.ValidationError(
                    {"calendar": ["Must be a valid integer."]}
                ) from exc
            qs = qs.filter(calendar_id=calendar_id)
        return qs


@extend_schema_view(
    get=extend_schema(summary="Retrieve an event or recurring series"),
    patch=extend_schema(summary="Update an event or whole recurring series"),
    delete=extend_schema(summary="Delete an event or whole recurring series"),
)
class EventDetailView(OwnedQuerysetMixin, generics.RetrieveUpdateDestroyAPIView):
    owner_path = "calendar__user"
    queryset = Event.objects.select_related("calendar")
    serializer_class = EventSerializer
    http_method_names = ["get", "patch", "delete", "head", "options"]


# --- occurrences (expanded) and single-occurrence edits --------------------------------------


@extend_schema(
    summary="Expanded occurrences in a date range",
    parameters=[
        OpenApiParameter("from", OpenApiTypes.DATE, required=True, description="First day"),
        OpenApiParameter("to", OpenApiTypes.DATE, required=True, description="Day after the last"),
        OpenApiParameter("include_hidden", OpenApiTypes.BOOL),
    ],
    responses={200: OpenApiTypes.OBJECT},
)
class OccurrenceListView(generics.GenericAPIView):
    def get(self, request: Request) -> Response:
        p = request.query_params
        try:
            first = date.fromisoformat((p.get("from") or "")[:10])
            last = date.fromisoformat((p.get("to") or "")[:10])
        except ValueError as exc:
            raise serializers.ValidationError(
                {"from": ["Give from and to as YYYY-MM-DD."]}
            ) from exc
        ensure_default_calendar(request.user)
        data = occurrences.occurrences_for(
            request.user, first, last, include_hidden=p.get("include_hidden") == "true"
        )
        return Response(data)


OccurrenceEditSerializer = inline_serializer(
    "OccurrenceEdit",
    {
        "original_start": serializers.CharField(),
        "scope": serializers.ChoiceField(choices=["this", "following", "all"]),
        "changes": serializers.DictField(required=False),
    },
)


class EventOccurrenceView(OwnedQuerysetMixin, generics.GenericAPIView):
    owner_path = "calendar__user"
    queryset = Event.objects.select_related("calendar")

    @extend_schema(
        summary="Change one occurrence, this and following, or all",
        request=OccurrenceEditSerializer,
        responses={200: OpenApiTypes.OBJECT},
    )
    def patch(self, request: Request, pk: int) -> Response:
        event = self.get_object()
        tz = user_tz(request.user)
        scope = occurrences.validate_scope(request.data.get("scope"))
        original = occurrences.parse_original(event, request.data.get("original_start"), tz)
        changes = request.data.get("changes", {})
        ctx = self.get_serializer_context()
        if not event.rrule or scope == "all":
            return Response(occurrences.edit_all(event, original, changes, tz, ctx))
        if scope == "following":
            return Response(occurrences.edit_following(event, original, changes, tz, ctx))
        return Response(occurrences.edit_this(event, original, changes))

    @extend_schema(
        summary="Delete one occurrence, this and following, or all",
        request=OccurrenceEditSerializer,
        responses={204: None},
    )
    def delete(self, request: Request, pk: int) -> Response:
        event = self.get_object()
        tz = user_tz(request.user)
        scope = occurrences.validate_scope(request.data.get("scope"))
        original = occurrences.parse_original(event, request.data.get("original_start"), tz)
        occurrences.delete_occurrence(event, original, scope, tz)
        return Response(status=status.HTTP_204_NO_CONTENT)
