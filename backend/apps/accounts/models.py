import hashlib
import secrets

from django.conf import settings
from django.db import models
from django.db.models.functions import Lower

TOKEN_PREFIX = "lfo_"
SCOPES = ("finance",)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class ApiKey(models.Model):
    """A secret key that lets a script or home-server service call part of the API.

    Only a SHA-256 hash of the key is stored; the key itself is shown once, at creation.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="api_keys"
    )
    name = models.CharField(max_length=60)
    prefix = models.CharField(max_length=12, db_index=True)
    key_hash = models.CharField(max_length=64, unique=True)
    scopes = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        constraints = [
            models.UniqueConstraint(
                Lower("name"),
                "user",
                condition=models.Q(revoked_at__isnull=True),
                name="apikey_unique_active_name_per_user",
            )
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.prefix}…)"

    @classmethod
    def issue(cls, user, name: str, scopes: list[str]) -> tuple["ApiKey", str]:
        """Create a key and return it with the plain token (never stored)."""
        token = TOKEN_PREFIX + secrets.token_urlsafe(30)
        key = cls.objects.create(
            user=user, name=name, prefix=token[:12], key_hash=hash_token(token), scopes=scopes
        )
        return key, token
