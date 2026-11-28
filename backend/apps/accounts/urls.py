from django.urls import path

from .views import (
    ApiKeyListCreateView,
    ApiKeyRevokeView,
    CsrfView,
    LoginView,
    LogoutView,
    MeView,
)

urlpatterns = [
    path("csrf/", CsrfView.as_view(), name="auth-csrf"),
    path("login/", LoginView.as_view(), name="auth-login"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("me/", MeView.as_view(), name="auth-me"),
    path("api-keys/", ApiKeyListCreateView.as_view(), name="auth-api-keys"),
    path("api-keys/<int:pk>/", ApiKeyRevokeView.as_view(), name="auth-api-key"),
]
