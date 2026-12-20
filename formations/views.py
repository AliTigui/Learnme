from django.contrib.admin.views.decorators import staff_member_required
from django.shortcuts import get_object_or_404, render

from .models import Payment


def index(request, **_kwargs):
    # /formation/<slug>/ and /program/<slug>/ are friendly share links that
    # render the same SPA; the React app reads the path and opens the item.
    return render(request, 'formations/index.html')


@staff_member_required
def payment_proforma(request, pk):
    payment = get_object_or_404(
        Payment.objects.select_related(
            "enrollment__student__user",
            "enrollment__season__formation",
            "enrollment__season__program",
            "enrollment__group",
            "received_by",
        ),
        pk=pk,
    )
    enrollment = payment.enrollment
    student = enrollment.student.user
    season = enrollment.season
    return render(request, "formations/payment_proforma.html", {
        "payment": payment,
        "enrollment": enrollment,
        "student_name": student.get_full_name() or student.username,
        "student_email": student.email,
        "student_phone": enrollment.student.phone_number,
        "target_title": season.target_title,
        "season_name": season.name,
        "group_name": enrollment.group.name if enrollment.group_id else "",
        "received_by": payment.received_by.get_full_name() or payment.received_by.username if payment.received_by_id else "",
    })
