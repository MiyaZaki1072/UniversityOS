from rest_framework import serializers

from .models import ApiKey


class ApiKeySerializer(serializers.ModelSerializer):
    class Meta:
        model = ApiKey
        fields = ["id", "name", "prefix", "scopes", "created_at", "last_used_at"]
        read_only_fields = ["id", "prefix", "scopes", "created_at", "last_used_at"]

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        user = self.context["request"].user
        if ApiKey.objects.filter(user=user, revoked_at__isnull=True, name__iexact=value).exists():
            raise serializers.ValidationError("You already have a key with this name.")
        return value


class ApiKeyCreatedSerializer(ApiKeySerializer):
    token = serializers.CharField(read_only=True)

    class Meta(ApiKeySerializer.Meta):
        fields = [*ApiKeySerializer.Meta.fields, "token"]
