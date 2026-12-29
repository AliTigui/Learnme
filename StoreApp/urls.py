"""
URL configuration for StoreApp project.
"""
from django.contrib import admin
from django.urls import path, include, re_path
from django.conf import settings
from django.views.static import serve as media_serve
from django.shortcuts import render, redirect
from rest_framework_simplejwt.views import (
    TokenObtainPairView,
    TokenRefreshView,
)

from .health import healthz
from index.account import AccountView, AccountRegisterView, AccountSessionView, AccountLogoutView, AccountPasswordView
from index.profile import AccountProfileView


def hub_view(request):
    """Main admin dashboard – links to all management workspaces."""
    if not request.user.is_authenticated:
        return redirect(f"/admin/django/login/?next=/admin/")
    if not (request.user.is_staff or request.user.is_superuser):
        return redirect("/courses/")

    context = {
        "user": request.user,
        "is_superuser": request.user.is_superuser,
        "pending_applications": 0,
        "active_seasons": 0,
        "open_tasks": 0,
        "low_stock": 0,
    }
    try:
        from formations.models import Enrollment, Season
        context["pending_applications"] = Enrollment.objects.filter(
            status__in=["APPLIED", "CONTACTED", "SELECTED", "PAYMENT_PENDING"]
        ).count()
        context["active_seasons"] = Season.objects.filter(status__in=["OPEN", "STARTED"]).count()
    except Exception:
        pass
    try:
        from management.models import Task
        context["open_tasks"] = Task.objects.filter(is_completed=False).count()
    except Exception:
        pass
    try:
        from stock.models import Product
        context["low_stock"] = Product.objects.filter(quantity__lte=5).count()
    except Exception:
        pass
    return render(request, "admin_hub/hub.html", context)


urlpatterns = [
    path("healthz/", healthz, name="healthz"),
    # Custom admin hub (staff & superusers)
    path("admin/", hub_view, name="admin-hub"),
    # Django admin relocated to /admin/django/
    path("admin/django/", admin.site.urls),
    path("store/", include("store.urls")),
    path("stock/", include("stock.urls")),
    path("courses/", include("formations.urls")),
    path("formations/", include("formations.urls", namespace="formations-legacy")),
    path("articles/", include("articles.urls")),
    path("management/", include("management.urls")),
    path("exports/", include("exports.urls")),
    path("api/token/", TokenObtainPairView.as_view(), name="token-obtain"),
    path("api/register/", AccountRegisterView.as_view(), name="site-register"),
    path("api/account/", AccountView.as_view(), name="site-account"),
    path("api/account/profile/", AccountProfileView.as_view(), name="site-profile"),
    path("api/account/session/", AccountSessionView.as_view(), name="site-session"),
    path("api/account/logout/", AccountLogoutView.as_view(), name="site-logout"),
    path("api/account/password/", AccountPasswordView.as_view(), name="site-password"),
    path("api/token/refresh/", TokenRefreshView.as_view(), name="token-refresh"),
    path("", include("index.urls")),
]

if settings.SERVE_MEDIA:
    urlpatterns += [
        re_path(
            r"^media/(?P<path>.*)$",
            media_serve,
            {"document_root": settings.MEDIA_ROOT},
            name="media",
        ),
    ]
