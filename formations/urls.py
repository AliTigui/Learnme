from django.urls import include, path
from rest_framework.routers import DefaultRouter
from . import views
from .certificates import certificate_view

app_name = 'formations'
from .api import (
    AttendanceViewSet,
    CategoryViewSet,
    ClassSessionViewSet,
    EnrollmentViewSet,
    FormationViewSet,
    PaymentViewSet,
    ProgramViewSet,
    SeasonViewSet,
    SeasonGroupViewSet,
    StudentMeView,
    StudentRegistrationView,
    StudentViewSet,
    TagViewSet,
    TeacherViewSet,
    WishlistViewSet,
)

router = DefaultRouter()
router.register("teachers", TeacherViewSet, basename="teacher")
router.register("categories", CategoryViewSet, basename="formation-category")
router.register("tags", TagViewSet, basename="formation-tag")
router.register("catalog", FormationViewSet, basename="formation")
router.register("programs", ProgramViewSet, basename="program")
router.register("seasons", SeasonViewSet, basename="season")
router.register("groups", SeasonGroupViewSet, basename="season-group")
router.register("students", StudentViewSet, basename="student")
router.register("wishlist", WishlistViewSet, basename="wishlist")
router.register("enrollments", EnrollmentViewSet, basename="enrollment")
router.register("payments", PaymentViewSet, basename="payment")
router.register("sessions", ClassSessionViewSet, basename="class-session")
router.register("attendance", AttendanceViewSet, basename="attendance")

urlpatterns = [
    path("certificates/<uuid:token>/", certificate_view, name="certificate"),
    path("certificates/<uuid:token>/download/", certificate_view, {"download": True}, name="certificate-download"),
    path("payments/<int:pk>/proforma/", views.payment_proforma, name="payment-proforma"),
    path("payments/<int:pk>/proforma/pdf/", views.payment_proforma_pdf, name="payment-proforma-pdf"),
    path("api/students/register/", StudentRegistrationView.as_view(), name="student-register"),
    path("api/students/me/", StudentMeView.as_view(), name="student-me"),
    path("api/", include(router.urls)),
    # Friendly deep links for sharing a formation or program; rendered by the SPA.
    path("formation/<slug:slug>/", views.index, name="formation-detail"),
    path("program/<slug:slug>/", views.index, name="program-detail"),
    path('', views.index, name='index'),
]
