from io import BytesIO
from html import escape

from django.http import HttpResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.views.decorators.http import require_safe

from .models import Certificate


def certificate_qr(url, size=112):
    from reportlab.graphics.barcode.qr import QrCodeWidget
    from reportlab.graphics.shapes import Drawing, Rect
    from reportlab.lib import colors

    drawing = Drawing(size, size)
    drawing.add(Rect(0, 0, size, size, fillColor=colors.white, strokeColor=None))
    drawing.add(QrCodeWidget(url, barWidth=size, barHeight=size, barBorder=4))
    return drawing


def certificate_pdf(certificate, url):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    buffer = BytesIO()
    document = SimpleDocTemplate(buffer, pagesize=landscape(A4), leftMargin=24*mm, rightMargin=24*mm,
                                 topMargin=20*mm, bottomMargin=20*mm, title=f"Certificate — {certificate.student_name}")
    navy = colors.HexColor("#143e51")
    small = ParagraphStyle("small", fontName="Helvetica", fontSize=10, leading=15, alignment=1, textColor=navy)
    heading = ParagraphStyle("heading", parent=small, fontSize=28, leading=34, fontName="Helvetica-Bold")
    name = ParagraphStyle("name", parent=heading, fontSize=23, leading=28)
    course = ParagraphStyle("course", parent=name, fontSize=18, leading=24)
    story = [
        Paragraph("LEARN ME", course), Spacer(1, 5*mm),
        Paragraph("Certificate of completion", heading), Spacer(1, 5*mm),
        Paragraph("This certifies that", small), Spacer(1, 3*mm),
        Paragraph(escape(certificate.student_name), name), Spacer(1, 3*mm),
        Paragraph("has successfully completed", small),
        Paragraph(escape(certificate.course_title), course), Spacer(1, 4*mm),
        Paragraph(escape(f"{certificate.season_name} · {certificate.group_name}"), small),
        Paragraph(f"{certificate.starts_on:%d %b %Y} — {certificate.ends_on:%d %b %Y}", small),
        Paragraph(f"Issued {certificate.issued_at:%d %b %Y}", small), Spacer(1, 5*mm),
        Table([[certificate_qr(url), Paragraph(
            f'<b>Verify this certificate</b><br/><link href="{escape(url)}">{escape(url)}</link><br/>Certificate ID: {certificate.token}',
            ParagraphStyle("verification", parent=small, alignment=0, fontSize=9),
        )]], colWidths=[45*mm, 180*mm], style=TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE")])),
    ]

    def border(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(navy)
        canvas.setLineWidth(2)
        width, height = landscape(A4)
        canvas.rect(10*mm, 10*mm, width-20*mm, height-20*mm)
        canvas.restoreState()

    document.build(story, onFirstPage=border, onLaterPages=border)
    return buffer.getvalue()


@require_safe
def certificate_view(request, token, download=False):
    from reportlab.graphics import renderSVG

    certificate = get_object_or_404(Certificate, token=token, enrollment__status="COMPLETED")
    url = request.build_absolute_uri(reverse("formations:certificate", kwargs={"token": token}))
    if download:
        response = HttpResponse(certificate_pdf(certificate, url), content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="Learn-Me-certificate-{token}.pdf"'
    else:
        svg = renderSVG.drawToString(certificate_qr(url))
        response = render(request, "formations/certificate.html", {
            "certificate": certificate, "certificate_url": url,
            "qr_svg": svg[svg.index("<svg"):],
            "download_url": reverse("formations:certificate-download", kwargs={"token": token}),
        })
    response["Cache-Control"] = "private, no-store"
    response["Referrer-Policy"] = "no-referrer"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response
