from datetime import datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from html import escape
import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import transaction
from django.db.models import F, Q, Sum, ExpressionWrapper, DecimalField, Count, Min, Max
from django.http import HttpResponse
from django.utils import timezone

from rest_framework import filters, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from stock.models import Block, Product, ProductCategory, Stock_Update

from .models import (
    Cart, CartItem, CustomerAddress, CustomerContact, CustomerProfile,
    Delivery, Payment, ProductPriceHistory, Proforma, ProformaItem,
    Sale, SaleItem, Wishlist, WishlistItem,
)
from .invoices import invoice_path, invoice_qr, proforma_path
from .serializers import (
    CartSerializer, CustomerAddressSerializer, CustomerContactSerializer,
    CustomerProfileSerializer, CustomerRegistrationSerializer,
    DeliverySerializer, PaymentCreateSerializer, PaymentSerializer,
    ProductPriceHistorySerializer, ProformaCreateSerializer,
    ProformaSerializer, PublicProductSerializer, PublicProductDetailSerializer, PublicWishlistSerializer,
    SaleCreateSerializer, SaleItemSerializer, SaleSerializer,
    StaffCustomerCreateSerializer, StaffProductSerializer, StaffProductSummarySerializer,
    StockMovementInputSerializer, WishlistItemSerializer, WishlistSerializer,
)

User = get_user_model()

# Visitors can build and share wishlists without an account. Their lists are
# grouped by an opaque, long-lived cookie value instead of a user account.
GUEST_WISHLIST_COOKIE = "learnme_store_guest"
GUEST_WISHLIST_COOKIE_AGE = 60 * 60 * 24 * 365 * 2


def _guest_wishlist_key(request):
    key = getattr(request, "_store_guest_key", None)
    if not key:
        key = request.COOKIES.get(GUEST_WISHLIST_COOKIE) or secrets.token_urlsafe(32)
        request._store_guest_key = key
    return key


# ---------------------------------------------------------------------------
# PERMISSIONS AND GENERAL HELPERS
# ---------------------------------------------------------------------------

class IsStoreStaff(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user and request.user.is_authenticated
            and (request.user.is_staff or request.user.is_superuser)
        )


class IsStoreCustomer(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user and request.user.is_authenticated
            and not request.user.is_staff and not request.user.is_superuser
        )


def _is_staff(user):
    return bool(user.is_authenticated and (user.is_staff or user.is_superuser))


def _customer_profile(user):
    profile = getattr(user, "customer_profile", None)
    if profile is None:
        raise ValidationError("A customer profile is required before using the customer store features.")
    return profile


def _active_cart(user, create=True):
    cart = Cart.objects.filter(customer=user, status=Cart.Status.ACTIVE).prefetch_related("items__product").first()
    if cart or not create:
        return cart
    return Cart.objects.create(customer=user)


def _money(value, field_name):
    try:
        amount = Decimal(str(value)).quantize(Decimal("0.01"))
    except (InvalidOperation, TypeError, ValueError):
        raise ValidationError({field_name: "Enter a valid monetary amount."})
    if amount < 0:
        raise ValidationError({field_name: "Amount cannot be negative."})
    return amount


def _customer_snapshot(user):
    if not user:
        return {"customer_name": "Walk-in customer", "customer_email": "", "customer_phone": "", "customer_company_name": ""}
    profile = getattr(user, "customer_profile", None)
    if profile and profile.customer_type == CustomerProfile.CustomerType.COMPANY:
        name = profile.company_name
    else:
        name = user.get_full_name() or user.get_username()
    return {
        "customer_name": name,
        "customer_email": user.email or "",
        "customer_phone": profile.phone if profile else "",
        "customer_company_name": profile.company_name if profile and profile.customer_type == CustomerProfile.CustomerType.COMPANY else "",
    }


def _record_cash_payment(sale, amount, actor, note=""):
    amount = _money(amount, "cash_received")
    if amount == 0:
        return None
    if amount > sale.balance_due:
        raise ValidationError({"cash_received": f"Cash received exceeds the remaining balance ({sale.balance_due})."})
    payment = Payment.objects.create(sale=sale, amount=amount, note=note, received_by=actor)
    sale.refresh_payment_status()
    return payment


def _create_delivery_task(delivery, actor):
    """Create a task assigned to the Management app's Delivery group."""
    from django.apps import apps

    try:
        Task = apps.get_model("management", "Task")
    except LookupError as exc:
        raise ValidationError("The Management app and its Task model must be installed to create delivery tasks.") from exc

    group_name = getattr(settings, "STORE_DELIVERY_GROUP_NAME", "Delivery")
    group, _ = Group.objects.get_or_create(name=group_name)
    now = timezone.now()
    if delivery.estimated_delivery_date:
        due_naive = datetime.combine(delivery.estimated_delivery_date, time(23, 59))
        due_at = timezone.make_aware(due_naive, timezone.get_current_timezone()) if timezone.is_naive(due_naive) else due_naive
    else:
        due_at = now + timedelta(days=getattr(settings, "STORE_DELIVERY_TASK_DAYS", 7))
    if due_at < now:
        due_at = now + timedelta(days=1)

    item_lines = [
        f"{item.quantity} x {item.product_name} ({item.product_reference})"
        for item in delivery.sale.items.all()
    ]
    description = (
        f"Deliver sale {delivery.sale.reference}.\n"
        f"Recipient: {delivery.recipient_name}\n"
        f"Phone: {delivery.phone}\n"
        f"Address: {delivery.address_line}, {delivery.city}, {delivery.wilaya}\n"
        f"Provider: {delivery.get_provider_display()}\n"
        f"Tracking: {delivery.tracking_number or 'Not assigned'}\n"
        f"Items:\n" + "\n".join(item_lines)
    )
    task = Task.objects.create(
        name=f"Delivery {delivery.sale.reference}",
        description=description,
        start_date=now,
        end_date=due_at,
        assigned_group=group,
        created_by=actor,
    )
    delivery.management_task = task
    delivery.save(update_fields=["management_task", "updated_at"])
    return task


@transaction.atomic
def _create_sale(*, actor, customer, lines, fulfillment_method, delivery_data=None,
                 shipping_fee=Decimal("0.00"), customer_note="", internal_note="",
                 allow_discount=False, allow_below_cost=False, cash_received=Decimal("0.00")):
    """Create sale, snapshot prices, deduct stock and create optional delivery/task atomically."""
    if fulfillment_method not in Sale.FulfillmentMethod.values:
        raise ValidationError({"fulfillment_method": "Choose IN_STORE or DELIVERY."})
    if not lines:
        raise ValidationError({"items": "At least one product is required."})

    shipping_fee = Decimal("0.00") if fulfillment_method == Sale.FulfillmentMethod.IN_STORE else _money(shipping_fee, "shipping_fee")
    prepared = []
    subtotal = Decimal("0.00")
    discount_total = Decimal("0.00")
    items_total = Decimal("0.00")

    # Combine repeated product rows before locking and validating stock.
    combined = {}
    for line in lines:
        product_id = line.get("product_id", line.get("product"))
        try:
            product_id = int(product_id)
            quantity = int(line.get("quantity", 0))
        except (TypeError, ValueError):
            raise ValidationError({"items": "Every item needs a valid product and quantity."})
        if quantity < 1:
            raise ValidationError({"items": "Item quantities must be at least 1."})
        if product_id not in combined:
            combined[product_id] = {"quantity": 0, "final_unit_price": line.get("final_unit_price"), "discount_reason": line.get("discount_reason", "")}
        else:
            # Avoid ambiguity if a client repeats a product with different discounted prices.
            if line.get("final_unit_price") not in (None, "", combined[product_id]["final_unit_price"]):
                raise ValidationError({"items": "Do not repeat a product with different prices; send one line per product."})
        combined[product_id]["quantity"] += quantity

    for product_id, line in combined.items():
        product = Product.objects.select_for_update().select_related("subblock", "subblock__block").filter(pk=product_id).first()
        if product is None:
            raise ValidationError({"items": f"Product {product_id} does not exist."})
        quantity = line["quantity"]
        if product.quantity < quantity:
            raise ValidationError({"items": f"Not enough stock for {product.name}. Available: {product.quantity}."})

        selling_price = _money(product.price, "price")
        purchase_price = _money(getattr(product, "purchase_price", Decimal("0.00")), "purchase_price")
        final_price = selling_price
        discount_reason = ""
        supplied_final = line.get("final_unit_price")
        if supplied_final not in (None, ""):
            if not allow_discount:
                raise PermissionDenied("Customers cannot set or reduce product prices.")
            final_price = _money(supplied_final, "final_unit_price")
            if final_price > selling_price:
                raise ValidationError({"items": f"Discounted price for {product.name} cannot exceed its listed selling price."})
            if final_price < purchase_price and not (actor.is_superuser or allow_below_cost):
                raise PermissionDenied(f"Only a superuser can approve a sale below purchase cost for {product.name}.")
            discount_reason = str(line.get("discount_reason", "")).strip()
            if final_price < selling_price and not discount_reason:
                raise ValidationError({"items": f"A discount reason is required for {product.name}."})

        subtotal += selling_price * quantity
        discount_total += (selling_price - final_price) * quantity
        items_total += final_price * quantity
        prepared.append({
            "product": product,
            "quantity": quantity,
            "purchase_price": purchase_price,
            "selling_price": selling_price,
            "final_unit_price": final_price,
            "discount_reason": discount_reason,
        })

    if fulfillment_method == Sale.FulfillmentMethod.DELIVERY:
        required = ("recipient_name", "phone", "address_line", "city", "wilaya")
        if not delivery_data or any(not str(delivery_data.get(field, "")).strip() for field in required):
            raise ValidationError({"delivery": "Recipient, phone, address, city and wilaya are required for delivery."})
        provider = str(delivery_data.get("provider") or Delivery.Provider.YALIDINE)
        if provider != Delivery.Provider.YALIDINE:
            raise ValidationError({"delivery": {"provider": "Only Yalidine is available as a delivery carrier."}})

    sale = Sale.objects.create(
        customer=customer,
        **_customer_snapshot(customer),
        created_by=actor,
        fulfillment_method=fulfillment_method,
        status=Sale.Status.CONFIRMED,
        currency=getattr(settings, "STORE_CURRENCY", "DZD"),
        subtotal=subtotal,
        discount_total=discount_total,
        shipping_fee=shipping_fee,
        total=items_total + shipping_fee,
        customer_note=customer_note,
        internal_note=internal_note if _is_staff(actor) else "",
    )

    for row in prepared:
        product = row["product"]
        SaleItem.objects.create(
            sale=sale,
            product=product,
            product_name=product.name,
            product_reference=product.reference,
            quantity=row["quantity"],
            purchase_price=row["purchase_price"],
            selling_price=row["selling_price"],
            final_unit_price=row["final_unit_price"],
            discount_reason=row["discount_reason"],
        )
        # StockUpdate is the single source of truth for quantity changes.
        Stock_Update.objects.create(
            product=product,
            action_type="OUT",
            quantity=row["quantity"],
            note=f"Store sale {sale.reference}",
            user=actor,
        )

    if fulfillment_method == Sale.FulfillmentMethod.DELIVERY:
        data = delivery_data
        delivery = Delivery.objects.create(
            sale=sale,
            provider=Delivery.Provider.YALIDINE,
            recipient_name=data["recipient_name"],
            phone=data["phone"],
            address_line=data["address_line"],
            city=data["city"],
            wilaya=data["wilaya"],
            postal_code=data.get("postal_code", ""),
            delivery_notes=data.get("delivery_notes", ""),
            estimated_delivery_date=data.get("estimated_delivery_date") or None,
        )
        _create_delivery_task(delivery, actor)

    if cash_received:
        if not _is_staff(actor):
            raise PermissionDenied("Only staff can record cash received.")
        _record_cash_payment(sale, cash_received, actor, note="Cash received at sale creation")

    return sale


def _create_proforma(*, actor, customer, payload, allow_discount=False):
    lines = payload.get("items", [])
    if not lines:
        raise ValidationError({"items": "At least one product is required."})

    prepared = []
    subtotal = Decimal("0.00")
    discount_total = Decimal("0.00")
    total = Decimal("0.00")
    for line in lines:
        try:
            product_id = int(line.get("product_id", line.get("product")))
            quantity = int(line.get("quantity", 0))
        except (TypeError, ValueError):
            raise ValidationError({"items": "Every item needs a valid product and quantity."})
        if quantity < 1:
            raise ValidationError({"items": "Item quantities must be at least 1."})
        product = Product.objects.filter(pk=product_id).first()
        if not product:
            raise ValidationError({"items": f"Product {product_id} does not exist."})
        unit_price = _money(product.price, "price")
        final_price = unit_price
        if line.get("final_unit_price") not in (None, ""):
            if not allow_discount:
                raise PermissionDenied("Customers cannot negotiate or set proforma prices through this endpoint.")
            final_price = _money(line["final_unit_price"], "final_unit_price")
            if final_price > unit_price:
                raise ValidationError({"items": "A proforma price cannot exceed the listed selling price."})
            if final_price < _money(getattr(product, "purchase_price", 0), "purchase_price") and not actor.is_superuser:
                raise PermissionDenied("Only a superuser can approve a proforma below purchase cost.")
        subtotal += unit_price * quantity
        discount_total += (unit_price - final_price) * quantity
        total += final_price * quantity
        prepared.append((product, quantity, unit_price, final_price))

    proforma = Proforma.objects.create(
        customer=customer,
        created_by=actor,
        status=Proforma.Status.ISSUED,
        currency=getattr(settings, "STORE_CURRENCY", "DZD"),
        subtotal=subtotal,
        discount_total=discount_total,
        total=total,
        note=payload.get("note", ""),
    )
    for product, quantity, unit_price, final_price in prepared:
        ProformaItem.objects.create(
            proforma=proforma,
            product=product,
            product_name=product.name,
            product_reference=product.reference,
            quantity=quantity,
            unit_price=unit_price,
            final_unit_price=final_price,
        )
    return proforma


def _document_html(obj, kind, invoice_url="", download_url=""):
    is_sale = kind == "invoice"
    items = obj.items.select_related("product").all()
    reference = escape(obj.reference)
    title = "Sales invoice" if is_sale else "Proforma quotation"
    customer_name = obj.customer_name if is_sale else (obj.customer.get_full_name() or obj.customer.username)
    if not is_sale:
        profile = getattr(obj.customer, "customer_profile", None)
        if profile and profile.customer_type == CustomerProfile.CustomerType.COMPANY:
            customer_name = profile.company_name
    customer_name = escape(customer_name or "")
    customer_email = escape(obj.customer_email if is_sale else (obj.customer.email or ""))
    customer_phone = escape(obj.customer_phone if is_sale else (getattr(getattr(obj.customer, "customer_profile", None), "phone", "")))
    currency = escape(obj.currency)
    note = escape(obj.customer_note if is_sale else obj.note)
    rows = []
    for item in items:
        product_name = escape(item.product_name)
        product_ref = escape(item.product_reference)
        qty = item.quantity
        unit = item.final_unit_price
        line_total = item.line_total
        rows.append(
            f"<tr><td>{product_name}<br><small>{product_ref}</small></td>"
            f"<td>{qty}</td><td>{unit:,.2f} {currency}</td><td>{line_total:,.2f} {currency}</td></tr>"
        )
    total = obj.total
    payment_summary = ""
    if is_sale:
        payment_summary = (
            f"<p>Paid in cash: {obj.amount_paid:,.2f} {currency}</p>"
            f"<p>Balance due: {obj.balance_due:,.2f} {currency}</p>"
        )
    subtotal = obj.subtotal
    discount_total = obj.discount_total
    shipping_fee = getattr(obj, "shipping_fee", Decimal("0.00"))
    totals_html = (
        f"<p>Subtotal: {subtotal:,.2f} {currency}</p>"
        f"<p>Discounts: {discount_total:,.2f} {currency}</p>"
        + (f"<p>Delivery fee: {shipping_fee:,.2f} {currency}</p>" if is_sale and shipping_fee else "")
        + f"<p class=\"total\">Total: {total:,.2f} {currency}</p>"
    )
    invoice_links = ""
    invoice_code = ""
    validity_html = ""
    document_label = "invoice" if is_sale else "quotation"
    if not is_sale:
        validity = obj.validity_status
        reason = "All quoted product prices still match current catalog prices." if validity == Proforma.Validity.VALID else "At least one product price has changed. Create a new quotation for current prices."
        changed = "".join(
            f"<li>{escape(item.product_name)}: {item.unit_price:,.2f} → {item.product.price:,.2f} {currency}</li>"
            for item in items if item.price_changed
        )
        validity_html = f'<section class="quotation-validity {validity.lower()}"><strong>{validity.title()}</strong><p>{reason}</p>{f"<ul>{changed}</ul>" if changed else ""}<small>Status checked: {timezone.localtime():%Y-%m-%d %H:%M %Z}. Scan the QR code for the latest validity.</small></section>'
    if invoice_url:
        from reportlab.graphics import renderSVG
        svg = renderSVG.drawToString(invoice_qr(invoice_url))
        # Embed only the SVG element, without its standalone XML declaration.
        svg = svg[svg.index("<svg"):]
        back_url = "/store/?account=1" if is_sale else "/store/?account=1&documents=quotations"
        back_label = "My orders" if is_sale else "My quotations"
        invoice_links = f'<nav class="document-actions"><a href="{escape(back_url)}">{back_label}</a><a class="download" href="{escape(download_url)}">Download PDF</a></nav>'
        invoice_code = f'<section class="invoice-qr"><a href="{escape(invoice_url)}" aria-label="View {document_label} online">{svg}</a><div><strong>View {document_label} online</strong><p>Scan this QR code to open this {document_label} on the website.</p><a class="invoice-url" href="{escape(invoice_url)}">{escape(invoice_url)}</a></div></section>'
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{escape(title)} {reference}</title>
<script>try{{document.documentElement.dataset.theme=localStorage.getItem('learnme:theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}}catch(e){{}}</script>
<style>
*{{box-sizing:border-box}}body{{font-family:Arial,sans-serif;color:#20242b;margin:36px auto;padding:0 20px;max-width:960px;line-height:1.5}}h1{{margin-bottom:4px}}.muted{{color:#687386}}
table{{width:100%;border-collapse:collapse;margin-top:28px}}th,td{{padding:12px;border-bottom:1px solid #dce1e8;text-align:left}}
th{{background:#f3f5f8}}.total{{text-align:right;font-size:1.2rem;font-weight:bold;margin-top:22px}}
.document-actions{{display:flex;justify-content:space-between;gap:16px;margin-bottom:28px}}a{{color:#075477}}.download{{padding:10px 16px;background:#075477;color:white;border-radius:6px;text-decoration:none}}
.invoice-qr{{display:flex;align-items:center;gap:20px;border-top:1px solid #dce1e8;margin-top:28px;padding-top:20px}}.invoice-qr svg{{display:block;width:112px;height:112px}}.invoice-qr>div{{min-width:0}}.invoice-url{{overflow-wrap:anywhere;font-size:12px}}.invoice-qr p{{font-size:14px}}.invoice-table{{overflow-x:auto}}
.quotation-validity{{padding:18px;margin:24px 0;border:1px solid;border-radius:8px}}.quotation-validity.valid{{background:#edf8f1;border-color:#b8d9c5;color:#216649}}.quotation-validity.invalid{{background:#fbecec;border-color:#e4bcbc;color:#963b3b}}.quotation-validity p{{margin:8px 0}}
@media screen{{html[data-theme="dark"]{{color-scheme:dark;background:#0f1c22}}html[data-theme="dark"] body{{color:#d6e6eb}}html[data-theme="dark"] .muted{{color:#a1b5bf}}html[data-theme="dark"] th{{background:#1a2c34}}html[data-theme="dark"] :is(td,th,.invoice-qr){{border-color:#38515e}}html[data-theme="dark"] a{{color:#85cad8}}html[data-theme="dark"] .download{{background:#25839a;color:white}}}}
@media screen{{html[data-theme="dark"] .quotation-validity.valid{{background:#153028;border-color:#385b4d;color:#9fe0bd}}html[data-theme="dark"] .quotation-validity.invalid{{background:#3a2222;border-color:#644040;color:#f0b4b4}}}}
@media(max-width:520px){{body{{margin:20px auto;padding:0 14px}}th,td{{padding:8px;font-size:12px}}.invoice-qr{{align-items:flex-start;gap:12px}}h1{{font-size:26px}}}}
@media print{{body{{margin:18mm;padding:0}}.document-actions{{display:none}}.invoice-qr{{break-inside:avoid}}}}
</style></head><body>
{invoice_links}
<h1>{escape(title)}</h1><p class="muted">{reference} · {obj.created_at:%Y-%m-%d %H:%M}</p>
{validity_html}
<h3>Customer</h3><p>{customer_name}<br>{customer_email}<br>{customer_phone}</p>
<div class="invoice-table"><table><thead><tr><th>Product</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead>
<tbody>{''.join(rows)}</tbody></table></div>
{totals_html}{payment_summary}<p>{note}</p>
<p class="muted">{ 'This is a proforma quotation, not a proof of payment.' if not is_sale else 'All receipts recorded for this sale are cash payments.' }</p>
{invoice_code}
</body></html>"""


def _restock_sale(sale, actor, note):
    """Return every unit on a sale to stock through the audited stock ledger."""
    for item in sale.items.select_related("product").all():
        Stock_Update.objects.create(
            product=item.product,
            action_type="IN",
            quantity=item.quantity,
            note=note,
            user=actor,
        )


def _mark_sale_returned(sale, actor, note):
    """Restock a sale once and mark it returned. Refunds are handled in cash by staff."""
    if sale.status == Sale.Status.RETURNED:
        raise ValidationError("This sale has already been returned.")
    if sale.status == Sale.Status.CANCELLED:
        raise ValidationError("A cancelled sale cannot be returned.")
    _restock_sale(sale, actor, note)
    sale.status = Sale.Status.RETURNED
    sale.returned_at = timezone.now()
    if sale.amount_paid > 0:
        sale.payment_status = Sale.PaymentStatus.REFUNDED
    sale.save(update_fields=["status", "returned_at", "payment_status"])


def _complete_delivery_task(delivery, actor, message):
    task = delivery.management_task
    if task and not task.is_completed:
        task.is_completed = True
        task.completed_at = timezone.now()
        task.completed_by = actor
        task.description = f"{task.description}\n{message}".strip()
        task.save(update_fields=["is_completed", "completed_at", "completed_by", "description"])


def _document_pdf(obj, kind, invoice_url=""):
    """Build a compact A4 PDF with ReportLab so PDFs work without system libraries."""
    from io import BytesIO

    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    is_sale = kind == "invoice"
    title = "Sales invoice" if is_sale else "Proforma quotation"
    currency = obj.currency
    customer_name = obj.customer_name if is_sale else (obj.customer.get_full_name() or obj.customer.username)
    if not is_sale:
        profile = getattr(obj.customer, "customer_profile", None)
        if profile and profile.customer_type == CustomerProfile.CustomerType.COMPANY:
            customer_name = profile.company_name
    customer_email = obj.customer_email if is_sale else (obj.customer.email or "")
    customer_phone = obj.customer_phone if is_sale else getattr(
        getattr(obj.customer, "customer_profile", None), "phone", ""
    )
    note = obj.customer_note if is_sale else obj.note

    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"{title} {obj.reference}",
    )
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="Small", parent=styles["Normal"], fontSize=8, textColor=colors.HexColor("#687386")))
    styles.add(ParagraphStyle(name="Cell", parent=styles["Normal"], fontSize=9, leading=12))
    styles.add(ParagraphStyle(name="Right", parent=styles["Normal"], fontSize=9, alignment=2))
    story = [
        Paragraph(escape(title), styles["Title"]),
        Paragraph(f"{escape(obj.reference)} &middot; {obj.created_at:%Y-%m-%d %H:%M}", styles["Small"]),
        Spacer(1, 8 * mm),
        Paragraph("Customer", styles["Heading3"]),
        Paragraph(escape(customer_name or "Walk-in customer"), styles["Cell"]),
        Paragraph(escape(customer_email or ""), styles["Small"]),
        Paragraph(escape(customer_phone or ""), styles["Small"]),
        Spacer(1, 6 * mm),
    ]

    if not is_sale:
        validity = obj.validity_status
        reason = "All quoted product prices still match current catalog prices." if validity == Proforma.Validity.VALID else "Product prices have changed. Create a new quotation for current prices."
        story.extend([
            Paragraph(f"<b>{validity.title()}</b> — {reason}", styles["Cell"]),
            Paragraph(f"Status checked: {timezone.localtime():%Y-%m-%d %H:%M %Z}. Scan the QR code for the latest validity.", styles["Small"]),
            Spacer(1, 4 * mm),
        ])
        for item in obj.items.all():
            if item.price_changed:
                story.append(Paragraph(
                    f"{escape(item.product_name)}: catalog price changed from {item.unit_price:,.2f} to {item.product.price:,.2f} {escape(currency)}.",
                    styles["Small"],
                ))
    rows = [[
        Paragraph("Product", styles["Cell"]),
        Paragraph("Qty", styles["Cell"]),
        Paragraph("Unit price", styles["Cell"]),
        Paragraph("Total", styles["Cell"]),
    ]]
    for item in obj.items.all():
        rows.append([
            Paragraph(f"{escape(item.product_name)}<br/><font size=7 color='#687386'>{escape(item.product_reference)}</font>", styles["Cell"]),
            Paragraph(str(item.quantity), styles["Cell"]),
            Paragraph(f"{item.final_unit_price:,.2f} {escape(currency)}", styles["Cell"]),
            Paragraph(f"{item.line_total:,.2f} {escape(currency)}", styles["Cell"]),
        ])
    table = Table(rows, colWidths=[86 * mm, 16 * mm, 34 * mm, 38 * mm])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3f5f8")),
        ("LINEBELOW", (0, 0), (-1, 0), 0.6, colors.HexColor("#c8d0d8")),
        ("LINEBELOW", (0, 1), (-1, -1), 0.4, colors.HexColor("#e2e6ea")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(table)
    story.append(Spacer(1, 6 * mm))

    totals = [("Subtotal", obj.subtotal), ("Discounts", obj.discount_total)]
    if is_sale and getattr(obj, "shipping_fee", 0):
        totals.append(("Delivery fee", obj.shipping_fee))
    total_rows = [
        [Paragraph(label, styles["Right"]), Paragraph(f"{value:,.2f} {escape(currency)}", styles["Right"])]
        for label, value in totals
    ]
    total_rows.append([
        Paragraph("<b>Total</b>", styles["Right"]),
        Paragraph(f"<b>{obj.total:,.2f} {escape(currency)}</b>", styles["Right"]),
    ])
    if is_sale:
        total_rows.append([Paragraph("Paid in cash", styles["Right"]), Paragraph(f"{obj.amount_paid:,.2f} {escape(currency)}", styles["Right"])])
        total_rows.append([Paragraph("Balance due", styles["Right"]), Paragraph(f"{obj.balance_due:,.2f} {escape(currency)}", styles["Right"])])
    totals_table = Table(total_rows, colWidths=[120 * mm, 54 * mm])
    totals_table.setStyle(TableStyle([("LINEABOVE", (0, -3), (-1, -3), 0.5, colors.HexColor("#c8d0d8"))]))
    story.append(totals_table)
    if note:
        story.extend([Spacer(1, 6 * mm), Paragraph("Notes", styles["Heading3"]), Paragraph(escape(note), styles["Cell"])])
    story.extend([
        Spacer(1, 8 * mm),
        Paragraph(
            "This is a proforma quotation, not a proof of payment." if not is_sale
            else "All receipts recorded for this sale are cash payments.",
            styles["Small"],
        ),
    ])
    if invoice_url:
        document_label = "invoice" if is_sale else "quotation"
        story.extend([
            Spacer(1, 6 * mm),
            Table([[invoice_qr(invoice_url), Paragraph(
                f'<b>View {document_label} online</b><br/>Scan the QR code to open this {document_label} on the website.<br/><br/><link href="{escape(invoice_url)}" color="#075477">{escape(invoice_url)}</link>',
                styles["Cell"],
            )]], colWidths=[44 * mm, 130 * mm], style=TableStyle([
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ])),
        ])
    document.build(story)
    return buffer.getvalue()


def _document_response(obj, kind, as_pdf=False, request=None, attachment=False):
    path = invoice_path if kind == "invoice" else proforma_path
    invoice_url = request.build_absolute_uri(path(obj)) if request else ""
    download_url = path(obj, download=True) if invoice_url else ""
    if not as_pdf:
        response = HttpResponse(_document_html(obj, kind, invoice_url, download_url), content_type="text/html; charset=utf-8")
    else:
        pdf = _document_pdf(obj, kind, invoice_url)
        response = HttpResponse(pdf, content_type="application/pdf")
        disposition = "attachment" if attachment else "inline"
        response["Content-Disposition"] = f'{disposition}; filename="{obj.reference}.pdf"'
    response["Cache-Control"] = "private, no-store"
    response["Referrer-Policy"] = "no-referrer"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response


# ---------------------------------------------------------------------------
# CUSTOMER ACCOUNT, CONTACTS AND ADDRESSES
# ---------------------------------------------------------------------------

class CustomerRegisterView(viewsets.ViewSet):
    permission_classes = [AllowAny]

    def create(self, request):
        serializer = CustomerRegistrationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response({"user_id": user.pk, "username": user.username, "detail": "Account created. Please log in."}, status=status.HTTP_201_CREATED)


class CurrentCustomerView(viewsets.ViewSet):
    permission_classes = [IsStoreCustomer]

    def list(self, request):
        return Response(CustomerProfileSerializer(_customer_profile(request.user)).data)

    @action(detail=False, methods=["patch"], url_path="profile")
    def update_profile(self, request):
        profile = _customer_profile(request.user)
        serializer = CustomerProfileSerializer(profile, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class CustomerViewSet(viewsets.ModelViewSet):
    permission_classes = [IsStoreStaff]
    serializer_class = CustomerProfileSerializer
    queryset = CustomerProfile.objects.select_related("user").prefetch_related("contacts", "addresses")

    def get_queryset(self):
        queryset = super().get_queryset()
        search = self.request.query_params.get("search")
        if search:
            queryset = queryset.filter(
                Q(user__username__icontains=search) | Q(user__email__icontains=search)
                | Q(user__first_name__icontains=search) | Q(user__last_name__icontains=search)
                | Q(phone__icontains=search) | Q(company_name__icontains=search)
            )
        return queryset

    def create(self, request, *args, **kwargs):
        serializer = StaffCustomerCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response(CustomerProfileSerializer(user.customer_profile).data, status=status.HTTP_201_CREATED)

    def destroy(self, request, *args, **kwargs):
        profile = self.get_object()
        profile.user.is_active = False  # Preserve sales/invoice history and the foreign-key identity.
        profile.user.save(update_fields=["is_active"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["get"], url_path="history")
    def history(self, request, pk=None):
        """Full purchase history for a customer account (staff view)."""
        profile = self.get_object()
        sales = (
            Sale.objects.filter(customer=profile.user)
            .select_related("customer", "created_by")
            .prefetch_related("items", "payments", "delivery")
            .order_by("-created_at")
        )
        proformas = Proforma.objects.filter(customer=profile.user).prefetch_related("items__product").order_by("-created_at")
        active_sales = sales.exclude(status__in=[Sale.Status.CANCELLED, Sale.Status.RETURNED])
        totals = active_sales.aggregate(value=Sum("total"))
        paid = Payment.objects.filter(sale__in=active_sales).aggregate(value=Sum("amount"))
        outstanding = sum((sale.balance_due for sale in active_sales), Decimal("0.00"))
        top_products = list(
            SaleItem.objects.filter(sale__in=active_sales)
            .values("product_id", "product_name", "product_reference")
            .annotate(units=Sum("quantity"), spend=Sum(ExpressionWrapper(F("final_unit_price") * F("quantity"), output_field=DecimalField(max_digits=16, decimal_places=2))))
            .order_by("-units")[:5]
        )
        for row in top_products:
            row["spend"] = str(row["spend"] or Decimal("0.00"))
        return Response({
            "customer": CustomerProfileSerializer(profile, context=self.get_serializer_context()).data,
            "summary": {
                "sale_count": sales.count(),
                "active_count": active_sales.count(),
                "returned_count": sales.filter(status=Sale.Status.RETURNED).count(),
                "cancelled_count": sales.filter(status=Sale.Status.CANCELLED).count(),
                "proforma_count": proformas.count(),
                "total_value": str(totals["value"] or Decimal("0.00")),
                "total_paid": str(paid["value"] or Decimal("0.00")),
                "outstanding": str(outstanding),
                "last_purchase_at": active_sales.values_list("created_at", flat=True).first(),
            },
            "sales": SaleSerializer(sales[:100], many=True).data,
            "proformas": ProformaSerializer(proformas[:50], many=True).data,
            "top_products": top_products,
        })


class CustomerContactViewSet(viewsets.ModelViewSet):
    serializer_class = CustomerContactSerializer
    permission_classes = [IsStoreCustomer]

    def get_queryset(self):
        return CustomerContact.objects.filter(customer__user=self.request.user).select_related("customer")

    def perform_create(self, serializer):
        serializer.save(customer=_customer_profile(self.request.user))


class CustomerAddressViewSet(viewsets.ModelViewSet):
    serializer_class = CustomerAddressSerializer
    permission_classes = [IsStoreCustomer]

    def get_queryset(self):
        return CustomerAddress.objects.filter(customer__user=self.request.user).select_related("customer")

    def perform_create(self, serializer):
        serializer.save(customer=_customer_profile(self.request.user))


# ---------------------------------------------------------------------------
# PRODUCT CATALOGUE AND STAFF INVENTORY / PRICE CONTROLS
# ---------------------------------------------------------------------------

class ProductViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = Product.objects.select_related(
        "subblock", "subblock__block", "category", "subcategory"
    )
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = [
        "name", "name_ar", "reference", "summary", "summary_ar", "description", "description_ar",
        "subblock__name", "subblock__block__name", "category__name",
        "subcategory__name",
    ]
    ordering_fields = ["name", "price", "quantity", "units_sold"]
    ordering = ["name"]

    http_method_names = ["get", "put", "patch", "head", "options"]

    def get_permissions(self):
        if self.action in ("update", "partial_update", "history"):
            return [IsStoreStaff()]
        return [AllowAny()]

    def get_serializer_class(self):
        if _is_staff(self.request.user):
            if self.action == "list":
                return StaffProductSummarySerializer
            return StaffProductSerializer
        if self.action == "retrieve":
            return PublicProductDetailSerializer
        return PublicProductSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == "list":
            queryset = queryset.defer("description", "description_ar")
        in_stock = self.request.query_params.get("in_stock")
        if in_stock == "true":
            queryset = queryset.filter(quantity__gt=0)
        elif in_stock == "false":
            queryset = queryset.filter(quantity=0)
        block = self.request.query_params.get("block")
        subblock = self.request.query_params.get("subblock")
        if block:
            queryset = queryset.filter(subblock__block_id=block)
        if subblock:
            queryset = queryset.filter(subblock_id=subblock)
        category = self.request.query_params.get("category")
        subcategory = self.request.query_params.get("subcategory")
        if category:
            queryset = queryset.filter(Q(category_id=category) | Q(subcategory_id=category))
        if subcategory:
            queryset = queryset.filter(subcategory_id=subcategory)
        min_price = self.request.query_params.get("min_price")
        max_price = self.request.query_params.get("max_price")
        if min_price:
            queryset = queryset.filter(price__gte=min_price)
        if max_price:
            queryset = queryset.filter(price__lte=max_price)
        if self.request.query_params.get("best_seller") in ("true", "1"):
            queryset = queryset.annotate(
                units_sold=Sum(
                    "sale_items__quantity",
                    filter=~Q(sale_items__sale__status__in=[Sale.Status.CANCELLED, Sale.Status.RETURNED]),
                )
            ).filter(units_sold__gt=0).order_by("-units_sold", "name")
        elif self.request.query_params.get("ordering") not in (None, ""):
            ordering = self.request.query_params.get("ordering")
            if "units_sold" in ordering:
                queryset = queryset.annotate(
                    units_sold=Sum(
                        "sale_items__quantity",
                        filter=~Q(sale_items__sale__status__in=[Sale.Status.CANCELLED, Sale.Status.RETURNED]),
                    )
                )
        return queryset

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        old_purchase = _money(getattr(instance, "purchase_price", 0), "purchase_price")
        old_selling = _money(instance.price, "price")
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        product = serializer.save()
        new_purchase = _money(getattr(product, "purchase_price", 0), "purchase_price")
        new_selling = _money(product.price, "price")
        if new_selling < new_purchase and not request.user.is_superuser:
            raise PermissionDenied("Only a superuser can set a selling price below purchase cost.")
        if old_purchase != new_purchase or old_selling != new_selling:
            ProductPriceHistory.objects.create(
                product=product,
                old_purchase_price=old_purchase,
                new_purchase_price=new_purchase,
                old_selling_price=old_selling,
                new_selling_price=new_selling,
                reason=request.data.get("price_change_reason", ""),
                changed_by=request.user,
            )
        return Response(serializer.data)

    def partial_update(self, request, *args, **kwargs):
        kwargs["partial"] = True
        return self.update(request, *args, **kwargs)

    @action(detail=False, methods=["get"], url_path="best-sellers")
    def best_sellers(self, request):
        """Public best-seller ranking based on units sold (returns and cancellations excluded)."""
        try:
            limit = min(max(int(request.query_params.get("limit", 12)), 1), 100)
        except (TypeError, ValueError):
            limit = 12
        rows = (
            SaleItem.objects.exclude(sale__status__in=[Sale.Status.CANCELLED, Sale.Status.RETURNED])
            .values("product_id")
            .annotate(
                units_sold=Sum("quantity"),
                revenue=Sum(ExpressionWrapper(F("final_unit_price") * F("quantity"), output_field=DecimalField(max_digits=16, decimal_places=2))),
            )
            .order_by("-units_sold", "-revenue")[:limit]
        )
        products = {p.pk: p for p in Product.objects.filter(pk__in=[row["product_id"] for row in rows]).select_related("subblock", "subblock__block")}
        data = []
        for row in rows:
            product = products.get(row["product_id"])
            if product is None:
                continue
            payload = PublicProductSerializer(product, context=self.get_serializer_context()).data
            payload["units_sold"] = row["units_sold"]
            payload["revenue"] = str(row["revenue"] or Decimal("0.00"))
            data.append(payload)
        return Response(data, headers={"Cache-Control": "no-store"})

    @action(detail=False, methods=["get"], url_path="facets")
    def facets(self, request):
        """Filter facets for the catalogue: blocks, sub-blocks and the price range."""
        blocks = []
        for block in Block.objects.prefetch_related("subblocks").all():
            block_data = {"id": block.pk, "name": block.name, "name_ar": block.name_ar, "subblocks": []}
            for subblock in block.subblocks.annotate(product_count=Count("products")).order_by("name"):
                block_data["subblocks"].append({
                    "id": subblock.pk,
                    "name": subblock.name,
                    "name_ar": subblock.name_ar,
                    "product_count": subblock.product_count,
                })
            block_data["product_count"] = sum(sub["product_count"] for sub in block_data["subblocks"])
            blocks.append(block_data)
        price_range = Product.objects.aggregate(min_price=Min("price"), max_price=Max("price"))
        categories = []
        for category in ProductCategory.objects.filter(parent__isnull=True).prefetch_related("children").order_by("name"):
            categories.append({
                "id": category.pk,
                "name": category.name,
                "name_ar": category.name_ar,
                "subcategories": [
                    {
                        "id": child.pk,
                        "name": child.name,
                        "name_ar": child.name_ar,
                    }
                    for child in category.children.all()
                ],
            })
        return Response({
            "blocks": blocks,
            "categories": categories,
            "price_range": {
                "min": str(price_range["min_price"] or Decimal("0.00")),
                "max": str(price_range["max_price"] or Decimal("0.00")),
            },
        })

    @action(detail=True, methods=["get"], url_path="history")
    def history(self, request, pk=None):
        """Staff view of a product's price, stock and sales history."""
        product = self.get_object()
        sales = (
            SaleItem.objects.filter(product=product)
            .select_related("sale")
            .order_by("-sale__created_at")
        )
        price_changes = ProductPriceHistory.objects.filter(product=product).select_related("changed_by").order_by("-changed_at")
        movements = Stock_Update.objects.filter(product=product).select_related("user").order_by("-update_date")
        active_sales = sales.exclude(sale__status__in=[Sale.Status.CANCELLED, Sale.Status.RETURNED])
        totals = active_sales.aggregate(
            units=Sum("quantity"),
            revenue=Sum(ExpressionWrapper(F("final_unit_price") * F("quantity"), output_field=DecimalField(max_digits=16, decimal_places=2))),
        )
        return Response({
            "product": StaffProductSerializer(product, context=self.get_serializer_context()).data,
            "summary": {
                "units_sold": totals["units"] or 0,
                "revenue": str(totals["revenue"] or Decimal("0.00")),
                "sale_count": active_sales.values("sale_id").distinct().count(),
                "stock_on_hand": product.quantity,
                "last_sold_at": active_sales.order_by("-sale__created_at").values_list("sale__created_at", flat=True).first(),
            },
            "sales": [
                {
                    "sale_id": item.sale_id,
                    "reference": item.sale.reference,
                    "created_at": item.sale.created_at,
                    "status": item.sale.status,
                    "customer_name": item.sale.customer_name,
                    "quantity": item.quantity,
                    "final_unit_price": str(item.final_unit_price),
                    "line_total": str(item.line_total),
                }
                for item in sales[:100]
            ],
            "price_history": ProductPriceHistorySerializer(price_changes[:100], many=True).data,
            "stock_movements": [
                {
                    "id": row.pk,
                    "action_type": row.action_type,
                    "quantity": row.quantity,
                    "note": row.note,
                    "user": row.user.get_username() if row.user else "",
                    "update_date": row.update_date,
                }
                for row in movements[:100]
            ],
        })


class StockMovementViewSet(viewsets.ViewSet):
    permission_classes = [IsStoreStaff]

    def list(self, request):
        from stock.models import Stock_Update
        queryset = Stock_Update.objects.select_related("product", "user").order_by("-update_date")
        product_id = request.query_params.get("product")
        if product_id:
            queryset = queryset.filter(product_id=product_id)
        return Response([
            {
                "id": row.pk,
                "product_id": row.product_id,
                "product_name": row.product.name,
                "reference": row.product.reference,
                "action_type": row.action_type,
                "quantity": row.quantity,
                "note": row.note,
                "user": row.user.get_username(),
                "update_date": row.update_date,
            }
            for row in queryset[:200]
        ])

    @transaction.atomic
    def create(self, request):
        from stock.models import Stock_Update
        serializer = StockMovementInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        product = Product.objects.select_for_update().get(pk=data["product"].pk)
        old_purchase = _money(getattr(product, "purchase_price", 0), "purchase_price")
        new_purchase = data.get("new_purchase_price", old_purchase)
        Stock_Update.objects.create(
            product=product,
            action_type=data["action_type"],
            quantity=data["quantity"],
            note=data.get("note", ""),
            user=request.user,
        )
        if new_purchase != old_purchase:
            product.purchase_price = new_purchase
            product.save(update_fields=["purchase_price"])
            ProductPriceHistory.objects.create(
                product=product,
                old_purchase_price=old_purchase,
                new_purchase_price=new_purchase,
                old_selling_price=product.price,
                new_selling_price=product.price,
                reason=data.get("note", "Stock received / cost update"),
                changed_by=request.user,
            )
        product.refresh_from_db()
        return Response({"product_id": product.pk, "quantity": product.quantity, "purchase_price": product.purchase_price}, status=status.HTTP_201_CREATED)


class ProductPriceHistoryViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = ProductPriceHistorySerializer
    permission_classes = [IsStoreStaff]
    queryset = ProductPriceHistory.objects.select_related("product", "changed_by")

    def get_queryset(self):
        queryset = super().get_queryset()
        product = self.request.query_params.get("product")
        if product:
            queryset = queryset.filter(product_id=product)
        return queryset


# ---------------------------------------------------------------------------
# WISHLIST AND CART
# ---------------------------------------------------------------------------

class WishlistViewSet(viewsets.ModelViewSet):
    serializer_class = WishlistSerializer
    permission_classes = [AllowAny]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def initial(self, request, *args, **kwargs):
        # Resolve a guest identity before permissions, validation or querysets
        # run so anonymous visitors can own several lists.
        if not request.user.is_authenticated:
            _guest_wishlist_key(request)
        super().initial(request, *args, **kwargs)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        if not request.user.is_authenticated and getattr(response, "set_cookie", None):
            response.set_cookie(
                GUEST_WISHLIST_COOKIE,
                _guest_wishlist_key(request),
                max_age=GUEST_WISHLIST_COOKIE_AGE,
                httponly=True,
                samesite="Lax",
                secure=request.is_secure(),
            )
        return response

    def _owner_lookup(self):
        if self.request.user.is_authenticated:
            return {"customer": self.request.user}
        return {"customer": None, "guest_key": _guest_wishlist_key(self.request)}

    def get_queryset(self):
        return (
            Wishlist.objects.filter(**self._owner_lookup())
            .prefetch_related(
                "items__product__subblock",
                "items__product__subblock__block",
            )
        )

    def list(self, request, *args, **kwargs):
        if not self.get_queryset().exists():
            Wishlist.objects.create(name="My wishlist", **self._owner_lookup())
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer):
        serializer.save(**self._owner_lookup())

    def destroy(self, request, *args, **kwargs):
        if self.get_queryset().count() <= 1:
            raise ValidationError({"detail": "Keep at least one wishlist."})
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"], url_path="items")
    def add_item(self, request, pk=None):
        wishlist = self.get_object()
        try:
            quantity = int(request.data.get("quantity", 1))
            product = Product.objects.get(pk=request.data.get("product_id"))
        except (TypeError, ValueError, Product.DoesNotExist):
            raise ValidationError({"product_id": "Choose a valid product."})
        if quantity < 1:
            raise ValidationError({"quantity": "Quantity must be at least 1."})
        defaults = {"quantity": quantity}
        if request.user.is_authenticated:
            defaults["customer"] = request.user
        item, created = WishlistItem.objects.get_or_create(
            wishlist=wishlist,
            product=product,
            defaults=defaults,
        )
        if not created:
            item.quantity = quantity
            item.save(update_fields=["quantity"])
        wishlist.save(update_fields=["updated_at"])
        fresh = self.get_queryset().get(pk=wishlist.pk)
        return Response(
            WishlistSerializer(fresh, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(
        detail=True,
        methods=["patch", "delete"],
        url_path=r"items/(?P<item_id>[^/.]+)",
    )
    def item(self, request, pk=None, item_id=None):
        wishlist = self.get_object()
        try:
            item = wishlist.items.get(pk=item_id)
        except WishlistItem.DoesNotExist:
            raise ValidationError({"detail": "This product is not in the wishlist."})
        if request.method == "DELETE":
            item.delete()
        else:
            try:
                quantity = int(request.data.get("quantity", item.quantity))
            except (TypeError, ValueError):
                raise ValidationError({"quantity": "Enter a whole number."})
            if quantity < 1:
                raise ValidationError({"quantity": "Quantity must be at least 1."})
            item.quantity = quantity
            item.save(update_fields=["quantity"])
        wishlist.save(update_fields=["updated_at"])
        fresh = self.get_queryset().get(pk=wishlist.pk)
        return Response(WishlistSerializer(fresh, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["post"], url_path="share")
    def share(self, request, pk=None):
        wishlist = self.get_object()
        if not wishlist.is_public:
            wishlist.is_public = True
            wishlist.save(update_fields=["is_public", "updated_at"])
        return Response(WishlistSerializer(wishlist, context=self.get_serializer_context()).data)


class PublicWishlistView(APIView):
    permission_classes = [AllowAny]

    def get(self, request, token):
        try:
            wishlist = (
                Wishlist.objects.filter(share_token=token, is_public=True)
                .prefetch_related(
                    "items__product__subblock",
                    "items__product__subblock__block",
                )
                .first()
            )
        except (ValueError, ValidationError):
            wishlist = None
        if wishlist is None:
            return Response(
                {"detail": "This shared wishlist could not be found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response(
            PublicWishlistSerializer(
                wishlist, context={"request": request}
            ).data
        )


class CartViewSet(viewsets.ViewSet):
    permission_classes = [IsStoreCustomer]

    def list(self, request):
        cart = _active_cart(request.user)
        return Response(CartSerializer(cart).data)

    @action(detail=False, methods=["post"], url_path="add-item")
    def add_item(self, request):
        cart = _active_cart(request.user)
        product_id = request.data.get("product_id")
        try:
            quantity = int(request.data.get("quantity", 1))
            product = Product.objects.get(pk=product_id)
        except (TypeError, ValueError, Product.DoesNotExist):
            raise ValidationError({"product_id": "Choose a valid product."})
        if quantity < 1:
            raise ValidationError({"quantity": "Quantity must be at least 1."})
        if quantity > product.quantity:
            raise ValidationError({"quantity": f"Only {product.quantity} units are available."})
        item, created = CartItem.objects.get_or_create(cart=cart, product=product, defaults={"quantity": quantity})
        if not created:
            new_quantity = item.quantity + quantity
            if new_quantity > product.quantity:
                raise ValidationError({"quantity": f"Only {product.quantity} units are available."})
            item.quantity = new_quantity
            item.save(update_fields=["quantity"])
        cart.refresh_from_db()
        return Response(CartSerializer(cart).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="checkout")
    @transaction.atomic
    def checkout(self, request):
        cart = Cart.objects.select_for_update().filter(
            customer=request.user, status=Cart.Status.ACTIVE,
        ).prefetch_related("items__product").first()
        if not cart or not cart.items.exists():
            raise ValidationError({"cart": "Your cart is empty."})
        data = request.data
        lines = [{"product_id": item.product_id, "quantity": item.quantity} for item in cart.items.all()]
        payload = {
            "fulfillment_method": data.get("fulfillment_method", Sale.FulfillmentMethod.IN_STORE),
            "items": lines,
            "shipping_fee": data.get("shipping_fee", "0.00"),
            "customer_note": data.get("customer_note", ""),
            "cash_received": "0.00",
        }
        if data.get("delivery") is not None:
            payload["delivery"] = data.get("delivery")
        serializer = SaleCreateSerializer(data=payload, context={"request": request})
        serializer.is_valid(raise_exception=True)
        sale = _create_sale(
            actor=request.user,
            customer=request.user,
            lines=lines,
            fulfillment_method=serializer.validated_data["fulfillment_method"],
            delivery_data=serializer.validated_data.get("delivery"),
            shipping_fee=serializer.validated_data.get("shipping_fee", Decimal("0.00")),
            customer_note=serializer.validated_data.get("customer_note", ""),
            allow_discount=False,
        )
        cart.status = Cart.Status.CHECKED_OUT
        cart.save(update_fields=["status", "updated_at"])
        return Response(SaleSerializer(sale).data, status=status.HTTP_201_CREATED)


class CartItemViewSet(viewsets.ModelViewSet):
    permission_classes = [IsStoreCustomer]
    http_method_names = ["get", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return CartItem.objects.filter(cart__customer=self.request.user, cart__status=Cart.Status.ACTIVE).select_related("product")

    def get_serializer_class(self):
        # Reuse the read serializer; updates are handled with a small quantity-only branch.
        from .serializers import CartItemSerializer
        return CartItemSerializer

    def partial_update(self, request, *args, **kwargs):
        item = self.get_object()
        try:
            quantity = int(request.data.get("quantity"))
        except (TypeError, ValueError):
            raise ValidationError({"quantity": "Enter a valid quantity."})
        if quantity < 1:
            raise ValidationError({"quantity": "Quantity must be at least 1."})
        item.product.refresh_from_db(fields=["quantity"])
        if quantity > item.product.quantity:
            raise ValidationError({"quantity": f"Only {item.product.quantity} units are available."})
        item.quantity = quantity
        item.save(update_fields=["quantity"])
        return Response(self.get_serializer(item).data)


# ---------------------------------------------------------------------------
# SALES JOURNAL, CASH PAYMENTS AND DELIVERIES
# ---------------------------------------------------------------------------

class SaleViewSet(viewsets.ModelViewSet):
    serializer_class = None
    http_method_names = ["get", "post", "head", "options"]

    def get_permissions(self):
        if getattr(self, "action", None) in ("most_sold", "complete", "cancel", "return_sale", "awaiting_delivery"):
            return [IsStoreStaff()]
        return [IsAuthenticated()]

    def get_queryset(self):
        queryset = Sale.objects.select_related("customer", "created_by").prefetch_related("items", "payments")
        if not _is_staff(self.request.user):
            queryset = queryset.filter(customer=self.request.user)
        date_from = self.request.query_params.get("date_from")
        date_to = self.request.query_params.get("date_to")
        product_id = self.request.query_params.get("product")
        search = self.request.query_params.get("search")
        status_filter = self.request.query_params.get("status")
        payment_status = self.request.query_params.get("payment_status")
        if date_from:
            queryset = queryset.filter(created_at__date__gte=date_from)
        if date_to:
            queryset = queryset.filter(created_at__date__lte=date_to)
        if product_id:
            queryset = queryset.filter(items__product_id=product_id).distinct()
        if search:
            queryset = queryset.filter(
                Q(reference__icontains=search) | Q(customer_name__icontains=search)
                | Q(items__product_name__icontains=search) | Q(items__product_reference__icontains=search)
            ).distinct()
        if status_filter:
            queryset = queryset.filter(status=status_filter)
        if payment_status:
            queryset = queryset.filter(payment_status=payment_status)
        return queryset

    def list(self, request, *args, **kwargs):
        queryset = self.get_queryset()
        return Response(SaleSerializer(queryset, many=True).data)

    def retrieve(self, request, *args, **kwargs):
        sale = self.get_object()
        return Response(SaleSerializer(sale).data)

    def create(self, request, *args, **kwargs):
        serializer = SaleCreateSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if _is_staff(request.user):
            customer_id = data.get("customer_id")
            customer = User.objects.filter(pk=customer_id, is_staff=False, is_superuser=False).first() if customer_id else None
            if customer_id and customer is None:
                raise ValidationError({"customer_id": "Select a valid customer account."})
            if customer is not None and not hasattr(customer, "customer_profile"):
                raise ValidationError({"customer_id": "This user does not have a customer profile."})
        else:
            customer = request.user
            _customer_profile(customer)
        if data.get("cash_received", Decimal("0.00")) and not _is_staff(request.user):
            raise PermissionDenied("Only staff can record cash received.")
        sale = _create_sale(
            actor=request.user,
            customer=customer,
            lines=data["items"],
            fulfillment_method=data["fulfillment_method"],
            delivery_data=data.get("delivery"),
            shipping_fee=data.get("shipping_fee", Decimal("0.00")),
            customer_note=data.get("customer_note", ""),
            internal_note=data.get("internal_note", ""),
            allow_discount=_is_staff(request.user),
            cash_received=data.get("cash_received", Decimal("0.00")),
        )
        return Response(SaleSerializer(sale).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"], permission_classes=[IsStoreStaff], url_path="most-sold")
    def most_sold(self, request):
        queryset = SaleItem.objects.exclude(sale__status__in=[Sale.Status.CANCELLED, Sale.Status.RETURNED])
        date_from = request.query_params.get("date_from")
        date_to = request.query_params.get("date_to")
        if date_from:
            queryset = queryset.filter(sale__created_at__date__gte=date_from)
        if date_to:
            queryset = queryset.filter(sale__created_at__date__lte=date_to)
        rows = queryset.values("product_id", "product_name", "product_reference").annotate(
            units_sold=Sum("quantity"),
            revenue=Sum(ExpressionWrapper(F("final_unit_price") * F("quantity"), output_field=DecimalField(max_digits=16, decimal_places=2))),
        ).order_by("-units_sold")[:100]
        return Response(list(rows))

    @action(detail=True, methods=["get"], url_path="invoice-html")
    def invoice_html(self, request, pk=None):
        return _document_response(self.get_object(), "invoice", request=request)

    @action(detail=True, methods=["get"], url_path="invoice-pdf")
    def invoice_pdf(self, request, pk=None):
        return _document_response(self.get_object(), "invoice", as_pdf=True, request=request, attachment=True)

    @action(detail=True, methods=["post"], permission_classes=[IsStoreStaff], url_path="complete")
    def complete(self, request, pk=None):
        sale = self.get_object()
        if sale.status == Sale.Status.CANCELLED:
            raise ValidationError("A cancelled sale cannot be completed.")
        sale.status = Sale.Status.COMPLETED
        sale.completed_at = timezone.now()
        sale.save(update_fields=["status", "completed_at"])
        return Response(SaleSerializer(sale).data)

    @action(detail=False, methods=["get"], permission_classes=[IsStoreStaff], url_path="awaiting-delivery")
    def awaiting_delivery(self, request):
        """Delivery sales for tracking; by default only parcels still awaiting closure."""
        include_closed = str(request.query_params.get("include_closed", "")).strip().lower() in {"1", "true", "yes"}
        queryset = (
            self.get_queryset()
            .select_related("delivery")
            .filter(fulfillment_method=Sale.FulfillmentMethod.DELIVERY)
            .exclude(status=Sale.Status.CANCELLED)
            .exclude(delivery__status=Delivery.Status.CANCELLED)
        )
        if not include_closed:
            queryset = queryset.exclude(status=Sale.Status.RETURNED).exclude(
                delivery__status__in=[Delivery.Status.DELIVERED, Delivery.Status.RETURNED]
            )
        ordering = "-created_at" if include_closed else "created_at"
        return Response(SaleSerializer(queryset.order_by(ordering), many=True).data)

    @action(detail=True, methods=["post"], permission_classes=[IsStoreStaff], url_path="return")
    @transaction.atomic
    def return_sale(self, request, pk=None):
        """Customer returned the products: restock them, close the delivery and mark the sale returned."""
        sale = Sale.objects.select_for_update().get(pk=self.get_object().pk)
        reason = str(request.data.get("reason", "")).strip()
        note = f"Stock returned for sale {sale.reference}" + (f" - {reason}" if reason else "")
        _mark_sale_returned(sale, request.user, note)
        if hasattr(sale, "delivery"):
            delivery = Delivery.objects.select_for_update().get(pk=sale.delivery.pk)
            if delivery.status != Delivery.Status.RETURNED:
                delivery.status = Delivery.Status.RETURNED
                delivery.returned_at = sale.returned_at
                delivery.save(update_fields=["status", "returned_at", "updated_at"])
            _complete_delivery_task(delivery, request.user, "Delivery closed because the sale was returned.")
        return Response(SaleSerializer(sale).data)

    @action(detail=True, methods=["post"], permission_classes=[IsStoreStaff], url_path="cancel")
    @transaction.atomic
    def cancel(self, request, pk=None):
        sale = Sale.objects.select_for_update().get(pk=self.get_object().pk)
        if sale.status == Sale.Status.CANCELLED:
            raise ValidationError("This sale is already cancelled.")
        if sale.status == Sale.Status.RETURNED:
            raise ValidationError("A returned sale cannot be cancelled.")
        if sale.amount_paid > 0:
            raise ValidationError(
                "This sale has cash payments. Complete a cash refund workflow before cancelling it; "
                "the current version only restores stock for unpaid sales."
            )
        for item in sale.items.select_related("product").all():
            Stock_Update.objects.create(
                product=item.product,
                action_type="IN",
                quantity=item.quantity,
                note=f"Stock returned for cancelled sale {sale.reference}",
                user=request.user,
            )
        sale.status = Sale.Status.CANCELLED
        sale.cancelled_at = timezone.now()
        sale.save(update_fields=["status", "cancelled_at"])
        if hasattr(sale, "delivery"):
            delivery = sale.delivery
            delivery.status = Delivery.Status.CANCELLED
            delivery.save(update_fields=["status", "updated_at"])
            if delivery.management_task_id:
                task = delivery.management_task
                task.is_completed = True
                task.completed_at = timezone.now()
                task.completed_by = request.user
                task.description = (task.description + "\nDelivery cancelled because the sale was cancelled.").strip()
                task.save(update_fields=["is_completed", "completed_at", "completed_by", "description"])
        return Response(SaleSerializer(sale).data)


class PaymentViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    serializer_class = PaymentSerializer
    permission_classes = [IsStoreStaff]
    queryset = Payment.objects.select_related("sale", "received_by")

    def get_queryset(self):
        queryset = super().get_queryset()
        sale_id = self.request.query_params.get("sale")
        date_from = self.request.query_params.get("date_from")
        date_to = self.request.query_params.get("date_to")
        if sale_id:
            queryset = queryset.filter(sale_id=sale_id)
        if date_from:
            queryset = queryset.filter(received_at__date__gte=date_from)
        if date_to:
            queryset = queryset.filter(received_at__date__lte=date_to)
        return queryset

    def create(self, request, *args, **kwargs):
        serializer = PaymentCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            sale = Sale.objects.select_for_update().get(pk=data["sale"].pk)
            if data["amount"] > sale.balance_due:
                raise ValidationError({"amount": f"Amount exceeds the remaining balance ({sale.balance_due})."})
            payment = Payment.objects.create(
                sale=sale,
                amount=data["amount"],
                note=data.get("note", ""),
                received_by=request.user,
            )
            sale.refresh_payment_status()
        return Response(PaymentSerializer(payment).data, status=status.HTTP_201_CREATED)


class DeliveryViewSet(viewsets.ModelViewSet):
    serializer_class = DeliverySerializer
    http_method_names = ["get", "patch", "put", "head", "options"]

    def get_permissions(self):
        if self.action in ("update", "partial_update", "return_delivery"):
            return [IsStoreStaff()]
        return [IsAuthenticated()]

    def get_queryset(self):
        queryset = Delivery.objects.select_related("sale", "sale__customer", "management_task")
        if not _is_staff(self.request.user):
            queryset = queryset.filter(sale__customer=self.request.user)
        status_filter = self.request.query_params.get("status")
        provider = self.request.query_params.get("provider")
        if status_filter:
            queryset = queryset.filter(status=status_filter)
        if provider:
            queryset = queryset.filter(provider=provider)
        return queryset

    def perform_update(self, serializer):
        instance = self.get_object()
        new_status = serializer.validated_data.get("status", instance.status)
        with transaction.atomic():
            sale = Sale.objects.select_for_update().get(pk=instance.sale_id)
            extra = {}
            if new_status == Delivery.Status.SHIPPED and not instance.shipped_at:
                extra["shipped_at"] = timezone.now()
            if new_status == Delivery.Status.DELIVERED and not instance.delivered_at:
                extra["delivered_at"] = timezone.now()
            if new_status == Delivery.Status.RETURNED and not instance.returned_at:
                extra["returned_at"] = timezone.now()
                if sale.status not in (Sale.Status.RETURNED, Sale.Status.CANCELLED):
                    _mark_sale_returned(
                        sale,
                        self.request.user,
                        f"Stock returned because delivery for {sale.reference} came back",
                    )
            updated = serializer.save(**extra)
            if updated.status == Delivery.Status.DELIVERED and updated.sale.status not in (
                Sale.Status.CANCELLED, Sale.Status.RETURNED,
            ):
                updated.sale.status = Sale.Status.COMPLETED
                updated.sale.completed_at = timezone.now()
                updated.sale.save(update_fields=["status", "completed_at"])
            if updated.status == Delivery.Status.RETURNED:
                _complete_delivery_task(updated, self.request.user, "Delivery marked returned; stock restored.")

    @action(detail=True, methods=["post"], permission_classes=[IsStoreStaff], url_path="return")
    @transaction.atomic
    def return_delivery(self, request, pk=None):
        """Mark a delivery as returned and restore the sale items to stock."""
        delivery = Delivery.objects.select_for_update().select_related("sale").get(pk=self.get_object().pk)
        sale = Sale.objects.select_for_update().get(pk=delivery.sale_id)
        if delivery.status == Delivery.Status.RETURNED and sale.status == Sale.Status.RETURNED:
            raise ValidationError("This delivery has already been returned.")
        if sale.status != Sale.Status.RETURNED:
            reason = str(request.data.get("reason", "")).strip()
            _mark_sale_returned(
                sale,
                request.user,
                f"Stock returned because delivery {sale.reference} came back" + (f" - {reason}" if reason else ""),
            )
        delivery.status = Delivery.Status.RETURNED
        if not delivery.returned_at:
            delivery.returned_at = sale.returned_at or timezone.now()
        delivery.save(update_fields=["status", "returned_at", "updated_at"])
        _complete_delivery_task(delivery, request.user, "Delivery closed because the parcel was returned.")
        return Response(DeliverySerializer(delivery, context=self.get_serializer_context()).data)


# ---------------------------------------------------------------------------
# PROFORMA QUOTATIONS
# ---------------------------------------------------------------------------

class ProformaViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        queryset = Proforma.objects.select_related("customer", "created_by").prefetch_related("items__product")
        if not _is_staff(self.request.user):
            queryset = queryset.filter(customer=self.request.user)
        return queryset

    def list(self, request):
        return Response(ProformaSerializer(self.get_queryset(), many=True).data)

    def retrieve(self, request, pk=None):
        proforma = self.get_queryset().filter(pk=pk).first()
        if not proforma:
            from rest_framework.exceptions import NotFound
            raise NotFound("Proforma not found.")
        return Response(ProformaSerializer(proforma).data)

    def create(self, request):
        serializer = ProformaCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if _is_staff(request.user):
            customer = User.objects.filter(pk=data.get("customer_id"), is_staff=False, is_superuser=False).first() if data.get("customer_id") else None
            if customer is None or not hasattr(customer, "customer_profile"):
                raise ValidationError({"customer_id": "Select a valid customer account."})
            allow_discount = True
        else:
            customer = request.user
            _customer_profile(customer)
            allow_discount = False
        proforma = _create_proforma(
            actor=request.user,
            customer=customer,
            payload=data,
            allow_discount=allow_discount,
        )
        return Response(ProformaSerializer(proforma).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="html")
    def html(self, request, pk=None):
        proforma = self.get_queryset().filter(pk=pk).first()
        if not proforma:
            from rest_framework.exceptions import NotFound
            raise NotFound("Proforma not found.")
        return _document_response(proforma, "proforma", request=request)

    @action(detail=True, methods=["get"], url_path="pdf")
    def pdf(self, request, pk=None):
        proforma = self.get_queryset().filter(pk=pk).first()
        if not proforma:
            from rest_framework.exceptions import NotFound
            raise NotFound("Proforma not found.")
        return _document_response(proforma, "proforma", as_pdf=True, request=request, attachment=True)

    @action(detail=True, methods=["post"], url_path="convert")
    def convert(self, request, pk=None):
        proforma = self.get_queryset().filter(pk=pk).first()
        if not proforma:
            from rest_framework.exceptions import NotFound
            raise NotFound("Proforma not found.")
        with transaction.atomic():
            proforma = Proforma.objects.select_for_update().get(pk=proforma.pk)
            if proforma.converted_sale_id:
                raise ValidationError("This proforma has already been converted to a sale.")
            # Hold current catalog prices until the sale and stock updates finish.
            list(Product.objects.select_for_update().filter(
                pk__in=proforma.items.values_list("product_id", flat=True),
            ).order_by("pk"))
            if proforma.validity_status != Proforma.Validity.VALID:
                raise ValidationError("This quotation is invalid because product prices have changed. Create a new quotation.")
            fulfillment = request.data.get("fulfillment_method", Sale.FulfillmentMethod.IN_STORE)
            sale = _create_sale(
                actor=request.user,
                customer=proforma.customer,
                lines=[
                    {"product_id": row.product_id, "quantity": row.quantity,
                     "final_unit_price": str(row.final_unit_price),
                     "discount_reason": "Proforma agreed price"}
                    for row in proforma.items.all()
                ],
                fulfillment_method=fulfillment,
                delivery_data=request.data.get("delivery"),
                shipping_fee=request.data.get("shipping_fee", "0.00"),
                customer_note=f"Created from proforma {proforma.reference}",
                allow_discount=True,
                allow_below_cost=True,  # The approved proforma price is being honored.
                cash_received=_money(request.data.get("cash_received", "0.00"), "cash_received") if _is_staff(request.user) else Decimal("0.00"),
            )
            proforma.status = Proforma.Status.CONVERTED
            proforma.converted_sale = sale
            proforma.save(update_fields=["status", "converted_sale"])
        return Response({"proforma": ProformaSerializer(proforma).data, "sale": SaleSerializer(sale).data}, status=status.HTTP_201_CREATED)
