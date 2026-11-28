import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.accounts.models import ApiKey, hash_token

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _clear_throttle_cache():
    cache.clear()


@pytest.fixture
def user():
    return get_user_model().objects.create_user("freyr", password="correct-horse-1")


@pytest.fixture
def other():
    return get_user_model().objects.create_user("other", password="correct-horse-2")


@pytest.fixture
def session(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


def key_client(token: str) -> APIClient:
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return c


@pytest.fixture
def token(user):
    _, token = ApiKey.issue(user, "home bot", ["finance"])
    return token


# --- managing keys -------------------------------------------------------------------------


def test_create_key_returns_token_once_and_stores_only_hash(session, user):
    r = session.post("/api/v1/auth/api-keys/", {"name": "home bot"}, format="json")
    assert r.status_code == 201
    token = r.data["token"]
    assert token.startswith("lfo_") and len(token) >= 40
    assert r.data["prefix"] == token[:12]
    key = ApiKey.objects.get(user=user)
    assert key.key_hash == hash_token(token)
    assert token not in str(ApiKey.objects.filter(pk=key.pk).values().first())

    listed = session.get("/api/v1/auth/api-keys/")
    assert listed.status_code == 200
    assert [k["name"] for k in listed.data] == ["home bot"]
    assert "token" not in listed.data[0]


def test_create_key_validation(session):
    assert session.post("/api/v1/auth/api-keys/", {"name": "  "}, format="json").status_code == 400
    session.post("/api/v1/auth/api-keys/", {"name": "Bot"}, format="json")
    r = session.post("/api/v1/auth/api-keys/", {"name": "bot"}, format="json")
    assert r.status_code == 400
    assert "name" in r.data["fields"]


def test_key_endpoints_need_login():
    assert APIClient().get("/api/v1/auth/api-keys/").status_code == 403


def test_revoke_key(session, user, token):
    key = ApiKey.objects.get(user=user)
    assert session.delete(f"/api/v1/auth/api-keys/{key.pk}/").status_code == 204
    assert session.get("/api/v1/auth/api-keys/").data == []
    assert key_client(token).get("/api/v1/finance/summary/").status_code == 401


def test_revoke_other_users_key_is_404(session, other):
    key, _ = ApiKey.issue(other, "theirs", ["finance"])
    assert session.delete(f"/api/v1/auth/api-keys/{key.pk}/").status_code == 404
    key.refresh_from_db()
    assert key.revoked_at is None


def test_name_can_be_reused_after_revoke(session, user):
    key, _ = ApiKey.issue(user, "bot", ["finance"])
    session.delete(f"/api/v1/auth/api-keys/{key.pk}/")
    assert session.post("/api/v1/auth/api-keys/", {"name": "bot"}, format="json").status_code == 201


# --- authenticating with a key -------------------------------------------------------------


def test_valid_key_reaches_finance_and_records_use(user, token):
    r = key_client(token).get("/api/v1/finance/summary/")
    assert r.status_code == 200
    assert ApiKey.objects.get(user=user).last_used_at is not None


@pytest.mark.parametrize(
    "header",
    ["Bearer lfo_wrong", "Bearer nonsense", "Bearer", "Bearer a b", "Bearer lfo_" + "x" * 40],
)
def test_bad_key_is_401(token, header):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=header)
    r = c.get("/api/v1/finance/summary/")
    assert r.status_code == 401
    assert r.data["code"] == "not_authenticated"


def test_key_with_right_prefix_but_wrong_secret_is_401(token):
    forged = token[:12] + "A" * (len(token) - 12)
    assert key_client(forged).get("/api/v1/finance/summary/").status_code == 401


def test_key_for_inactive_user_is_401(user, token):
    user.is_active = False
    user.save()
    assert key_client(token).get("/api/v1/finance/summary/").status_code == 401


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/v1/auth/me/"),
        ("get", "/api/v1/auth/api-keys/"),
        ("post", "/api/v1/auth/api-keys/"),
        ("post", "/api/v1/auth/logout/"),
        ("get", "/api/v1/planner/state/"),
        ("get", "/api/v1/planner/calendar-feed/"),
        ("get", "/api/v1/finance/budgets/"),
        ("get", "/api/v1/finance/recurring/"),
        ("get", "/api/v1/finance/changes/"),
        ("post", "/api/v1/finance/categories/"),
    ],
)
def test_key_cannot_reach_other_endpoints(token, method, path):
    r = getattr(key_client(token), method)(path, {}, format="json")
    assert r.status_code == 403
    assert r.data["code"] == "permission_denied"


def test_key_cannot_purge(user, token):
    c = key_client(token)
    created = c.post(
        "/api/v1/finance/transactions/",
        {"kind": "expense", "amount": "10.00", "category_name": "Food"},
        format="json",
    )
    assert created.status_code == 201
    entry = created.data["id"]
    assert c.delete(f"/api/v1/finance/transactions/{entry}/").status_code == 204
    assert c.delete(f"/api/v1/finance/transactions/{entry}/purge/").status_code == 403


def test_key_needs_no_csrf(token):
    c = APIClient(enforce_csrf_checks=True)
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    r = c.post(
        "/api/v1/finance/transactions/",
        {"kind": "expense", "amount": "5.00", "category_name": "food"},
        format="json",
    )
    assert r.status_code == 201


def test_key_is_throttled(monkeypatch, token):
    from common.throttling import ApiKeyRateThrottle

    monkeypatch.setattr(ApiKeyRateThrottle, "THROTTLE_RATES", {"api_key": "3/min"})
    c = key_client(token)
    codes = [c.get("/api/v1/finance/summary/").status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
