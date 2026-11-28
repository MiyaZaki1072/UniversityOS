from rest_framework.throttling import SimpleRateThrottle

from apps.accounts.models import ApiKey


class ApiKeyRateThrottle(SimpleRateThrottle):
    """Rate limit per API key (scope `api_key`). Session requests are not counted."""

    scope = "api_key"

    def get_cache_key(self, request, view):
        if not isinstance(getattr(request, "auth", None), ApiKey):
            return None
        return self.cache_format % {"scope": self.scope, "ident": request.auth.pk}
