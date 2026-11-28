"""Ownership helpers: every queryset is limited to the requesting user's rows."""

from django.db import models
from rest_framework import serializers


class OwnedQuerysetMixin:
    """Limit a view's queryset to rows owned by request.user.

    Set `owner_path` to the lookup that reaches the user, e.g. "user" or "calendar__user".
    Rows owned by someone else are simply not found, so detail views return 404.
    """

    owner_path = "user"

    def get_queryset(self):
        qs = super().get_queryset()
        return qs.filter(**{self.owner_path: self.request.user})


def validate_owned_fk(
    model: type[models.Model], pk, user, owner_path: str = "user", field: str | None = None
):
    """Return the `model` row with `pk` if `user` owns it, else raise a validation error.

    Use it for foreign keys sent by the client so nobody can point at another user's row.
    The error does not reveal whether the row exists.
    """
    obj = model.objects.filter(pk=pk, **{owner_path: user}).first()
    if obj is None:
        message = "Not found."
        raise serializers.ValidationError({field: [message]} if field else message)
    return obj
