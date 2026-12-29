"""Curated export datasets and full-database Excel sheets.

Every builder returns a ``SheetSpec`` (or one with ``extra_sheets``) backed by
in-memory querysets / generators. Related objects are prefetched or aggregated
in bulk so exports never trigger per-row SQL queries.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Callable, Iterable, Mapping

from django.apps import apps
from django.contrib.auth import get_user_model
from django.db import models as dj_models
from django.db.models import Count, Q, Sum
from django.utils import timezone

from articles.models import Article, ArticleCategory, ArticleTag
from formations.models import (
    Attendance,
    Category,
    Certificate,
    ClassSession,
    Enrollment,
    Formation,
    Payment as FormationPayment,
    Program,
    Season,
    SeasonGroup,
    StudentProfile,
    Tag,
    Teacher,
    WishlistEntry,
)
from management.models import Reminder, Task, WorkerPayment, WorkerProfile
from stock.models import Block, Product, ProductCategory, Stock_Update, SubBlock
from store.models import (
    CustomerAddress,
    CustomerContact,
    CustomerProfile,
    Delivery,
    Payment as StorePayment,
    Proforma,
    ProductPriceHistory,
    Sale,
    SaleItem,
)

from .excel import SheetSpec, sanitize_sheet_name

ZERO = Decimal("0.00")
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

DATE_PRESET_OPTIONS = [
    {"value": "ALL", "label": "All time"},
    {"value": "TODAY", "label": "Today"},
    {"value": "LAST_7", "label": "Last 7 days"},
    {"value": "LAST_30", "label": "Last 30 days"},
]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def txt(params: Mapping[str, str], *names: str) -> str:
    for name in names:
        raw = params.get(name)
        if raw is not None and str(raw).strip() != "":
            return str(raw).strip()
    return ""


def truthy(value: str) -> bool | None:
    v = (value or "").strip().lower()
    if v in {"1", "true", "yes", "on"}:
        return True
    if v in {"0", "false", "no", "off"}:
        return False
    return None


def parse_date(raw: str) -> dt.date | None:
    raw = (raw or "").strip()
    if not raw:
        return None
    try:
        return dt.date.fromisoformat(raw[:10])
    except ValueError:
        return None


def _aware_start(day: dt.date) -> dt.datetime:
    return timezone.make_aware(dt.datetime.combine(day, dt.time.min))


def _aware_next_day_end(day: dt.date) -> dt.datetime:
    return timezone.make_aware(dt.datetime.combine(day + dt.timedelta(days=1), dt.time.min))


def apply_date_window(qs, field_name: str, params: Mapping[str, str]):
    """Apply date filters.

    Explicit ``date_from`` / ``date_to`` win. Otherwise ``date_preset`` (or
    ``date_range``) values TODAY, LAST_7, LAST_30 are honoured. Works for both
    DateField and DateTimeField columns (``__date`` lookups for DateTimeField).
    """
    from_field = txt(params, "date_from", "from")
    to_field = txt(params, "date_to", "to")
    start = parse_date(from_field)
    end = parse_date(to_field)
    preset = txt(params, "date_preset", "date_range").upper()

    if start is None and end is None and preset and preset != "ALL" and preset != "CUSTOM":
        today = timezone.localdate()
        if preset == "TODAY":
            start = end = today
        elif preset == "LAST_7":
            start, end = today - dt.timedelta(days=6), today
        elif preset == "LAST_30":
            start, end = today - dt.timedelta(days=29), today

    model = qs.model
    field_obj = None
    for part in field_name.split("__"):
        if model is None:
            field_obj = None
            break
        try:
            field_obj = model._meta.get_field(part)
        except Exception:
            field_obj = None
            break
        model = getattr(field_obj, "related_model", None)
    is_datetime = field_obj is not None and isinstance(field_obj, dj_models.DateTimeField)

    if is_datetime:
        if start is not None:
            qs = qs.filter(**{f"{field_name}__gte": _aware_start(start)})
        if end is not None:
            qs = qs.filter(**{f"{field_name}__lt": _aware_next_day_end(end)})
    else:
        if start is not None:
            qs = qs.filter(**{f"{field_name}__gte": start})
        if end is not None:
            qs = qs.filter(**{f"{field_name}__lte": end})
    return qs


def icontains_q(fields: Iterable[str], term: str) -> Q:
    q = Q()
    for f in fields:
        q |= Q(**{f"{f}__icontains": term})
    return q


def user_label(user) -> str:
    if not user:
        return ""
    full = user.get_full_name()
    return f"{full} ({user.username})" if full else user.username


def user_name(user) -> str:
    if not user:
        return ""
    return user.get_full_name() or user.username


def user_email(user) -> str:
    return user.email if user else ""


def names_of(items: Iterable[Any], attr: str = "name") -> str:
    values = []
    for item in items:
        value = getattr(item, attr, None) if attr else str(item)
        if value:
            values.append(str(value))
    return ", ".join(values)


def money_sum(values: Iterable[Decimal]) -> Decimal:
    total = ZERO
    for v in values:
        total += v or ZERO
    return total


def choice_options(model, field_name: str) -> list[dict[str, str]]:
    field = model._meta.get_field(field_name)
    return [{"value": str(v), "label": str(l)} for v, l in (field.choices or [])]


def choice_map(model, field_name: str) -> dict[str, str]:
    field = model._meta.get_field(field_name)
    return {str(v): str(l) for v, l in (field.choices or [])}


def fk_id(params: Mapping[str, str], *names: str) -> int | None:
    raw = txt(params, *names)
    if raw.isdigit():
        return int(raw)
    return None


def enrollment_money(enrollment: Enrollment) -> tuple[Decimal, Decimal, Decimal, str, Decimal]:
    """Return (paid, balance_due, entrance_due, payment_status_label) without SQL."""
    paid = money_sum(p.amount for p in enrollment.payments.all())
    price = enrollment.price_at_enrollment or ZERO
    entrance = enrollment.entrance_fee_at_enrollment or ZERO
    due = max(price - paid, ZERO)
    entrance_due = max(entrance - paid, ZERO)
    if paid >= price:
        status = "PAID_IN_FULL"
    elif entrance > 0 and paid >= entrance:
        status = "ENTRANCE_PAID"
    elif paid > 0:
        status = "PARTIAL"
    else:
        status = "UNPAID"
    return paid, due, entrance_due, status


CONFIRMED_ENROLLMENT_STATUSES = {
    Enrollment.Status.ENTRANCE_PAID,
    Enrollment.Status.CONFIRMED,
    Enrollment.Status.IN_PROGRESS,
    Enrollment.Status.COMPLETED,
}
INACTIVE_GROUP_STATUSES = {"REJECTED", "WITHDRAWN", "LEFT"}


# ---------------------------------------------------------------------------
# Dataset registry
# ---------------------------------------------------------------------------


@dataclass
class Dataset:
    key: str
    title: str
    group: str
    description: str
    build: Callable[[Mapping[str, str]], SheetSpec]
    filters: list[dict[str, Any]] = field(default_factory=list)
    superuser_only: bool = False


DATASETS: dict[str, Dataset] = {}


def _register(ds: Dataset) -> Dataset:
    DATASETS[ds.key] = ds
    return ds


def _select_filter(name: str, label: str, options: list[dict[str, str]]) -> dict[str, Any]:
    return {"name": name, "label": label, "type": "select", "options": options}


def _text_filter(name: str, label: str, placeholder: str = "") -> dict[str, Any]:
    return {"name": name, "label": label, "type": "text", "placeholder": placeholder}


SEARCH_FILTER = _text_filter("q", "Search", "Keyword…")
DATE_FROM_FILTER = {"name": "date_from", "label": "From date", "type": "date"}
DATE_TO_FILTER = {"name": "date_to", "label": "To date", "type": "date"}


# ---------------------------------------------------------------------------
# STOCK & INVENTORY
# ---------------------------------------------------------------------------


def build_stock_products(p: Mapping[str, str]) -> SheetSpec:
    qs = Product.objects.select_related("subblock__block", "category", "subcategory").order_by("name", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q([
            "name", "name_ar", "reference", "summary", "summary_ar",
            "description", "description_ar", "note", "note_ar",
            "subblock__name", "subblock__name_ar",
            "subblock__block__name", "subblock__block__name_ar",
            "category__name", "category__name_ar",
            "subcategory__name", "subcategory__name_ar",
        ], q)).distinct()
    block_id = fk_id(p, "block", "block_id")
    if block_id:
        qs = qs.filter(subblock__block_id=block_id)
    subblock_id = fk_id(p, "subblock", "subblock_id")
    if subblock_id:
        qs = qs.filter(subblock_id=subblock_id)
    category_id = fk_id(p, "category", "category_id")
    if category_id:
        qs = qs.filter(Q(category_id=category_id) | Q(subcategory_id=category_id))
    subcategory_id = fk_id(p, "subcategory", "subcategory_id")
    if subcategory_id:
        qs = qs.filter(subcategory_id=subcategory_id)

    stock_mode = txt(p, "stock", "stock_status").lower()
    rows = []
    for item in qs:
        if stock_mode == "out" and item.quantity > 0:
            continue
        if stock_mode == "low" and not (0 < item.quantity <= 5):
            continue
        if stock_mode == "in" and item.quantity <= 0:
            continue
        block = item.subblock.block if item.subblock_id else None
        subblock = item.subblock
        category = item.category
        subcategory = item.subcategory
        state = "Out of stock" if item.quantity == 0 else ("Low stock" if item.quantity <= 5 else "In stock")
        rows.append([
            item.id,
            item.reference,
            item.name,
            item.name_ar,
            category.name if category else "",
            subcategory.name if subcategory else "",
            block.name if block else "",
            subblock.name if subblock else "",
            item.coordinate,
            item.quantity,
            state,
            item.purchase_price,
            item.price,
            item.price - item.purchase_price,
            (item.purchase_price or ZERO) * item.quantity,
            (item.price or ZERO) * item.quantity,
            item.summary,
            item.note,
        ])
    return SheetSpec(
        title="Products",
        headers=[
            "ID", "Reference", "Product name", "Product name (AR)", "Category", "Subcategory",
            "Block", "Sub-block", "Coordinate", "Quantity", "Stock status",
            "Purchase price (DZD)", "Selling price (DZD)", "Unit margin (DZD)",
            "Stock cost value (DZD)", "Stock retail value (DZD)", "Summary", "Internal note",
        ],
        rows=rows,
    )


_register(Dataset(
    key="stock.products",
    title="Products catalogue",
    group="Stock & Inventory",
    description="Full stock catalogue with block/sub-block placement, categories, quantities, prices and stock value.",
    build=build_stock_products,
    filters=[
        SEARCH_FILTER,
        _text_filter("block", "Block ID"),
        _text_filter("subblock", "Sub-block ID"),
        _text_filter("category", "Category ID"),
        _text_filter("subcategory", "Subcategory ID"),
        _select_filter("stock", "Stock level", [
            {"value": "out", "label": "Out of stock"},
            {"value": "low", "label": "Low stock (1–5)"},
            {"value": "in", "label": "In stock"},
        ]),
    ],
))


def build_stock_movements(p: Mapping[str, str]) -> SheetSpec:
    qs = Stock_Update.objects.select_related("product", "user").order_by("-update_date", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["product__name", "product__reference", "note", "user__username", "user__first_name", "user__last_name"], q))
    action = txt(p, "action_type", "action", "type").upper()
    if action:
        qs = qs.filter(action_type=action)
    product_id = fk_id(p, "product", "product_id")
    if product_id:
        qs = qs.filter(product_id=product_id)
    qs = apply_date_window(qs, "update_date", p)
    labels = dict(Stock_Update.ACTION_CHOICES)
    rows = [
        [
            m.id,
            m.update_date,
            m.action_type,
            labels.get(m.action_type, m.action_type),
            m.product.reference if m.product_id else "",
            m.product.name if m.product_id else "",
            m.quantity if m.action_type != "OUT" else -m.quantity,
            m.quantity,
            m.note,
            user_label(m.user),
        ]
        for m in qs
    ]
    return SheetSpec(
        title="Stock movements",
        headers=["ID", "Date", "Action code", "Movement type", "Product reference", "Product name", "Signed quantity", "Recorded quantity", "Note", "Recorded by"],
        rows=rows,
    )


_register(Dataset(
    key="stock.movements",
    title="Stock movements",
    group="Stock & Inventory",
    description="Stock in, stock out and adjustment movements with staff and notes.",
    build=build_stock_movements,
    filters=[
        SEARCH_FILTER,
        _select_filter("action_type", "Movement type", [
            {"value": "IN", "label": "Stock In"},
            {"value": "OUT", "label": "Stock Out"},
            {"value": "ADJUSTMENT", "label": "Stock Adjustment"},
        ]),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_stock_locations(p: Mapping[str, str]) -> SheetSpec:
    blocks = list(Block.objects.prefetch_related("subblocks").order_by("name"))
    counts_qs = Product.objects.values("subblock_id").annotate(units=Sum("quantity"), n=Count("id"))
    by_subblock = {row["subblock_id"]: row for row in counts_qs}

    rows = []
    for b in blocks:
        subs = list(b.subblocks.all())
        total_units = sum((by_subblock.get(sb.id, {}).get("units") or 0) for sb in subs)
        total_products = sum((by_subblock.get(sb.id, {}).get("n") or 0) for sb in subs)
        rows.append(["Block", b.id, b.name, b.name_ar, "", None, "", len(subs), total_products, total_units])
        for sb in subs:
            stats = by_subblock.get(sb.id, {})
            rows.append([
                "Sub-block", b.id, b.name, b.name_ar, sb.name, sb.id, sb.name_ar,
                None, stats.get("n") or 0, stats.get("units") or 0,
            ])

    return SheetSpec(
        title="Locations",
        headers=["Level", "Block ID", "Block name", "Block name (AR)", "Sub-block name", "Sub-block ID", "Sub-block name (AR)", "Sub-blocks count", "Product records", "Units in stock"],
        rows=rows,
        extra_sheets=[build_stock_categories({})],
    )


def build_stock_categories(p: Mapping[str, str]) -> SheetSpec:
    qs = ProductCategory.objects.select_related("parent").order_by("name", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["name", "name_ar", "parent__name"], q))
    top_counts = {r["category_id"]: r for r in Product.objects.values("category_id").annotate(n=Count("id"), units=Sum("quantity"))}
    sub_counts = {r["subcategory_id"]: r for r in Product.objects.values("subcategory_id").annotate(n=Count("id"), units=Sum("quantity"))}
    rows = []
    for c in qs:
        stats = (sub_counts if c.parent_id else top_counts).get(c.id, {})
        rows.append([
            c.id,
            "Subcategory" if c.parent_id else "Category",
            c.name,
            c.name_ar,
            c.parent.name if c.parent_id else "",
            stats.get("n") or 0,
            stats.get("units") or 0,
        ])
    return SheetSpec(
        title="Categories",
        headers=["ID", "Type", "Name", "Name (AR)", "Parent category", "Products", "Total units"],
        rows=rows,
    )


_register(Dataset(
    key="stock.locations",
    title="Blocks, sub-blocks & categories",
    group="Stock & Inventory",
    description="Storage locations (blocks and sub-blocks) with stock totals, plus a Categories tab.",
    build=build_stock_locations,
))


_register(Dataset(
    key="stock.categories",
    title="Product categories",
    group="Stock & Inventory",
    description="Catalogue categories and subcategories with product counts and unit totals.",
    build=build_stock_categories,
    filters=[SEARCH_FILTER],
))


# ---------------------------------------------------------------------------
# STORE & SALES
# ---------------------------------------------------------------------------

SALE_STATUS_MAP = choice_map(Sale, "status")
SALE_PAYMENT_MAP = choice_map(Sale, "payment_status")
SALE_FULFILLMENT_MAP = choice_map(Sale, "fulfillment_method")


def _sale_payment_label(sale: Sale, paid: Decimal, due: Decimal) -> str:
    if sale.payment_status == "REFUNDED":
        return "Refunded"
    if due <= ZERO:
        return "Paid"
    if paid > ZERO:
        return "Partially paid"
    return "Unpaid / balance due"


def _sale_display_customer(sale: Sale) -> str:
    return sale.customer_name or (user_label(sale.customer) if sale.customer_id else "Walk-in customer")


def build_store_sales(p: Mapping[str, str]) -> SheetSpec:
    qs = Sale.objects.select_related("customer", "created_by").prefetch_related("items__product", "payments", "payments__received_by", "delivery").order_by("-created_at", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(
            icontains_q(["reference", "customer_name", "customer_phone", "customer_company_name", "items__product_name", "items__product_reference", "items__product__reference"], q)
        ).distinct()
    ref_q = txt(p, "product_ref", "productRef", "product_reference")
    if ref_q:
        qs = qs.filter(Q(items__product_reference__icontains=ref_q) | Q(items__product__reference__icontains=ref_q)).distinct()
    customer_q = txt(p, "customer", "customer_name")
    if customer_q:
        qs = qs.filter(Q(customer_name__icontains=customer_q) | Q(customer__username__icontains=customer_q))

    status = txt(p, "status")
    if status and status in SALE_STATUS_MAP:
        qs = qs.filter(status=status)
    fulfillment = txt(p, "fulfillment", "fulfillment_method")
    if fulfillment:
        qs = qs.filter(fulfillment_method=fulfillment)
    qs = apply_date_window(qs, "created_at", p)

    payment_filter = txt(p, "payment", "payment_status").upper()
    sales = []
    for sale in qs:
        paid = money_sum(pm.amount for pm in sale.payments.all())
        due = max((sale.total or ZERO) - paid, ZERO)
        if payment_filter in {"PAID", "PARTIAL", "UNPAID"}:
            if payment_filter == "PAID" and due > ZERO:
                continue
            if payment_filter == "UNPAID" and due <= ZERO:
                continue
            if payment_filter == "PARTIAL" and not (paid > ZERO and due > ZERO):
                continue
        elif payment_filter in {"REFUNDED", "PARTIALLY_PAID", "PENDING_PAYMENT"}:
            mapped = {"REFUNDED": "REFUNDED", "PARTIALLY_PAID": "PARTIAL", "PENDING_PAYMENT": "UNPAID"}[payment_filter]
            if sale.payment_status != mapped:
                continue
        sales.append(sale)

    sale_rows = []
    item_rows = []
    payment_rows = []
    for sale in sales:
        paid = money_sum(pm.amount for pm in sale.payments.all())
        due = max((sale.total or ZERO) - paid, ZERO)
        items = list(sale.items.all())
        sale_rows.append([
            sale.id,
            sale.reference,
            sale.created_at,
            sale.completed_at,
            _sale_display_customer(sale),
            sale.customer.username if sale.customer_id else "",
            sale.customer_email,
            sale.customer_phone,
            sale.customer_company_name,
            SALE_FULFILLMENT_MAP.get(sale.fulfillment_method, sale.fulfillment_method),
            SALE_STATUS_MAP.get(sale.status, sale.status),
            _sale_payment_label(sale, paid, due),
            sum(i.quantity for i in items),
            sale.subtotal,
            sale.discount_total,
            sale.shipping_fee,
            sale.total,
            paid,
            due,
            sale.currency,
            user_name(sale.created_by),
            sale.customer_note,
            sale.internal_note,
        ])
        for item in items:
            item_rows.append([
                sale.reference,
                sale.created_at,
                sale.status,
                item.product_reference,
                item.product_name,
                item.quantity,
                item.selling_price,
                item.final_unit_price,
                item.line_discount,
                item.line_total,
                item.purchase_price,
                item.line_profit,
                item.discount_reason,
            ])
        for pm in sale.payments.all():
            payment_rows.append([
                pm.id,
                pm.received_at,
                sale.reference,
                _sale_display_customer(sale),
                pm.amount,
                pm.note,
                user_label(pm.received_by),
            ])

    return SheetSpec(
        title="Sales journal",
        headers=[
            "ID", "Reference", "Created at", "Completed at", "Customer", "Username", "Email", "Phone", "Company",
            "Fulfilment", "Status", "Payment status", "Items (units)", "Subtotal (DZD)", "Discount (DZD)",
            "Delivery fee (DZD)", "Total (DZD)", "Amount paid (DZD)", "Balance due (DZD)", "Currency",
            "Created by", "Customer note", "Internal note",
        ],
        rows=sale_rows,
        extra_sheets=[
            SheetSpec(
                title="Sale items",
                headers=["Sale reference", "Sale date", "Sale status", "Product reference", "Product name", "Quantity", "Catalogue price (DZD)", "Unit price sold (DZD)", "Line discount (DZD)", "Line total (DZD)", "Unit cost (DZD)", "Line profit (DZD)", "Discount reason"],
                rows=item_rows,
            ),
            SheetSpec(
                title="Cash payments",
                headers=["Payment ID", "Received at", "Sale reference", "Customer", "Amount (DZD)", "Note", "Received by"],
                rows=payment_rows,
            ),
        ],
    )


_register(Dataset(
    key="store.sales",
    title="Sales journal (3 tabs)",
    group="Store & Sales",
    description="Sales with totals, amount paid and balance due, plus matching Sale items and Cash payments tabs.",
    build=build_store_sales,
    filters=[
        SEARCH_FILTER,
        _text_filter("product_ref", "Product reference"),
        _select_filter("status", "Sale status", [{"value": k, "label": v} for k, v in SALE_STATUS_MAP.items()]),
        _select_filter("fulfillment", "Fulfilment", [{"value": "IN_STORE", "label": "In store"}, {"value": "DELIVERY", "label": "Delivery"}]),
        _select_filter("payment", "Payment", [{"value": "PAID", "label": "Paid in full"}, {"value": "PARTIAL", "label": "Partially paid"}, {"value": "UNPAID", "label": "Unpaid / balance due"}]),
        _select_filter("date_preset", "Date range", DATE_PRESET_OPTIONS),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_store_sale_items(p: Mapping[str, str]) -> SheetSpec:
    qs = SaleItem.objects.select_related("sale", "product").order_by("-sale__created_at", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["product_name", "product_reference", "sale__reference"], q))
    status = txt(p, "status")
    if status in SALE_STATUS_MAP:
        qs = qs.filter(sale__status=status)
    qs = apply_date_window(qs, "sale__created_at", p)
    rows = [
        [
            i.sale.reference,
            i.sale.created_at,
            SALE_STATUS_MAP.get(i.sale.status, i.sale.status),
            i.sale_id,
            i.product_reference,
            i.product_name,
            i.quantity,
            i.selling_price,
            i.final_unit_price,
            i.line_discount,
            i.line_total,
            i.purchase_price,
            i.line_profit,
            i.discount_reason,
        ]
        for i in qs
    ]
    return SheetSpec(
        title="Sale line items",
        headers=["Sale reference", "Sale date", "Sale status", "Sale ID", "Product reference", "Product name", "Quantity", "Catalogue price (DZD)", "Unit price sold (DZD)", "Line discount (DZD)", "Line total (DZD)", "Unit cost (DZD)", "Line profit (DZD)", "Discount reason"],
        rows=rows,
    )


_register(Dataset(
    key="store.sale_items",
    title="Sale line items & margins",
    group="Store & Sales",
    description="Every product line sold with unit price, discounts and profit margin.",
    build=build_store_sale_items,
    filters=[SEARCH_FILTER, _select_filter("status", "Sale status", [{"value": k, "label": v} for k, v in SALE_STATUS_MAP.items()]), DATE_FROM_FILTER, DATE_TO_FILTER],
))


def build_store_payments(p: Mapping[str, str]) -> SheetSpec:
    qs = StorePayment.objects.select_related("sale", "received_by").order_by("-received_at", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["sale__reference", "sale__customer_name", "note", "received_by__username", "received_by__first_name", "received_by__last_name"], q))
    qs = apply_date_window(qs, "received_at", p)
    rows = [
        [
            pm.id,
            pm.received_at,
            pm.sale.reference if pm.sale_id else "",
            _sale_display_customer(pm.sale) if pm.sale_id else "",
            SALE_STATUS_MAP.get(pm.sale.status, pm.sale.status) if pm.sale_id else "",
            pm.amount,
            pm.note,
            user_label(pm.received_by),
        ]
        for pm in qs
    ]
    return SheetSpec(
        title="Cash collections",
        headers=["ID", "Received at", "Sale reference", "Customer", "Sale status", "Amount (DZD)", "Note", "Received by"],
        rows=rows,
    )


_register(Dataset(
    key="store.payments",
    title="Store cash collections",
    group="Store & Sales",
    description="Every cash payment received at the store with cashier and linked sale.",
    build=build_store_payments,
    filters=[SEARCH_FILTER, DATE_FROM_FILTER, DATE_TO_FILTER],
))


def build_store_proformas(p: Mapping[str, str]) -> SheetSpec:
    qs = Proforma.objects.select_related("customer", "created_by", "converted_sale").prefetch_related("items__product").order_by("-created_at", "-id")
    q = txt(p, "q", "search", "proforma_query")
    if q:
        qs = qs.filter(icontains_q(["reference", "customer__username", "customer__first_name", "customer__last_name", "note", "items__product_name"], q)).distinct()
    validity = txt(p, "validity", "proforma_validity").upper()
    status_param = txt(p, "status")
    if status_param.upper() in {"VALID", "INVALID"} and not validity:
        validity = status_param.upper()
        status_param = ""
    if status_param and status_param in dict(Proforma.Status.choices):
        qs = qs.filter(status=status_param)
    qs = apply_date_window(qs, "created_at", p)

    validity_labels = dict(Proforma.Validity.choices)
    model_status_labels = dict(Proforma.Status.choices)
    rows = []
    item_rows = []
    for pf in qs:
        items = list(pf.items.all())
        is_valid = bool(items) and all(item.unit_price == item.product.price for item in items)
        v_key = "VALID" if is_valid else "INVALID"
        if validity in {"VALID", "INVALID"} and v_key != validity:
            continue
        customer_display = (
            pf.customer.customer_profile.company_name
            if pf.customer_id and getattr(pf.customer, "customer_profile", None) and pf.customer.customer_profile.customer_type == "COMPANY" and pf.customer.customer_profile.company_name
            else user_name(pf.customer)
        )
        rows.append([
            pf.id,
            pf.reference,
            pf.created_at,
            pf.valid_until,
            customer_display,
            pf.customer.username if pf.customer_id else "",
            pf.customer.email if pf.customer_id else "",
            model_status_labels.get(pf.status, pf.status),
            validity_labels[v_key],
            v_key,
            len(items),
            sum((i.quantity for i in items), 0),
            pf.subtotal,
            pf.discount_total,
            pf.total,
            pf.currency,
            pf.converted_sale.reference if pf.converted_sale_id else "",
            user_name(pf.created_by),
            pf.note,
        ])
        for i in items:
            item_rows.append([
                pf.reference,
                pf.created_at,
                v_key,
                i.product_reference,
                i.product_name,
                i.quantity,
                i.unit_price,
                i.final_unit_price,
                i.product.price if i.product_id else None,
                "Yes" if (i.unit_price != (i.product.price if i.product_id else None)) else "No",
                i.line_total,
            ])
    return SheetSpec(
        title="Proformas",
        headers=["ID", "Reference", "Created at", "Valid until", "Customer", "Username", "Email", "Document status", "Validity", "Validity code", "Line count", "Units", "Subtotal (DZD)", "Discount (DZD)", "Total (DZD)", "Currency", "Converted sale", "Created by", "Note"],
        rows=rows,
        extra_sheets=[
            SheetSpec(
                title="Proforma items",
                headers=["Proforma reference", "Created at", "Validity code", "Product reference", "Product name", "Quantity", "Quoted unit price (DZD)", "Final unit price (DZD)", "Current catalogue price (DZD)", "Price changed", "Line total (DZD)"],
                rows=item_rows,
            )
        ],
    )


_register(Dataset(
    key="store.proformas",
    title="Proformas & quotations",
    group="Store & Sales",
    description="Proformas with validity (Valid / Invalid when price changed), customer, totals and line items tab.",
    build=build_store_proformas,
    filters=[
        SEARCH_FILTER,
        _select_filter("validity", "Validity", [{"value": "VALID", "label": "Valid"}, {"value": "INVALID", "label": "Invalid (price changed)"}]),
        _select_filter("date_preset", "Date range", DATE_PRESET_OPTIONS),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


DELIVERY_UI_STATUSES = {"PENDING": "Pending", "DELIVERED": "Completed", "RETURNED": "Returned"}


def delivery_ui_status_code(status: str) -> str:
    if status == "DELIVERED":
        return "DELIVERED"
    if status == "RETURNED":
        return "RETURNED"
    return "PENDING"


def delivery_status_label(status: str) -> str:
    return DELIVERY_UI_STATUSES[delivery_ui_status_code(status)]


def build_store_deliveries(p: Mapping[str, str]) -> SheetSpec:
    qs = Delivery.objects.select_related("sale", "management_task").exclude(status="CANCELLED").order_by("-created_at", "-id")
    q = txt(p, "q", "search", "delivery_query")
    if q:
        qs = qs.filter(icontains_q(["sale__reference", "sale__customer_name", "recipient_name", "phone", "address_line", "city", "wilaya", "tracking_number"], q))
    status = txt(p, "status", "delivery_status").upper()
    if status == "COMPLETED":
        status = "DELIVERED"
    if status in ("DELIVERED", "RETURNED"):
        qs = qs.filter(status=status)
    elif status == "PENDING":
        qs = qs.exclude(status__in=["DELIVERED", "RETURNED"])
    provider = txt(p, "provider")
    if provider:
        qs = qs.filter(provider=provider)
    qs = apply_date_window(qs, "created_at", p)

    rows = [
        [
            d.id,
            d.sale.reference if d.sale_id else "",
            d.sale_id,
            d.created_at,
            delivery_status_label(d.status),
            delivery_ui_status_code(d.status),
            "Yalidine",
            d.recipient_name,
            d.phone,
            d.address_line,
            d.city,
            d.wilaya,
            d.postal_code,
            d.tracking_number,
            d.estimated_delivery_date,
            d.shipped_at,
            d.delivered_at,
            d.returned_at,
            d.sale.total if d.sale_id else None,
            SALE_STATUS_MAP.get(d.sale.status, d.sale.status) if d.sale_id else "",
            d.delivery_notes,
        ]
        for d in qs
    ]
    return SheetSpec(
        title="Deliveries",
        headers=["ID", "Sale reference", "Sale ID", "Created at", "Status (UI)", "Status code", "Carrier", "Recipient name", "Phone", "Address", "City", "Wilaya", "Postal code", "Tracking number", "Estimated delivery", "Shipped at", "Completed at", "Returned at", "Sale total (DZD)", "Sale status", "Delivery notes"],
        rows=rows,
    )


_register(Dataset(
    key="store.deliveries",
    title="Deliveries (Yalidine)",
    group="Store & Sales",
    description="Delivery tracking with UI statuses (Pending, Completed, Returned) and recipient addresses.",
    build=build_store_deliveries,
    filters=[
        SEARCH_FILTER,
        _select_filter("status", "Status", [{"value": "PENDING", "label": "Pending"}, {"value": "DELIVERED", "label": "Completed"}, {"value": "RETURNED", "label": "Returned"}]),
        _select_filter("provider", "Carrier", [{"value": "YALIDINE", "label": "Yalidine"}]),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_store_customers(p: Mapping[str, str]) -> SheetSpec:
    qs = CustomerProfile.objects.select_related("user").prefetch_related("addresses", "contacts").order_by("user__username")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["user__username", "user__email", "user__first_name", "user__last_name", "phone", "company_name"], q))
    ctype = txt(p, "customer_type", "type")
    if ctype:
        qs = qs.filter(customer_type=ctype)

    profiles = list(qs)
    user_ids = [pr.user_id for pr in profiles]
    sales_by_user: dict[int, list[Sale]] = {uid: [] for uid in user_ids}
    for sale in Sale.objects.filter(customer_id__in=user_ids).prefetch_related("payments"):
        sales_by_user.setdefault(sale.customer_id, []).append(sale)

    rows = []
    for pr in profiles:
        u = pr.user
        addresses = list(pr.addresses.all())
        default_addr = next((a for a in addresses if a.is_default), addresses[0] if addresses else None)
        active = [s for s in sales_by_user.get(pr.user_id, []) if s.status not in {Sale.Status.CANCELLED, Sale.Status.RETURNED}]
        total_value = money_sum(s.total for s in active)
        total_paid = money_sum(pm.amount for s in active for pm in s.payments.all())
        outstanding = money_sum(max((s.total or ZERO) - money_sum(pm.amount for pm in s.payments.all()), ZERO) for s in active)
        last_order = max((s.created_at for s in active), default=None)
        full_name = u.get_full_name() or u.username
        display = pr.company_name if pr.customer_type == "COMPANY" and pr.company_name else full_name
        rows.append([
            pr.id,
            u.id,
            display,
            u.get_full_name(),
            u.username,
            u.email,
            pr.phone,
            dict(CustomerProfile.CustomerType.choices).get(pr.customer_type, pr.customer_type),
            pr.company_name,
            default_addr.address_line if default_addr else "",
            default_addr.city if default_addr else "",
            default_addr.wilaya if default_addr else "",
            u.is_active,
            len(active),
            total_value,
            total_paid,
            outstanding,
            last_order,
            u.date_joined,
        ])
    return SheetSpec(
        title="Customers",
        headers=["Customer ID", "User ID", "Display name", "Full name", "Username", "Email", "Phone", "Customer type", "Company", "Address", "City", "Wilaya", "Active account", "Active orders", "Total value (DZD)", "Total paid (DZD)", "Outstanding (DZD)", "Last order at", "Joined at"],
        rows=rows,
    )


_register(Dataset(
    key="store.customers",
    title="Customers & purchase totals",
    group="Store & Sales",
    description="Customer profiles with contact details, addresses, order counts, spend and outstanding balances.",
    build=build_store_customers,
    filters=[
        SEARCH_FILTER,
        _select_filter("customer_type", "Customer type", [{"value": "INDIVIDUAL", "label": "Individual"}, {"value": "COMPANY", "label": "Company"}]),
    ],
))


def build_store_price_history(p: Mapping[str, str]) -> SheetSpec:
    qs = ProductPriceHistory.objects.select_related("product", "changed_by").order_by("-changed_at", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["product__name", "product__reference", "reason", "changed_by__username"], q))
    qs = apply_date_window(qs, "changed_at", p)
    rows = [
        [
            h.id,
            h.changed_at,
            h.product.reference if h.product_id else "",
            h.product.name if h.product_id else "",
            h.old_purchase_price,
            h.new_purchase_price,
            h.old_selling_price,
            h.new_selling_price,
            h.new_selling_price - h.old_selling_price,
            h.reason,
            user_label(h.changed_by),
        ]
        for h in qs
    ]
    return SheetSpec(
        title="Price changes",
        headers=["ID", "Changed at", "Product reference", "Product name", "Old purchase price (DZD)", "New purchase price (DZD)", "Old selling price (DZD)", "New selling price (DZD)", "Selling change (DZD)", "Reason", "Changed by"],
        rows=rows,
    )


_register(Dataset(
    key="store.price_changes",
    title="Price change history",
    group="Store & Sales",
    description="Audit trail of purchase and selling price changes.",
    build=build_store_price_history,
    filters=[SEARCH_FILTER, DATE_FROM_FILTER, DATE_TO_FILTER],
))


def build_store_wishlists(p: Mapping[str, str]) -> SheetSpec:
    from store.models import WishlistItem

    qs = WishlistItem.objects.select_related("wishlist", "customer", "product", "product__subblock__block").order_by("-created_at")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["product__name", "product__reference", "customer__username", "wishlist__name"], q))
    rows = [
        [
            w.id,
            w.wishlist.name if w.wishlist_id else "",
            user_label(w.customer) if w.customer_id else "",
            w.product.reference if w.product_id else "",
            w.product.name if w.product_id else "",
            w.quantity,
            w.product.price if w.product_id else None,
            (w.product.price or ZERO) * w.quantity if w.product_id else None,
            w.created_at,
        ]
        for w in qs
    ]
    return SheetSpec(
        title="Wishlist items",
        headers=["ID", "Wishlist", "Customer", "Product reference", "Product name", "Quantity", "Unit price (DZD)", "Total value (DZD)", "Added at"],
        rows=rows,
    )


_register(Dataset(
    key="store.wishlists",
    title="Customer wishlist items",
    group="Store & Sales",
    description="Saved products by customers with quantities and catalogue value.",
    build=build_store_wishlists,
    filters=[SEARCH_FILTER],
))


# ---------------------------------------------------------------------------
# COURSES & LEARNING
# ---------------------------------------------------------------------------

DELIVERY_MODE_LABELS = {"ONSITE": "On-site", "ONLINE": "Online", "HYBRID": "Hybrid"}
ENROLLMENT_STATUS_LABELS = dict(Enrollment.Status.choices)


def build_courses_catalogue(p: Mapping[str, str]) -> SheetSpec:
    qs = Formation.objects.select_related("teacher").prefetch_related("categories", "tags", "programs", "seasons", "applications").order_by("title", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["title", "title_ar", "short_description", "teacher__name", "categories__name", "tags__name"], q)).distinct()
    pub = txt(p, "published", "is_published")
    if truthy(pub) is not None:
        qs = qs.filter(is_published=truthy(pub))
    level = txt(p, "level")
    if level:
        qs = qs.filter(level=level)
    delivery_mode = txt(p, "delivery_mode")
    if delivery_mode:
        qs = qs.filter(delivery_mode=delivery_mode)

    rows = [
        [
            f.id,
            f.title,
            f.title_ar,
            f.slug,
            f.get_level_display(),
            DELIVERY_MODE_LABELS.get(f.delivery_mode, f.delivery_mode),
            f.teacher.name if f.teacher_id else "",
            names_of(f.categories.all()),
            names_of(f.tags.all()),
            names_of(f.programs.all(), "title"),
            f.duration_hours,
            f.duration_weeks,
            f.price,
            f.entrance_fee,
            "Published" if f.is_published else "Draft",
            f.seasons.count(),
            f.applications.count(),
            f.created_at,
            f.updated_at,
        ]
        for f in qs
    ]
    return SheetSpec(
        title="Courses",
        headers=["ID", "Title", "Title (AR)", "Slug", "Level", "Delivery mode", "Teacher", "Categories", "Tags", "Programs", "Duration (hours)", "Duration (weeks)", "Price (DZD)", "Entrance fee (DZD)", "Visibility", "Seasons", "Applications", "Created at", "Updated at"],
        rows=rows,
    )


_register(Dataset(
    key="courses.catalogue",
    title="Courses catalogue",
    group="Courses & Learning",
    description="Courses with categories, tags, teachers, delivery mode (On-site / Online / Hybrid), pricing and application counts.",
    build=build_courses_catalogue,
    filters=[
        SEARCH_FILTER,
        _select_filter("delivery_mode", "Delivery mode", [{"value": "ONSITE", "label": "On-site"}, {"value": "ONLINE", "label": "Online"}, {"value": "HYBRID", "label": "Hybrid"}]),
        _select_filter("published", "Visibility", [{"value": "true", "label": "Published"}, {"value": "false", "label": "Draft"}]),
    ],
))


def build_courses_programs(p: Mapping[str, str]) -> SheetSpec:
    qs = Program.objects.prefetch_related("categories", "formations", "seasons").order_by("title", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["title", "title_ar", "summary", "categories__name", "formations__title"], q)).distinct()
    pub = txt(p, "published", "is_published")
    if truthy(pub) is not None:
        qs = qs.filter(is_published=truthy(pub))
    rows = [
        [
            pr.id,
            pr.title,
            pr.title_ar,
            pr.slug,
            names_of(pr.categories.all()),
            names_of(pr.formations.all(), "title"),
            len(list(pr.formations.all())),
            pr.price,
            pr.entrance_fee,
            "Published" if pr.is_published else "Draft",
            pr.seasons.count(),
            pr.created_at,
            pr.updated_at,
        ]
        for pr in qs
    ]
    return SheetSpec(
        title="Programs",
        headers=["ID", "Title", "Title (AR)", "Slug", "Categories", "Courses", "Course count", "Price (DZD)", "Entrance fee (DZD)", "Visibility", "Seasons", "Created at", "Updated at"],
        rows=rows,
    )


_register(Dataset(
    key="courses.programs",
    title="Programs (learning paths)",
    group="Courses & Learning",
    description="Learning path programs with included courses, categories, pricing and seasons.",
    build=build_courses_programs,
    filters=[SEARCH_FILTER, _select_filter("published", "Visibility", [{"value": "true", "label": "Published"}, {"value": "false", "label": "Draft"}])],
))


def build_courses_seasons(p: Mapping[str, str]) -> SheetSpec:
    qs = Season.objects.select_related("formation", "program", "created_by", "started_by").prefetch_related("enrollments", "groups").order_by("starts_on", "name", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["name", "name_ar", "formation__title", "program__title"], q))
    status = txt(p, "status")
    if status:
        qs = qs.filter(status=status)
    formation_id = fk_id(p, "formation", "formation_id", "course", "course_id")
    if formation_id:
        qs = qs.filter(formation_id=formation_id)
    program_id = fk_id(p, "program", "program_id")
    if program_id:
        qs = qs.filter(program_id=program_id)

    rows = []
    for s in qs:
        enrollments = list(s.enrollments.all())
        confirmed = sum(1 for e in enrollments if e.status in CONFIRMED_ENROLLMENT_STATUSES)
        target = s.formation.title if s.formation_id else (s.program.title if s.program_id else "")
        target_type = "Course" if s.formation_id else "Program"
        rows.append([
            s.id,
            s.name,
            s.name_ar,
            target_type,
            target,
            s.get_status_display(),
            s.starts_on,
            s.ends_on,
            s.capacity,
            confirmed,
            max(s.capacity - confirmed, 0),
            len(enrollments),
            len(list(s.groups.all())),
            s.planned_hours,
            s.price_override,
            s.effective_price,
            s.effective_entrance_fee,
            s.started_at,
            user_name(s.created_by),
        ])
    return SheetSpec(
        title="Seasons",
        headers=["ID", "Season name", "Season name (AR)", "Target type", "Course / Program", "Status", "Start date", "End date", "Capacity", "Confirmed students", "Remaining places", "Total applications", "Groups", "Planned hours", "Price override (DZD)", "Effective price (DZD)", "Entrance fee (DZD)", "Started at", "Created by"],
        rows=rows,
    )


_register(Dataset(
    key="courses.seasons",
    title="Seasons",
    group="Courses & Learning",
    description="Course/program seasons with dates, capacity, confirmed enrollment and group counts.",
    build=build_courses_seasons,
    filters=[
        SEARCH_FILTER,
        _select_filter("status", "Status", [{"value": v, "label": l} for v, l in Season.Status.choices]),
        _text_filter("formation", "Course ID"),
        _text_filter("program", "Program ID"),
    ],
))


def build_courses_groups(p: Mapping[str, str]) -> SheetSpec:
    qs = SeasonGroup.objects.select_related("season__formation", "season__program", "teacher").prefetch_related("enrollments").order_by("season__starts_on", "name", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["name", "name_ar", "season__name", "teacher__name"], q))
    season_id = fk_id(p, "season", "season_id")
    if season_id:
        qs = qs.filter(season_id=season_id)
    rows = []
    for g in qs:
        s = g.season
        enrolled = sum(1 for e in g.enrollments.all() if e.status not in INACTIVE_GROUP_STATUSES)
        rows.append([
            g.id,
            s.id,
            s.name,
            s.formation.title if s.formation_id else (s.program.title if s.program_id else ""),
            g.name,
            g.name_ar,
            g.get_status_display(),
            g.teacher.name if g.teacher_id else "",
            WEEKDAYS[g.study_weekday] if g.study_weekday is not None and 0 <= g.study_weekday <= 6 else "",
            g.study_starts_at,
            g.study_ends_at,
            g.capacity,
            enrolled,
            max(g.capacity - enrolled, 0),
        ])
    return SheetSpec(
        title="Season groups",
        headers=["Group ID", "Season ID", "Season", "Course / Program", "Group name", "Group name (AR)", "Status", "Responsible teacher", "Study day", "Start time", "End time", "Capacity", "Enrolled", "Remaining places"],
        rows=rows,
    )


_register(Dataset(
    key="courses.groups",
    title="Season groups & schedules",
    group="Courses & Learning",
    description="Groups inside each season with responsible teacher, weekly study schedule and capacity.",
    build=build_courses_groups,
    filters=[SEARCH_FILTER, _text_filter("season", "Season ID")],
))


def build_courses_enrollments(p: Mapping[str, str]) -> SheetSpec:
    qs = (
        Enrollment.objects.select_related("student__user", "season__formation", "season__program", "group")
        .prefetch_related("payments", "courses")
        .order_by("-applied_at", "-id")
    )
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["student__user__username", "student__user__first_name", "student__user__last_name", "student__phone_number", "season__name", "season__formation__title", "season__program__title"], q))
    status = txt(p, "status")
    if status:
        qs = qs.filter(status=status)
    season_id = fk_id(p, "season", "season_id")
    if season_id:
        qs = qs.filter(season_id=season_id)
    group_id = fk_id(p, "group", "group_id")
    if group_id:
        qs = qs.filter(group_id=group_id)
    qs = apply_date_window(qs, "applied_at", p)

    pay_filter = txt(p, "payment_status", "payment").upper()
    rows = []
    for e in qs:
        paid, due, entrance_due, pay_status = enrollment_money(e)
        if pay_filter and pay_filter != "ALL":
            if pay_filter == "PAID":
                pay_filter = "PAID_IN_FULL"
            if pay_status != pay_filter:
                continue
        s = e.season
        target = s.formation.title if s.formation_id else (s.program.title if s.program_id else "")
        u = e.student.user
        rows.append([
            e.id,
            e.applied_at,
            u.get_full_name() or u.username,
            u.username,
            e.student.phone_number,
            u.email,
            target,
            "Course" if s.formation_id else "Program",
            s.name,
            e.group.name if e.group_id else "",
            names_of(e.courses.all(), "title"),
            e.get_status_display(),
            e.status,
            pay_status,
            e.price_at_enrollment,
            e.entrance_fee_at_enrollment,
            paid,
            due,
            entrance_due,
            e.updated_at,
            e.internal_notes,
        ])
    return SheetSpec(
        title="Applications & enrollments",
        headers=["ID", "Applied at", "Student name", "Username", "Phone", "Email", "Course / Program", "Target type", "Season", "Group", "Courses (list)", "Status", "Status code", "Payment status", "Price (DZD)", "Entrance fee (DZD)", "Amount paid (DZD)", "Balance due (DZD)", "Entrance fee remaining (DZD)", "Updated at", "Internal notes"],
        rows=rows,
    )


_register(Dataset(
    key="courses.enrollments",
    title="Applications & enrollments",
    group="Courses & Learning",
    description="Student applications/enrollments with status, group, paid amounts and remaining balance.",
    build=build_courses_enrollments,
    filters=[
        SEARCH_FILTER,
        _select_filter("status", "Status", [{"value": k, "label": v} for k, v in ENROLLMENT_STATUS_LABELS.items()]),
        _select_filter("payment_status", "Payment status", [
            {"value": "PAID_IN_FULL", "label": "Paid in full"},
            {"value": "ENTRANCE_PAID", "label": "Entrance fee paid"},
            {"value": "PARTIAL", "label": "Partial payment"},
            {"value": "UNPAID", "label": "Unpaid"},
        ]),
        _text_filter("season", "Season ID"),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_courses_payments(p: Mapping[str, str]) -> SheetSpec:
    qs = FormationPayment.objects.select_related("enrollment__student__user", "enrollment__season__formation", "enrollment__season__program", "received_by").order_by("-received_at", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["enrollment__student__user__username", "enrollment__student__user__first_name", "enrollment__student__user__last_name", "enrollment__season__name", "reference", "note"], q))
    method = txt(p, "method")
    if method:
        qs = qs.filter(method=method)
    kind = txt(p, "kind")
    if kind:
        qs = qs.filter(kind=kind)
    season_id = fk_id(p, "season", "season_id")
    if season_id:
        qs = qs.filter(enrollment__season_id=season_id)
    qs = apply_date_window(qs, "received_at", p)

    method_labels = choice_map(FormationPayment, "method")
    kind_labels = choice_map(FormationPayment, "kind")
    rows = []
    for pm in qs:
        e = pm.enrollment
        u = e.student.user if e and e.student_id else None
        s = e.season if e and e.season_id else None
        rows.append([
            pm.id,
            f"RCP-{pm.id:05d}",
            pm.received_at,
            user_name(u),
            u.username if u else "",
            e.student.phone_number if e and e.student_id else "",
            s.name if s else "",
            (s.formation.title if s.formation_id else (s.program.title if s.program_id else "")) if s else "",
            e.group.name if e and e.group_id else "",
            pm.amount,
            kind_labels.get(pm.kind, pm.kind),
            method_labels.get(pm.method, pm.method),
            pm.reference,
            user_label(pm.received_by),
            pm.note,
        ])
    return SheetSpec(
        title="Course payments",
        headers=["Payment ID", "Receipt #", "Received at", "Student name", "Username", "Phone", "Season", "Course / Program", "Group", "Amount (DZD)", "Kind", "Method", "Reference", "Received by", "Note"],
        rows=rows,
    )


_register(Dataset(
    key="courses.payments",
    title="Course payments & receipts",
    group="Courses & Learning",
    description="Course tuition and entrance fee payments with receipt numbers, methods and student balances context.",
    build=build_courses_payments,
    filters=[
        SEARCH_FILTER,
        _select_filter("method", "Method", [{"value": k, "label": v} for k, v in FormationPayment.Method.choices]),
        _select_filter("kind", "Kind", [{"value": k, "label": v} for k, v in FormationPayment.Kind.choices]),
        _text_filter("season", "Season ID"),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_courses_attendance(p: Mapping[str, str]) -> SheetSpec:
    qs = (
        Attendance.objects.select_related(
            "session__season__formation", "session__season__program", "session__group", "session__teacher",
            "enrollment__student__user", "marked_by",
        )
        .order_by("-session__date", "-session__starts_at", "id")
    )
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["enrollment__student__user__username", "enrollment__student__user__first_name", "enrollment__student__user__last_name", "session__topic", "session__season__name"], q))
    status = txt(p, "status")
    if status:
        qs = qs.filter(status=status)
    season_id = fk_id(p, "season", "season_id")
    if season_id:
        qs = qs.filter(session__season_id=season_id)
    session_id = fk_id(p, "session", "session_id", "class_session")
    if session_id:
        qs = qs.filter(session_id=session_id)
    qs = apply_date_window(qs, "session__date", p)

    status_labels = choice_map(Attendance, "status")
    rows = []
    for a in qs:
        s = a.session
        season = s.season
        u = a.enrollment.student.user if a.enrollment_id and a.enrollment.student_id else None
        rows.append([
            a.id,
            s.date if s else None,
            s.starts_at if s else None,
            s.ends_at if s else None,
            season.name if season else "",
            (season.formation.title if season.formation_id else (season.program.title if season.program_id else "")) if season else "",
            s.group.name if s and s.group_id else "",
            s.session_number if s else None,
            s.topic if s else "",
            s.teacher.name if s and s.teacher_id else "",
            user_name(u),
            u.username if u else "",
            a.enrollment.student.phone_number if a.enrollment_id and a.enrollment.student_id else "",
            status_labels.get(a.status, a.status),
            a.marked_at,
            user_name(a.marked_by),
            a.note,
        ])
    return SheetSpec(
        title="Attendance register",
        headers=["ID", "Class date", "Starts at", "Ends at", "Season", "Course / Program", "Group", "Class #", "Topic", "Teacher", "Student name", "Username", "Student phone", "Attendance status", "Marked at", "Marked by", "Note"],
        rows=rows,
    )


_register(Dataset(
    key="courses.attendance",
    title="Attendance register",
    group="Courses & Learning",
    description="Per-class student attendance with teacher, group, topic and status.",
    build=build_courses_attendance,
    filters=[
        SEARCH_FILTER,
        _select_filter("status", "Status", [{"value": k, "label": v} for k, v in Attendance.Status.choices]),
        _text_filter("season", "Season ID"),
        _text_filter("session", "Class ID"),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_courses_classes(p: Mapping[str, str]) -> SheetSpec:
    qs = ClassSession.objects.select_related("teacher", "substitute_teacher", "season__formation", "season__program", "group").order_by("date", "starts_at", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["topic", "notes", "season__name", "teacher__name", "group__name"], q))
    season_id = fk_id(p, "season", "season_id")
    if season_id:
        qs = qs.filter(season_id=season_id)
    group_id = fk_id(p, "group", "group_id")
    if group_id:
        qs = qs.filter(group_id=group_id)
    comp = truthy(txt(p, "completed", "is_completed"))
    if comp is not None:
        qs = qs.filter(is_completed=comp)
    qs = apply_date_window(qs, "date", p)

    rows = [
        [
            c.id,
            c.season.name if c.season_id else "",
            (c.season.formation.title if c.season.formation_id else (c.season.program.title if c.season.program_id else "")) if c.season_id else "",
            c.group.name if c.group_id else "",
            c.session_number,
            c.date,
            c.starts_at,
            c.ends_at,
            c.hours,
            c.topic,
            "Completed" if c.is_completed else "Scheduled",
            c.teacher.name if c.teacher_id else "",
            c.substitute_teacher.name if c.substitute_teacher_id else "",
            c.notes,
        ]
        for c in qs
    ]
    return SheetSpec(
        title="Classes",
        headers=["ID", "Season", "Course / Program", "Group", "Class #", "Date", "Starts at", "Ends at", "Hours", "Topic", "Status", "Teacher", "Substitute teacher", "Notes"],
        rows=rows,
    )


_register(Dataset(
    key="courses.classes",
    title="Classes / sessions",
    group="Courses & Learning",
    description="Generated and manual classes with dates, times, teacher hours and completion status.",
    build=build_courses_classes,
    filters=[
        SEARCH_FILTER,
        _text_filter("season", "Season ID"),
        _select_filter("completed", "Completion", [{"value": "true", "label": "Completed"}, {"value": "false", "label": "Scheduled"}]),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_courses_students(p: Mapping[str, str]) -> SheetSpec:
    qs = StudentProfile.objects.select_related("user").order_by("user__last_name", "user__first_name", "user__username")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["user__username", "user__first_name", "user__last_name", "user__email", "phone_number"], q))
    students = list(qs)
    student_ids = [s.id for s in students]

    enrollments_by_student: dict[int, list[Enrollment]] = {sid: [] for sid in student_ids}
    for e in Enrollment.objects.filter(student_id__in=student_ids).select_related("season__formation", "season__program").prefetch_related("payments"):
        enrollments_by_student.setdefault(e.student_id, []).append(e)

    wishlists: dict[int, list[str]] = {sid: [] for sid in student_ids}
    for w in WishlistEntry.objects.filter(student_id__in=student_ids).select_related("formation", "program"):
        title = w.formation.title if w.formation_id else (w.program.title if w.program_id else "")
        if title and title not in wishlists.setdefault(w.student_id, []):
            wishlists[w.student_id].append(title)

    rows = []
    for s in students:
        u = s.user
        enrollments = enrollments_by_student.get(s.id, [])
        active = [e for e in enrollments if e.status not in {"REJECTED", "WITHDRAWN", "LEFT"}]
        completed = [e for e in enrollments if e.status == Enrollment.Status.COMPLETED]
        paid = money_sum(pm.amount for e in enrollments for pm in e.payments.all())
        due = money_sum(enrollment_money(e)[1] for e in active)
        rows.append([
            s.id,
            u.id,
            u.get_full_name() or u.username,
            u.username,
            u.email,
            s.phone_number,
            len(enrollments),
            len(active),
            len(completed),
            paid,
            due,
            ", ".join(wishlists.get(s.id, [])),
            s.created_at,
            u.date_joined,
        ])
    return SheetSpec(
        title="Students",
        headers=["Student ID", "User ID", "Full name", "Username", "Email", "Phone", "Total applications", "Active enrollments", "Completed", "Total paid (DZD)", "Balance due (DZD)", "Interested courses", "Profile created", "Account created"],
        rows=rows,
    )


_register(Dataset(
    key="courses.students",
    title="Students directory",
    group="Courses & Learning",
    description="Student profiles with contact info, enrollment counts, tuition paid/balance and interested courses.",
    build=build_courses_students,
    filters=[SEARCH_FILTER],
))


def build_courses_teachers(p: Mapping[str, str]) -> SheetSpec:
    qs = Teacher.objects.prefetch_related("formations").order_by("name", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["name", "email", "phone"], q))
    active = truthy(txt(p, "active", "is_active"))
    if active is not None:
        qs = qs.filter(is_active=active)
    teachers = list(qs)
    stats = {
        r["teacher_id"]: r
        for r in ClassSession.objects.filter(teacher_id__in=[t.id for t in teachers], is_completed=True)
        .values("teacher_id")
        .annotate(hours=Sum("hours"), n=Count("id"))
    }
    scheduled = {
        r["teacher_id"]: r["n"]
        for r in ClassSession.objects.filter(teacher_id__in=[t.id for t in teachers], is_completed=False).values("teacher_id").annotate(n=Count("id"))
    }
    rows = [
        [
            t.id,
            t.name,
            t.email,
            t.phone,
            t.is_active,
            len(list(t.formations.all())),
            names_of(t.formations.all(), "title"),
            (stats.get(t.id, {}).get("n") or 0),
            (stats.get(t.id, {}).get("hours") or Decimal("0")),
            (scheduled.get(t.id) or 0),
        ]
        for t in teachers
    ]
    return SheetSpec(
        title="Teachers & hours",
        headers=["ID", "Name", "Email", "Phone", "Active", "Assigned courses", "Course titles", "Completed classes", "Completed hours", "Scheduled classes"],
        rows=rows,
    )


_register(Dataset(
    key="courses.teachers",
    title="Teachers & teaching hours",
    group="Courses & Learning",
    description="Teacher contact details, assigned courses and completed/scheduled teaching hours.",
    build=build_courses_teachers,
    filters=[SEARCH_FILTER, _select_filter("active", "Active", [{"value": "true", "label": "Active"}, {"value": "false", "label": "Inactive"}])],
))


def build_courses_certificates(p: Mapping[str, str]) -> SheetSpec:
    qs = Certificate.objects.select_related("issued_by").order_by("-issued_at", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["student_name", "course_title", "season_name"], q))
    rows = [
        [
            c.id,
            str(c.token),
            c.student_name,
            c.course_title,
            c.season_name,
            c.group_name,
            c.starts_on,
            c.ends_on,
            c.issued_at,
            user_label(c.issued_by),
        ]
        for c in qs
    ]
    return SheetSpec(
        title="Certificates",
        headers=["ID", "Verification token", "Student name", "Course title", "Season", "Group", "Starts on", "Ends on", "Issued at", "Issued by"],
        rows=rows,
    )


_register(Dataset(
    key="courses.certificates",
    title="Certificates",
    group="Courses & Learning",
    description="Issued course certificates with verification tokens.",
    build=build_courses_certificates,
    filters=[SEARCH_FILTER],
))


def build_courses_taxonomy(p: Mapping[str, str]) -> SheetSpec:
    cats = Category.objects.prefetch_related("formations", "programs").order_by("name")
    tags = Tag.objects.prefetch_related("formations").order_by("name")
    q = txt(p, "q", "search").lower()
    rows = []
    for c in cats:
        if q and q not in f"{c.name} {c.name_ar}".lower():
            continue
        rows.append(["Category", c.id, c.name, c.name_ar, c.slug, c.formations.count(), c.programs.count()])
    for t in tags:
        if q and q not in f"{t.name} {t.name_ar}".lower():
            continue
        rows.append(["Tag", t.id, t.name, t.name_ar, t.slug, t.formations.count(), None])
    return SheetSpec(
        title="Categories & tags",
        headers=["Type", "ID", "Name", "Name (AR)", "Slug", "Courses", "Programs"],
        rows=rows,
    )


_register(Dataset(
    key="courses.taxonomy",
    title="Course categories & tags",
    group="Courses & Learning",
    description="Course categories and tags with usage counts.",
    build=build_courses_taxonomy,
    filters=[SEARCH_FILTER],
))


# ---------------------------------------------------------------------------
# TEAM & MANAGEMENT
# ---------------------------------------------------------------------------

WORKER_STATUS_MAP = choice_map(WorkerProfile, "status")


def build_team_tasks(p: Mapping[str, str]) -> SheetSpec:
    qs = Task.objects.select_related("assigned_to", "assigned_group", "completed_by", "created_by").order_by("-start_date", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["name", "description", "assigned_to__username", "assigned_to__first_name", "assigned_to__last_name", "assigned_group__name"], q))
    status = txt(p, "status").lower()
    if status in {"open", "pending"}:
        qs = qs.filter(is_completed=False)
    elif status in {"completed", "done"}:
        qs = qs.filter(is_completed=True)
    group_id = fk_id(p, "group", "group_id")
    if group_id:
        qs = qs.filter(assigned_group_id=group_id)
    if txt(p, "_is_superuser") != "1":
        uid = fk_id(p, "_user_id")
        if uid:
            qs = qs.filter(Q(assigned_to_id=uid) | Q(assigned_group__user__pk=uid)).distinct()
        else:
            qs = qs.none()
    qs = apply_date_window(qs, "start_date", p)
    rows = [
        [
            t.id,
            t.name,
            t.description,
            t.start_date,
            t.end_date,
            "Completed" if t.is_completed else "Open",
            user_label(t.assigned_to),
            t.assigned_group.name if t.assigned_group_id else "",
            t.completed_at,
            user_label(t.completed_by),
            user_label(t.created_by),
            t.created_at,
        ]
        for t in qs
    ]
    return SheetSpec(
        title="Tasks",
        headers=["ID", "Task", "Description", "Start date", "End date", "Status", "Assigned to", "Assigned group", "Completed at", "Completed by", "Created by", "Created at"],
        rows=rows,
    )


_register(Dataset(
    key="team.tasks",
    title="Team tasks",
    group="Team & Operations",
    description="Staff tasks with assignees, due dates and completion status.",
    build=build_team_tasks,
    filters=[
        SEARCH_FILTER,
        _select_filter("status", "Status", [{"value": "open", "label": "Open"}, {"value": "completed", "label": "Completed"}]),
        _text_filter("group", "Group ID (tasks)"),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_team_reminders(p: Mapping[str, str]) -> SheetSpec:
    qs = Reminder.objects.select_related("user").order_by("due_date", "id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["name", "description", "user__username", "user__first_name", "user__last_name"], q))
    status = txt(p, "status").lower()
    if status in {"open", "pending"}:
        qs = qs.filter(is_completed=False)
    elif status in {"completed", "done"}:
        qs = qs.filter(is_completed=True)
    if txt(p, "_is_superuser") != "1":
        uid = fk_id(p, "_user_id")
        qs = qs.filter(user_id=uid) if uid else qs.none()
    qs = apply_date_window(qs, "due_date", p)
    rows = [
        [r.id, r.name, r.description, user_label(r.user), r.due_date, "Completed" if r.is_completed else "Pending", r.completed_at, r.created_at]
        for r in qs
    ]
    return SheetSpec(
        title="Reminders",
        headers=["ID", "Reminder", "Description", "Owner", "Due date", "Status", "Completed at", "Created at"],
        rows=rows,
    )


_register(Dataset(
    key="team.reminders",
    title="Team reminders",
    group="Team & Operations",
    description="Personal and staff reminders with due dates.",
    build=build_team_reminders,
    filters=[
        SEARCH_FILTER,
        _select_filter("status", "Status", [{"value": "open", "label": "Pending"}, {"value": "completed", "label": "Completed"}]),
        DATE_FROM_FILTER,
        DATE_TO_FILTER,
    ],
))


def build_team_workers(p: Mapping[str, str]) -> SheetSpec:
    qs = WorkerProfile.objects.select_related("user").order_by("user__username")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["user__username", "user__first_name", "user__last_name", "user__email", "phone_number", "role", "notes"], q))
    status = txt(p, "status")
    if status:
        qs = qs.filter(status=status)
    workers = list(qs)
    user_ids = [w.user_id for w in workers]
    pay_totals = {r["worker_id"]: r["total"] for r in WorkerPayment.objects.filter(worker_id__in=user_ids).values("worker_id").annotate(total=Sum("amount"))}
    pay_counts = {r["worker_id"]: r["n"] for r in WorkerPayment.objects.filter(worker_id__in=user_ids).values("worker_id").annotate(n=Count("id"))}
    open_tasks = {r["assigned_to_id"]: r["n"] for r in Task.objects.filter(assigned_to_id__in=user_ids, is_completed=False).values("assigned_to_id").annotate(n=Count("id"))}
    done_tasks = {r["assigned_to_id"]: r["n"] for r in Task.objects.filter(assigned_to_id__in=user_ids, is_completed=True).values("assigned_to_id").annotate(n=Count("id"))}
    rows = [
        [
            w.id,
            w.user_id,
            w.user.username,
            w.user.get_full_name() or w.user.username,
            w.user.email,
            w.phone_number,
            w.role,
            WORKER_STATUS_MAP.get(w.status, w.status),
            w.user.is_staff,
            w.user.is_active,
            open_tasks.get(w.user_id, 0),
            done_tasks.get(w.user_id, 0),
            pay_counts.get(w.user_id, 0),
            pay_totals.get(w.user_id) or ZERO,
            w.notes,
            w.created_at,
        ]
        for w in workers
    ]
    return SheetSpec(
        title="Workers",
        headers=["Worker profile ID", "User ID", "Username", "Full name", "Email", "Phone", "Role", "Status", "Staff access", "Active account", "Open tasks", "Completed tasks", "Payments count", "Total paid (DZD)", "Notes", "Created at"],
        rows=rows,
    )


_register(Dataset(
    key="team.workers",
    title="Workers directory",
    group="Team & Operations",
    description="Worker accounts with role, status, task counts and total worker payments.",
    build=build_team_workers,
    filters=[SEARCH_FILTER, _select_filter("status", "Status", [{"value": k, "label": v} for k, v in WORKER_STATUS_MAP.items()])],
    superuser_only=True,
))


def build_team_worker_payments(p: Mapping[str, str]) -> SheetSpec:
    qs = WorkerPayment.objects.select_related("worker", "created_by").order_by("-paid_on", "-id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["worker__username", "worker__first_name", "worker__last_name", "note"], q))
    worker_id = fk_id(p, "worker", "worker_id")
    if worker_id:
        qs = qs.filter(worker_id=worker_id)
    qs = apply_date_window(qs, "paid_on", p)
    rows = [
        [
            wp.id,
            wp.paid_on,
            wp.worker.username if wp.worker_id else "",
            user_name(wp.worker),
            wp.amount,
            wp.note,
            user_label(wp.created_by),
            wp.created_at,
        ]
        for wp in qs
    ]
    return SheetSpec(
        title="Worker payments",
        headers=["ID", "Paid on", "Worker username", "Worker full name", "Amount (DZD)", "Note", "Recorded by", "Recorded at"],
        rows=rows,
    )


_register(Dataset(
    key="team.worker_payments",
    title="Worker payments",
    group="Team & Operations",
    description="Salary and payment records paid to workers.",
    build=build_team_worker_payments,
    filters=[SEARCH_FILTER, _text_filter("worker", "Worker user ID"), DATE_FROM_FILTER, DATE_TO_FILTER],
    superuser_only=True,
))


# ---------------------------------------------------------------------------
# ARTICLES & CONTENT
# ---------------------------------------------------------------------------

def build_articles(p: Mapping[str, str]) -> SheetSpec:
    qs = Article.objects.select_related("author").prefetch_related("categories", "tags").order_by("-published_at", "-created_at")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["title", "title_ar", "summary", "author__username"], q))
    pub = txt(p, "published", "is_published")
    if truthy(pub) is not None:
        qs = qs.filter(is_published=truthy(pub))
    lang = txt(p, "language")
    if lang:
        qs = qs.filter(language=lang)
    rows = [
        [
            a.id,
            a.title,
            a.title_ar,
            a.slug,
            a.language,
            user_name(a.author),
            names_of(a.categories.all()),
            names_of(a.tags.all()),
            "Published" if a.is_published else "Draft",
            "Yes" if a.is_featured else "No",
            a.published_at,
            a.created_at,
            a.updated_at,
            a.summary,
        ]
        for a in qs
    ]
    return SheetSpec(
        title="Articles",
        headers=["ID", "Title", "Title (AR)", "Slug", "Language", "Author", "Categories", "Tags", "Status", "Featured", "Published at", "Created at", "Updated at", "Summary"],
        rows=rows,
    )


_register(Dataset(
    key="articles.articles",
    title="Articles library",
    group="Articles & Content",
    description="Published and draft articles with author, categories, tags and dates.",
    build=build_articles,
    filters=[
        SEARCH_FILTER,
        _select_filter("published", "Status", [{"value": "true", "label": "Published"}, {"value": "false", "label": "Draft"}]),
        _text_filter("language", "Language code"),
    ],
))


def build_articles_taxonomy(p: Mapping[str, str]) -> SheetSpec:
    cats = ArticleCategory.objects.prefetch_related("articles").order_by("name")
    tags = ArticleTag.objects.prefetch_related("articles").order_by("name")
    rows = []
    for c in cats:
        rows.append(["Category", c.id, c.name, c.name_ar, c.slug, c.articles.count(), c.created_at])
    for t in tags:
        rows.append(["Tag", t.id, t.name, t.name_ar, t.slug, t.articles.count(), t.created_at])
    return SheetSpec(
        title="Article taxonomy",
        headers=["Type", "ID", "Name", "Name (AR)", "Slug", "Articles", "Created at"],
        rows=rows,
    )


_register(Dataset(
    key="articles.taxonomy",
    title="Article categories & tags",
    group="Articles & Content",
    description="Article categories and tags with article counts.",
    build=build_articles_taxonomy,
))


# ---------------------------------------------------------------------------
# ACCOUNTS (superuser only)
# ---------------------------------------------------------------------------

def build_accounts_users(p: Mapping[str, str]) -> SheetSpec:
    User = get_user_model()
    qs = User.objects.prefetch_related("groups").order_by("id")
    q = txt(p, "q", "search")
    if q:
        qs = qs.filter(icontains_q(["username", "email", "first_name", "last_name"], q))
    staff = truthy(txt(p, "staff", "is_staff"))
    if staff is not None:
        qs = qs.filter(is_staff=staff)
    active = truthy(txt(p, "active", "is_active"))
    if active is not None:
        qs = qs.filter(is_active=active)

    rows = []
    for u in qs:
        roles = []
        if hasattr(u, "customer_profile"):
            roles.append("Customer")
        if hasattr(u, "student_profile"):
            roles.append("Student")
        if hasattr(u, "workerprofile"):
            roles.append("Worker")
        if u.is_staff:
            roles.append("Staff")
        rows.append([
            u.id,
            u.username,
            u.get_full_name(),
            u.first_name,
            u.last_name,
            u.email,
            ", ".join(roles),
            u.is_staff,
            u.is_superuser,
            u.is_active,
            names_of(u.groups.all()),
            u.last_login,
            u.date_joined,
        ])
    return SheetSpec(
        title="User accounts",
        headers=["ID", "Username", "Full name", "First name", "Last name", "Email", "Roles", "Is staff", "Is superuser", "Is active", "Groups", "Last login", "Date joined"],
        rows=rows,
    )


_register(Dataset(
    key="accounts.users",
    title="User accounts (no passwords)",
    group="Accounts & Access",
    description="User accounts and roles. Password hashes are never included.",
    build=build_accounts_users,
    superuser_only=True,
    filters=[
        SEARCH_FILTER,
        _select_filter("staff", "Staff access", [{"value": "true", "label": "Staff"}, {"value": "false", "label": "Non-staff"}]),
        _select_filter("active", "Account state", [{"value": "true", "label": "Active"}, {"value": "false", "label": "Inactive"}]),
    ],
))


# ---------------------------------------------------------------------------
# Full database Excel workbook
# ---------------------------------------------------------------------------

EXCLUDED_FULL_DB_MODELS = {("sessions", "session")}


def _model_label_fields(model) -> list[tuple[str, str, Any]]:
    """Return (header, kind, field) descriptors for export columns."""
    User = get_user_model()
    out = []
    for f in model._meta.concrete_fields:
        if model is User and f.name == "password":
            continue
        verbose = str(f.verbose_name or f.name).strip()
        if f.is_relation and not f.many_to_many:
            label = verbose[:1].upper() + verbose[1:] if verbose else f.name
            out.append((f"{label} ID", "fk_id", f))
            out.append((f"{label} name", "fk_label", f))
        else:
            label = "ID" if f.primary_key else (verbose[:1].upper() + verbose[1:])
            out.append((label, "field", f))
    for m2m in model._meta.many_to_many:
        verbose = str(m2m.verbose_name or m2m.name).strip()
        label = verbose[:1].upper() + verbose[1:]
        out.append((f"{label} (all)", "m2m", m2m))
    return out


def full_database_sheets() -> list[SheetSpec]:
    User = get_user_model()
    models = [
        m
        for m in apps.get_models()
        if (m._meta.app_label.lower(), m._meta.model_name.lower()) not in EXCLUDED_FULL_DB_MODELS
    ]
    models.sort(key=lambda m: (m._meta.app_label.lower(), m._meta.model_name.lower()))

    used_sheet_names = {"Overview"}
    entries = []
    for model in models:
        raw_title = f"{model._meta.app_label}.{model.__name__}"
        clean_title = sanitize_sheet_name(raw_title, used_sheet_names)
        notes = []
        if model is User:
            notes.append("Password hashes omitted for security.")
        if model._meta.many_to_many:
            notes.append("Relationship lists show related records separated by commas (first 100).")
        notes.append("Foreign keys show numeric ID plus related record label.")
        entries.append((model, clean_title, " ".join(notes)))

    overview_rows = [
        [clean_title, model._meta.label, model._meta.db_table, model.objects.count(), notes]
        for model, clean_title, notes in entries
    ]
    sheets: list[SheetSpec] = [
        SheetSpec(
            title="Overview",
            headers=["Worksheet", "Model", "Database table", "Records", "Notes"],
            rows=overview_rows,
        )
    ]

    for model, clean_title, _notes in entries:
        field_specs = _model_label_fields(model)
        headers = [label for label, _kind, _fld in field_specs]
        fk_names = [f.name for f in model._meta.concrete_fields if f.is_relation and not f.many_to_many]
        m2m_names = [f.name for f in model._meta.many_to_many]

        def make_rows(m=model, specs=field_specs, fks=fk_names, m2ms=m2m_names):
            qs = m.objects.all().order_by("pk")
            if fks:
                qs = qs.select_related(*fks)
            if m2ms:
                qs = qs.prefetch_related(*m2ms)
            for obj in qs.iterator(chunk_size=1000):
                row = []
                for _header, kind, fld in specs:
                    if kind == "m2m":
                        try:
                            items = list(getattr(obj, fld.name).all())
                        except Exception:
                            items = []
                        names = [str(x) for x in items[:100] if x is not None]
                        text = ", ".join(names)
                        if len(items) > 100:
                            text += f" (+{len(items) - 100} more)"
                        row.append(text)
                    elif kind == "fk_id":
                        row.append(getattr(obj, fld.attname, None))
                    elif kind == "fk_label":
                        if getattr(obj, fld.attname, None) is None:
                            row.append(None)
                        else:
                            try:
                                row.append(str(getattr(obj, fld.name)))
                            except Exception:
                                row.append("")
                    else:
                        row.append(getattr(obj, fld.attname, None))
                yield row

        sheets.append(SheetSpec(title=clean_title, headers=headers, rows=make_rows()))

    return sheets


def dataset_counts(keys: list[str] | None = None) -> dict[str, int]:
    """Cheap approximate live counts for the Export Center cards."""
    mapping = {
        "stock.products": Product,
        "stock.movements": Stock_Update,
        "stock.locations": Block,
        "stock.categories": ProductCategory,
        "store.sales": Sale,
        "store.sale_items": SaleItem,
        "store.payments": StorePayment,
        "store.proformas": Proforma,
        "store.deliveries": Delivery,
        "store.customers": CustomerProfile,
        "store.price_changes": ProductPriceHistory,
        "store.wishlists": None,  # handled below
        "courses.catalogue": Formation,
        "courses.programs": Program,
        "courses.seasons": Season,
        "courses.groups": SeasonGroup,
        "courses.enrollments": Enrollment,
        "courses.payments": FormationPayment,
        "courses.attendance": Attendance,
        "courses.classes": ClassSession,
        "courses.students": StudentProfile,
        "courses.teachers": Teacher,
        "courses.certificates": Certificate,
        "courses.taxonomy": None,
        "team.tasks": Task,
        "team.reminders": Reminder,
        "team.workers": WorkerProfile,
        "team.worker_payments": WorkerPayment,
        "articles.articles": Article,
        "articles.taxonomy": None,
        "accounts.users": get_user_model(),
    }
    from store.models import WishlistItem

    special = {
        "stock.locations": lambda: f"{Block.objects.count()} blocks / {SubBlock.objects.count()} sub-blocks",
        "store.wishlists": lambda: WishlistItem.objects.count(),
        "courses.taxonomy": lambda: f"{Category.objects.count()} categories / {Tag.objects.count()} tags",
        "articles.taxonomy": lambda: f"{ArticleCategory.objects.count()} categories / {ArticleTag.objects.count()} tags",
    }
    result = {}
    for key in keys or list(DATASETS):
        if key in special:
            result[key] = special[key]()  # type: ignore[assignment]
        elif mapping.get(key) is not None:
            result[key] = mapping[key].objects.count()
    return result
