"""The signed-in user's cross-site profile, independent of account role."""
from django.db.models import Prefetch
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from formations.learning import learning_progress
from formations.models import ClassSession, Enrollment, WishlistEntry
from store.invoices import invoice_path
from store.models import Sale, Wishlist, WishlistItem


def course_data(target):
    kind = "program" if target._meta.model_name == "program" else "formation"
    return {
        "id": target.pk, "title": target.title, "title_ar": target.title_ar,
        "url": f"/courses/{kind}/{target.slug}/" if target.is_published else None,
    }


@method_decorator(never_cache, name="dispatch")
class AccountProfileView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student = getattr(user, "student_profile", None)
        customer = getattr(user, "customer_profile", None)
        applications = []
        interests = []
        if student:
            enrollments = Enrollment.objects.filter(student=student).select_related(
                "season__formation", "season__program", "group", "certificate",
            ).prefetch_related(
                "courses", "attendance_records",
                Prefetch("season__class_sessions", queryset=ClassSession.objects.select_related(
                    "teacher", "group",
                ).order_by("date", "starts_at", "session_number"), to_attr="profile_sessions"),
            )
            for enrollment in enrollments:
                season = enrollment.season
                target = season.formation if season.formation_id else season.program
                sessions = [row for row in season.profile_sessions
                            if row.group_id is None or row.group_id == enrollment.group_id]
                applications.append({
                    "id": enrollment.pk, "course": course_data(target),
                    "courses": [course_data(course) for course in enrollment.courses.all()],
                    "season_name": season.name, "season_name_ar": season.name_ar,
                    "season_status": season.status,
                    "starts_on": season.starts_on, "ends_on": season.ends_on,
                    "group_name": enrollment.group.name if enrollment.group_id else "",
                    "group_name_ar": enrollment.group.name_ar if enrollment.group_id else "",
                    "status": enrollment.status, "status_label": enrollment.get_status_display(),
                    "applied_at": enrollment.applied_at,
                    "progress": learning_progress(enrollment, sessions=sessions),
                })
            interests = [{
                "id": row.pk, "course": course_data(row.formation if row.formation_id else row.program),
                "saved_at": row.created_at,
            } for row in WishlistEntry.objects.filter(student=student).select_related("formation", "program")]

        # Filter by the authenticated user even for staff accounts.
        orders = [{
            "id": sale.pk, "reference": sale.reference, "created_at": sale.created_at,
            "status": sale.status, "status_label": sale.get_status_display(),
            "payment_status": sale.get_payment_status_display(),
            "fulfillment": sale.get_fulfillment_method_display(),
            "currency": sale.currency, "total": str(sale.total),
            "invoice_url": invoice_path(sale), "download_url": invoice_path(sale, download=True),
            "items": [{
                "id": item.pk, "name": item.product_name, "quantity": item.quantity,
                "reference": item.product_reference, "unit_price": str(item.final_unit_price),
            } for item in sale.items.all()],
        } for sale in Sale.objects.filter(customer=user).prefetch_related("items")]
        wishlists = [{
            "id": wishlist.pk, "name": wishlist.name,
            "items": [{
                "id": item.pk, "name": item.product.name, "name_ar": item.product.name_ar,
                "quantity": item.quantity, "unit_price": str(item.product.price),
                "url": f"/store/product/{item.product_id}/", "in_stock": item.product.quantity > 0,
            } for item in wishlist.items.all()],
        } for wishlist in Wishlist.objects.filter(customer=user).prefetch_related(
            Prefetch("items", queryset=WishlistItem.objects.select_related("product")),
        )]
        return Response({
            "user": {
                "name": user.get_full_name() or user.username, "username": user.username,
                "email": user.email, "phone": student.phone_number if student else customer.phone if customer else "",
                "joined_at": user.date_joined, "is_student": student is not None,
                "is_customer": customer is not None,
            },
            "applications": applications, "interests": interests,
            "orders": orders, "wishlists": wishlists,
        })
