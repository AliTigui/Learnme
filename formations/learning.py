from django.db.models import Q
from django.urls import reverse
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import Attendance, Certificate, Enrollment


def enrollment_sessions(enrollment):
    return enrollment.season.class_sessions.filter(
        Q(group__isnull=True) | Q(group_id=enrollment.group_id)
    ).select_related("teacher", "group").order_by("date", "starts_at", "session_number")


def certificate_data(certificate):
    return {
        "url": reverse("formations:certificate", kwargs={"token": certificate.token}),
        "download_url": reverse("formations:certificate-download", kwargs={"token": certificate.token}),
        "issued_at": certificate.issued_at,
    }


def issue_certificate(enrollment, actor):
    if enrollment.status != Enrollment.Status.COMPLETED:
        raise ValidationError("Complete the enrollment before issuing a certificate.")
    certificate, _ = Certificate.objects.get_or_create(
        enrollment=enrollment,
        defaults={
            "student_name": enrollment.student.user.get_full_name() or enrollment.student.user.username,
            "course_title": enrollment.season.target_title,
            "season_name": enrollment.season.name,
            "group_name": enrollment.group.name if enrollment.group_id else "",
            "starts_on": enrollment.season.starts_on,
            "ends_on": enrollment.season.ends_on,
            "issued_by": actor,
        },
    )
    return certificate


def learning_progress(enrollment):
    sessions = list(enrollment_sessions(enrollment))
    attendance = {row.session_id: row.status for row in enrollment.attendance_records.all()}
    now = timezone.localtime()
    completed = [session for session in sessions if session.is_completed]
    rows = [{
        "id": session.pk, "session_number": session.session_number,
        "date": session.date, "starts_at": session.starts_at, "ends_at": session.ends_at,
        "topic": session.topic, "teacher_name": session.teacher.name if session.teacher_id else "",
        "group_name": session.group.name if session.group_id else "All groups",
        "is_completed": session.is_completed, "attendance": attendance.get(session.pk),
    } for session in sessions]
    upcoming = [row for row in rows if not row["is_completed"] and (
        row["date"] > now.date() or (
            row["date"] == now.date() and (
                (row["ends_at"] or row["starts_at"]) is None
                or (row["ends_at"] or row["starts_at"]) > now.time()
            )
        )
    )]
    inactive = (
        enrollment.status in ["REJECTED", "WITHDRAWN", "LEFT", "COMPLETED"]
        or enrollment.season.status == "CANCELLED"
        or (enrollment.group_id and enrollment.group.status in ["CANCELLED", "COMPLETED"])
    )
    certificate = getattr(enrollment, "certificate", None)
    return {
        "total_sessions": len(sessions), "completed_sessions": len(completed),
        "progress_percent": round(len(completed) / len(sessions) * 100) if sessions else 0,
        "attended_sessions": sum(attendance.get(session.pk) in [Attendance.Status.PRESENT, Attendance.Status.LATE] for session in completed),
        "completed_hours": str(sum(session.hours or 0 for session in completed)),
        "next_class": upcoming[0] if upcoming and not inactive else None,
        "sessions": rows, "certificate": certificate_data(certificate) if certificate else None,
    }
