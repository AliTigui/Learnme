"""Stable invoice links shared by the order history, online page and printed QR."""
from django.core import signing
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.views.decorators.http import require_safe

from .models import Proforma, Sale


def invoice_path(sale, *, download=False):
    token = signing.Signer(salt="store.sale-invoice").sign(str(sale.pk))
    return reverse("store:invoice-download" if download else "store:invoice", kwargs={"token": token})

def proforma_path(proforma, *, download=False):
    token = signing.Signer(salt="store.proforma-document").sign(str(proforma.pk))
    return reverse("store:proforma-download" if download else "store:proforma-document", kwargs={"token": token})


def invoice_qr(url):
    from reportlab.graphics.barcode.qr import QrCodeWidget
    from reportlab.graphics.shapes import Drawing, Rect
    from reportlab.lib import colors

    size = 112
    drawing = Drawing(size, size)
    drawing.add(Rect(0, 0, size, size, fillColor=colors.white, strokeColor=None))
    drawing.add(QrCodeWidget(url, barWidth=size, barHeight=size, barBorder=4))
    return drawing


@require_safe
def invoice_view(request, token, download=False):
    from .api import _document_response

    try:
        sale_id = int(signing.Signer(salt="store.sale-invoice").unsign(token))
    except (signing.BadSignature, ValueError):
        raise Http404("Invoice not found.")
    sale = get_object_or_404(Sale.objects.prefetch_related("items", "payments"), pk=sale_id)
    return _document_response(sale, "invoice", as_pdf=download, request=request, attachment=download)


@require_safe
def proforma_view(request, token, download=False):
    from .api import _document_response

    try:
        proforma_id = int(signing.Signer(salt="store.proforma-document").unsign(token))
    except (signing.BadSignature, ValueError):
        raise Http404("Quotation not found.")
    proforma = get_object_or_404(
        Proforma.objects.select_related("customer__customer_profile").prefetch_related("items__product"),
        pk=proforma_id,
    )
    return _document_response(proforma, "proforma", as_pdf=download, request=request, attachment=download)
