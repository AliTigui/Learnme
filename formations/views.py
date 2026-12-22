from io import BytesIO
from html import escape

from django.contrib.admin.views.decorators import staff_member_required
from django.http import HttpResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_safe

from .models import Payment


def index(request, **_kwargs):
    # /formation/<slug>/ and /program/<slug>/ are friendly share links that
    # render the same SPA; the React app reads the path and opens the item.
    return render(request, 'formations/index.html')


def _proforma_data(pk):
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
    return {
        "payment": payment,
        "enrollment": enrollment,
        "student_name": student.get_full_name() or student.username,
        "student_email": student.email,
        "student_phone": enrollment.student.phone_number,
        "target_title": season.target_title,
        "season_name": season.name,
        "group_name": enrollment.group.name if enrollment.group_id else "",
        "received_by": payment.received_by.get_full_name() or payment.received_by.username if payment.received_by_id else "",
        "issued_at": timezone.localtime(payment.received_at),
        "pdf_url": reverse("formations:payment-proforma-pdf", kwargs={"pk": payment.pk}),
    }


def _money(value):
    return f"{value:,.2f} DA"


def _proforma_pdf(data):
    """Build the payment proforma PDF in memory — never stored on the server."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    payment = data["payment"]
    enrollment = data["enrollment"]
    navy = colors.HexColor("#075477")
    blue = colors.HexColor("#087da4")
    muted = colors.HexColor("#647b86")
    line = colors.HexColor("#e1e9ee")
    pale = colors.HexColor("#f3f9fb")

    body = ParagraphStyle("body", fontName="Helvetica", fontSize=9.5, leading=14, textColor=colors.HexColor("#183447"))
    tiny = ParagraphStyle("tiny", parent=body, fontSize=8, leading=11, textColor=muted)
    label = ParagraphStyle("label", parent=body, fontSize=8, leading=11, textColor=blue, fontName="Helvetica-Bold")
    strong = ParagraphStyle("strong", parent=body, fontName="Helvetica-Bold", textColor=navy)
    heading = ParagraphStyle("heading", parent=strong, fontSize=20, leading=25)
    card_title = ParagraphStyle("card_title", parent=label, fontSize=8.5, textColor=muted)
    total_label = ParagraphStyle("total_label", parent=body, fontSize=9.5)
    total_value = ParagraphStyle("total_value", parent=strong, fontSize=9.5, alignment=2)
    grand_label = ParagraphStyle("grand_label", parent=strong, fontSize=11)
    grand_value = ParagraphStyle("grand_value", parent=strong, fontSize=11, alignment=2)

    def field_row(name, value):
        return [Paragraph(escape(name), tiny), Paragraph(escape(str(value or "—")), strong)]

    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer, pagesize=A4, leftMargin=18*mm, rightMargin=18*mm,
        topMargin=18*mm, bottomMargin=18*mm,
        title=f"Learn Me — Payment Receipt #{payment.id}",
        author="Learn Me",
    )

    story = [
        Paragraph("LEARN ME", ParagraphStyle("brand", parent=label, fontSize=10, textColor=blue)),
        Spacer(1, 2*mm),
        Paragraph("Payment Receipt / Proforma", heading),
        Spacer(1, 1.5*mm),
        Paragraph(f"Receipt #{payment.id} &nbsp;·&nbsp; Issued {data['issued_at']:%Y-%m-%d %H:%M}", tiny),
        Spacer(1, 4*mm),
        HRFlowable(width="100%", thickness=1.2, color=line, spaceAfter=5*mm),
    ]

    meta = Table(
        [[
            Paragraph(escape(payment.get_kind_display()), ParagraphStyle("badge", parent=strong, fontSize=9, textColor=colors.white, alignment=1)),
            Paragraph(f"<b>Status:</b> {escape(enrollment.payment_status.replace('_', ' '))}", ParagraphStyle("status", parent=body, alignment=2)),
        ]],
        colWidths=[55*mm, 119*mm],
        style=TableStyle([
            ("BACKGROUND", (0, 0), (0, 0), blue),
            ("BACKGROUND", (1, 0), (1, 0), pale),
            ("BOX", (0, 0), (-1, -1), 0.5, line),
            ("INNERGRID", (0, 0), (-1, -1), 0.5, line),
            ("LEFTPADDING", (0, 0), (-1, -1), 8),
            ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ("TOPPADDING", (0, 0), (-1, -1), 7),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]),
    )
    story += [meta, Spacer(1, 5*mm)]

    student_rows = [
        [Paragraph("STUDENT", card_title), ""],
        field_row("Name", data["student_name"]),
        field_row("Email", data["student_email"]),
        field_row("Phone", data["student_phone"]),
    ]
    course_rows = [
        [Paragraph("COURSE / SEASON", card_title), ""],
        field_row("Target", data["target_title"]),
        field_row("Season", data["season_name"]),
        field_row("Group", data["group_name"]),
    ]
    # Two side-by-side cards (ReportLab tables cannot be nested directly).
    card_style = TableStyle([
        ("SPAN", (0, 0), (-1, 0)),
        ("BACKGROUND", (0, 0), (-1, 0), pale),
        ("BOX", (0, 0), (-1, -1), 0.6, line),
        ("LINEBELOW", (0, 0), (-1, 0), 0.6, line),
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
        ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ])
    details = Table(
        [[Table(student_rows, colWidths=[22*mm, 61*mm], style=card_style), "",
          Table(course_rows, colWidths=[22*mm, 61*mm], style=card_style)]],
        colWidths=[85*mm, 4*mm, 85*mm],
        style=TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]),
    )
    story += [details, Spacer(1, 6*mm)]

    description = escape(payment.get_kind_display())
    if payment.note:
        description += f'<br/><font size="8" color="#647b86">{escape(payment.note)}</font>'
    items = Table(
        [
            [Paragraph("DESCRIPTION", label), Paragraph("METHOD", label), Paragraph("REFERENCE", label), Paragraph("AMOUNT", label)],
            [Paragraph(description, body), Paragraph(escape(payment.get_method_display()), body),
             Paragraph(escape(payment.reference or "—"), body), Paragraph(f"<b>{escape(_money(payment.amount))}</b>", strong)],
        ],
        colWidths=[78*mm, 32*mm, 36*mm, 28*mm],
        style=TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), pale),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, line),
            ("LINEBELOW", (0, 1), (-1, 1), 0.6, line),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 8),
            ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ("TOPPADDING", (0, 0), (-1, -1), 8),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ]),
    )
    story += [items, Spacer(1, 6*mm)]

    totals = Table(
        [
            [Paragraph("Total price", total_label), Paragraph(escape(_money(enrollment.price_at_enrollment)), total_value)],
            [Paragraph("Entrance fee", total_label), Paragraph(escape(_money(enrollment.entrance_fee_at_enrollment)), total_value)],
            [Paragraph("Total paid", total_label), Paragraph(escape(_money(enrollment.amount_paid)), total_value)],
            [Paragraph("Remaining to pay", grand_label), Paragraph(escape(_money(enrollment.balance_due)), grand_value)],
        ],
        colWidths=[100*mm, 54*mm],
        style=TableStyle([
            ("BACKGROUND", (0, -1), (-1, -1), pale),
            ("LINEABOVE", (0, 0), (-1, 0), 0.8, line),
            ("LINEBELOW", (0, 0), (-1, -2), 0.4, line),
            ("BOX", (0, -1), (-1, -1), 0.8, blue),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 7),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ]),
    )
    story += [Paragraph("PAYMENT SUMMARY", label), Spacer(1, 2*mm), totals, Spacer(1, 8*mm)]
    story += [
        HRFlowable(width="100%", thickness=0.6, color=line, spaceAfter=4*mm),
        Paragraph(f"Received by: {escape(data['received_by'] or '—')}", tiny),
        Spacer(1, 1.5*mm),
        Paragraph("This document confirms the payment recorded above. Remaining balance is due according to the season payment agreement.", tiny),
    ]

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(line)
        canvas.setLineWidth(0.5)
        canvas.line(18*mm, 14*mm, A4[0] - 18*mm, 14*mm)
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(muted)
        canvas.drawString(18*mm, 10*mm, "Learn Me · Payment Receipt / Proforma")
        canvas.drawRightString(A4[0] - 18*mm, 10*mm, f"Receipt #{payment.id} · Page {doc.page}")
        canvas.restoreState()

    document.build(story, onFirstPage=footer, onLaterPages=footer)
    return buffer.getvalue()


@require_safe
@staff_member_required
def payment_proforma(request, pk):
    data = _proforma_data(pk)
    response = render(request, "formations/payment_proforma.html", data)
    response["Cache-Control"] = "private, no-store"
    response["Referrer-Policy"] = "no-referrer"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response


@require_safe
@staff_member_required
def payment_proforma_pdf(request, pk):
    data = _proforma_data(pk)
    response = HttpResponse(_proforma_pdf(data), content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="Learn-Me-receipt-{pk}.pdf"'
    response["Cache-Control"] = "private, no-store"
    response["Referrer-Policy"] = "no-referrer"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response
