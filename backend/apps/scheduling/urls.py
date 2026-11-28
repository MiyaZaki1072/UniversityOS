from django.urls import path

from .views import (
    CalendarDetailView,
    CalendarListCreateView,
    EventDetailView,
    EventListCreateView,
)

urlpatterns = [
    path("calendars/", CalendarListCreateView.as_view(), name="calendar-list"),
    path("calendars/<int:pk>/", CalendarDetailView.as_view(), name="calendar-detail"),
    path("events/", EventListCreateView.as_view(), name="event-list"),
    path("events/<int:pk>/", EventDetailView.as_view(), name="event-detail"),
]
