"""API key authentication for scripts and services (header `Authorization: Bearer <key>`)."""

import hmac
from datetime import timedelta

from django.utils import timezone
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from rest_framework import exceptions
from rest_framework.authentication import BaseAuthentication, get_authorization_header

from apps.accounts.models import TOKEN_PREFIX, ApiKey, hash_token

LAST_USED_RESOLUTION = timedelta(minutes=1)


class InvalidApiKey(exceptions.APIException):
    """401 for a bad key.

    Not an AuthenticationFailed subclass on purpose: DRF turns those into 403 when session
    auth comes first, and a script needs to see 401 to know its key is wrong.
    """

    status_code = 401
    default_detail = "Invalid API key."
    default_code = "not_authenticated"


class ApiKeyAuthentication(BaseAuthentication):
    """Authenticate with an API key and enforce its scope on the view it calls.

    A view opts in with `api_key_scope = "<scope>"`; a ViewSet may also limit the actions a
    key can use with `api_key_actions = {...}`. Every other view refuses keys with 403, no
    matter what its own permission classes say. Session requests are not affected.
    """

    keyword = b"bearer"

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if not parts or parts[0].lower() != self.keyword:
            return None
        if len(parts) != 2:
            raise InvalidApiKey("Invalid API key header.")
        try:
            token = parts[1].decode()
        except UnicodeDecodeError as err:
            raise InvalidApiKey("Invalid API key.") from err
        if not token.startswith(TOKEN_PREFIX):
            raise InvalidApiKey("Invalid API key.")

        digest = hash_token(token)
        key = (
            ApiKey.objects.select_related("user")
            .filter(prefix=token[:12], revoked_at__isnull=True)
            .first()
        )
        if key is None or not hmac.compare_digest(key.key_hash, digest):
            raise InvalidApiKey("Invalid API key.")
        if not key.user.is_active:
            raise InvalidApiKey("Invalid API key.")

        self._check_scope(request, key)

        now = timezone.now()
        if key.last_used_at is None or now - key.last_used_at > LAST_USED_RESOLUTION:
            ApiKey.objects.filter(pk=key.pk).update(last_used_at=now)
            key.last_used_at = now
        return key.user, key

    def authenticate_header(self, request):
        return "Bearer"

    @staticmethod
    def _check_scope(request, key: ApiKey) -> None:
        view = (getattr(request, "parser_context", None) or {}).get("view")
        scope = getattr(view, "api_key_scope", None)
        if scope is None or scope not in key.scopes:
            raise exceptions.PermissionDenied("This API key can't use this endpoint.")
        actions = getattr(view, "api_key_actions", None)
        if actions is not None and getattr(view, "action", None) not in actions:
            raise exceptions.PermissionDenied("This API key can't use this endpoint.")


def is_api_key_request(request) -> bool:
    return isinstance(getattr(request, "auth", None), ApiKey)


class ApiKeyAuthenticationScheme(OpenApiAuthenticationExtension):
    """Documents API keys in the OpenAPI schema as an HTTP bearer scheme."""

    target_class = "common.authentication.ApiKeyAuthentication"
    name = "apiKey"

    def get_security_definition(self, auto_schema):
        return {"type": "http", "scheme": "bearer", "description": "LifeOS API key (lfo_…)"}
