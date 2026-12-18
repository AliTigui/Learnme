import uuid
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q, Sum
from django.utils import timezone


class CustomerProfile(models.Model):
    class CustomerType(models.TextChoices):
        INDIVIDUAL = "INDIVIDUAL", "Individual"
        COMPANY = "COMPANY", "Company"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="customer_profile",
    )
    customer_type = models.CharField(
        max_length=20,
        choices=CustomerType.choices,
        default=CustomerType.INDIVIDUAL,
    )
    company_name = models.CharField(max_length=200, blank=True)
    phone = models.CharField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def clean(self):
        super().clean()
        if self.customer_type == self.CustomerType.COMPANY and not self.company_name.strip():
            raise ValidationError({"company_name": "Company name is required for company accounts."})
        if self.customer_type == self.CustomerType.INDIVIDUAL:
            self.company_name = ""

    def __str__(self):
        return self.company_name or self.user.get_full_name() or self.user.get_username()


class CustomerContact(models.Model):
    class ContactType(models.TextChoices):
        PHONE = "PHONE", "Phone"
        INSTAGRAM = "INSTAGRAM", "Instagram"
        TIKTOK = "TIKTOK", "TikTok"
        MESSENGER = "MESSENGER", "Messenger"
        FACEBOOK = "FACEBOOK", "Facebook"
        WHATSAPP = "WHATSAPP", "WhatsApp"
        OTHER = "OTHER", "Other"

    customer = models.ForeignKey(CustomerProfile, on_delete=models.CASCADE, related_name="contacts")
    contact_type = models.CharField(max_length=20, choices=ContactType.choices)
    label = models.CharField(max_length=60, blank=True)
    value = models.CharField(max_length=255)
    is_primary = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-is_primary", "contact_type", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["customer", "contact_type", "value"],
                name="store_unique_customer_contact",
            )
        ]

    def __str__(self):
        return f"{self.get_contact_type_display()}: {self.value}"


class CustomerAddress(models.Model):
    customer = models.ForeignKey(CustomerProfile, on_delete=models.CASCADE, related_name="addresses")
    label = models.CharField(max_length=80, default="Home")
    recipient_name = models.CharField(max_length=160)
    phone = models.CharField(max_length=40)
    address_line = models.TextField()
    city = models.CharField(max_length=100)
    wilaya = models.CharField(max_length=100)
    postal_code = models.CharField(max_length=20, blank=True)
    delivery_notes = models.TextField(blank=True)
    is_default = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-is_default", "label"]

    def __str__(self):
        return f"{self.label} - {self.city}, {self.wilaya}"

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        if self.is_default:
            CustomerAddress.objects.filter(customer=self.customer).exclude(pk=self.pk).update(is_default=False)


class Wishlist(models.Model):
    # Authenticated customers own a wishlist through ``customer``. Visitors who
    # have not signed in own theirs through an opaque ``guest_key`` cookie, so
    # they can build and share lists without creating an account.
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="store_wishlists",
        null=True,
        blank=True,
    )
    guest_key = models.CharField(max_length=64, blank=True, default="", db_index=True)
    name = models.CharField(max_length=120, default="My wishlist")
    share_token = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    is_public = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["customer", "name"],
                name="store_unique_wishlist_name_per_customer",
            ),
            models.UniqueConstraint(
                fields=["guest_key", "name"],
                condition=~Q(guest_key=""),
                name="store_unique_guest_wishlist_name",
            ),
        ]

    def __str__(self):
        return f"{self.name} - {self.customer or 'Guest'}"


class WishlistItem(models.Model):
    wishlist = models.ForeignKey(
        Wishlist,
        on_delete=models.CASCADE,
        related_name="items",
        null=True,
        blank=True,
    )
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="store_wishlist_items",
        null=True,
        blank=True,
    )
    product = models.ForeignKey("stock.Product", on_delete=models.CASCADE, related_name="wishlist_entries")
    quantity = models.PositiveIntegerField(default=1, validators=[MinValueValidator(1)])
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["wishlist", "product"], name="store_unique_wishlist_product")
        ]

    def __str__(self):
        return f"{self.wishlist or self.customer} - {self.product}"


class Cart(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        CHECKED_OUT = "CHECKED_OUT", "Checked out"
        ABANDONED = "ABANDONED", "Abandoned"

    customer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="store_carts")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["customer"],
                condition=Q(status="ACTIVE"),
                name="store_one_active_cart_per_customer",
            )
        ]

    def __str__(self):
        return f"Cart #{self.pk} - {self.customer} ({self.status})"


class CartItem(models.Model):
    cart = models.ForeignKey(Cart, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey("stock.Product", on_delete=models.PROTECT, related_name="cart_items")
    quantity = models.PositiveIntegerField(default=1, validators=[MinValueValidator(1)])
    added_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["cart", "product"], name="store_unique_cart_product")
        ]

    def __str__(self):
        return f"{self.quantity} x {self.product}"


class Sale(models.Model):
    class FulfillmentMethod(models.TextChoices):
        IN_STORE = "IN_STORE", "Purchase in store"
        DELIVERY = "DELIVERY", "Delivery"

    class Status(models.TextChoices):
        CONFIRMED = "CONFIRMED", "Confirmed"
        COMPLETED = "COMPLETED", "Completed"
        RETURNED = "RETURNED", "Returned"
        CANCELLED = "CANCELLED", "Cancelled"

    class PaymentStatus(models.TextChoices):
        UNPAID = "UNPAID", "Unpaid"
        PARTIAL = "PARTIAL", "Partially paid"
        PAID = "PAID", "Paid"
        REFUNDED = "REFUNDED", "Refunded"

    reference = models.CharField(max_length=32, unique=True, editable=False)
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="store_sales",
    )
    # Snapshot fields preserve invoice identity if the customer later edits their profile.
    customer_name = models.CharField(max_length=200, blank=True)
    customer_email = models.EmailField(blank=True)
    customer_phone = models.CharField(max_length=40, blank=True)
    customer_company_name = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="store_sales_created")
    fulfillment_method = models.CharField(max_length=20, choices=FulfillmentMethod.choices)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.CONFIRMED)
    payment_status = models.CharField(max_length=20, choices=PaymentStatus.choices, default=PaymentStatus.UNPAID)
    currency = models.CharField(max_length=3, default="DZD")
    subtotal = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    discount_total = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    shipping_fee = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    total = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    customer_note = models.TextField(blank=True)
    internal_note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    returned_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["created_at", "status"], name="store_sale_date_status_idx"),
            models.Index(fields=["customer", "created_at"], name="store_sale_customer_date_idx"),
        ]

    def save(self, *args, **kwargs):
        if not self.reference:
            self.reference = f"SO-{timezone.now():%Y%m%d}-{uuid.uuid4().hex[:8].upper()}"
        super().save(*args, **kwargs)

    @property
    def amount_paid(self):
        return self.payments.aggregate(total=Sum("amount"))["total"] or Decimal("0.00")

    @property
    def balance_due(self):
        return max(self.total - self.amount_paid, Decimal("0.00"))

    def refresh_payment_status(self):
        paid = self.amount_paid
        if paid <= Decimal("0.00"):
            new_status = self.PaymentStatus.UNPAID
        elif paid < self.total:
            new_status = self.PaymentStatus.PARTIAL
        else:
            new_status = self.PaymentStatus.PAID
        if self.payment_status != new_status:
            self.payment_status = new_status
            self.save(update_fields=["payment_status"])

    def __str__(self):
        return self.reference


class SaleItem(models.Model):
    sale = models.ForeignKey(Sale, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey("stock.Product", on_delete=models.PROTECT, related_name="sale_items")
    product_name = models.CharField(max_length=200)
    product_reference = models.CharField(max_length=100)
    quantity = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    purchase_price = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    selling_price = models.DecimalField(max_digits=12, decimal_places=2)
    final_unit_price = models.DecimalField(max_digits=12, decimal_places=2)
    discount_reason = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["id"]

    @property
    def line_total(self):
        return self.final_unit_price * self.quantity

    @property
    def line_discount(self):
        return (self.selling_price - self.final_unit_price) * self.quantity

    @property
    def line_profit(self):
        return (self.final_unit_price - self.purchase_price) * self.quantity

    def __str__(self):
        return f"{self.quantity} x {self.product_name} ({self.sale.reference})"


class Payment(models.Model):
    """A cash collection. This application intentionally supports cash only."""
    sale = models.ForeignKey(Sale, on_delete=models.PROTECT, related_name="payments")
    amount = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    note = models.TextField(blank=True)
    received_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="store_payments_received")
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-received_at"]

    def clean(self):
        super().clean()
        if self.sale_id and self.sale.status == Sale.Status.CANCELLED:
            raise ValidationError("A payment cannot be recorded for a cancelled sale.")

    def __str__(self):
        return f"Cash {self.amount} {self.sale.currency} - {self.sale.reference}"


class Delivery(models.Model):
    class Provider(models.TextChoices):
        IN_HOUSE = "IN_HOUSE", "Store delivery"
        YALIDINE = "YALIDINE", "Yalidine"
        ALGERIA_POST = "ALGERIA_POST", "Algérie Poste"
        OTHER = "OTHER", "Other carrier"

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending preparation"
        READY = "READY", "Ready for pickup"
        SHIPPED = "SHIPPED", "Shipped"
        IN_TRANSIT = "IN_TRANSIT", "In transit"
        DELIVERED = "DELIVERED", "Delivered"
        RETURNED = "RETURNED", "Returned to store"
        FAILED = "FAILED", "Delivery failed"
        CANCELLED = "CANCELLED", "Cancelled"

    sale = models.OneToOneField(Sale, on_delete=models.PROTECT, related_name="delivery")
    provider = models.CharField(max_length=20, choices=Provider.choices, default=Provider.IN_HOUSE)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    recipient_name = models.CharField(max_length=160)
    phone = models.CharField(max_length=40)
    address_line = models.TextField()
    city = models.CharField(max_length=100)
    wilaya = models.CharField(max_length=100)
    postal_code = models.CharField(max_length=20, blank=True)
    delivery_notes = models.TextField(blank=True)
    tracking_number = models.CharField(max_length=120, blank=True)
    estimated_delivery_date = models.DateField(null=True, blank=True)
    shipped_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    returned_at = models.DateTimeField(null=True, blank=True)
    management_task = models.ForeignKey(
        "management.Task", on_delete=models.SET_NULL, null=True, blank=True, related_name="store_deliveries"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Delivery for {self.sale.reference}"


class Proforma(models.Model):
    class Validity(models.TextChoices):
        VALID = "VALID", "Valid"
        INVALID = "INVALID", "Invalid"

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        ISSUED = "ISSUED", "Issued"
        ACCEPTED = "ACCEPTED", "Accepted"
        EXPIRED = "EXPIRED", "Expired"
        CONVERTED = "CONVERTED", "Converted to sale"
        CANCELLED = "CANCELLED", "Cancelled"

    reference = models.CharField(max_length=32, unique=True, editable=False)
    customer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="store_proformas")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="store_proformas_created")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ISSUED)
    currency = models.CharField(max_length=3, default="DZD")
    subtotal = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    discount_total = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    total = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    valid_until = models.DateField(null=True, blank=True)
    note = models.TextField(blank=True)
    converted_sale = models.OneToOneField(Sale, on_delete=models.SET_NULL, null=True, blank=True, related_name="source_proforma")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def save(self, *args, **kwargs):
        if not self.reference:
            self.reference = f"PF-{timezone.now():%Y%m%d}-{uuid.uuid4().hex[:8].upper()}"
        super().save(*args, **kwargs)

    def __str__(self):
        return self.reference

    @property
    def validity_status(self):
        items = list(self.items.all())
        return self.Validity.VALID if items and all(not item.price_changed for item in items) else self.Validity.INVALID


class ProformaItem(models.Model):
    proforma = models.ForeignKey(Proforma, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey("stock.Product", on_delete=models.PROTECT, related_name="proforma_items")
    product_name = models.CharField(max_length=200)
    product_reference = models.CharField(max_length=100)
    quantity = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    unit_price = models.DecimalField(max_digits=12, decimal_places=2)
    final_unit_price = models.DecimalField(max_digits=12, decimal_places=2)

    @property
    def price_changed(self):
        # Compare the catalog snapshot, preserving any staff-approved discount.
        return self.unit_price != self.product.price

    @property
    def line_total(self):
        return self.final_unit_price * self.quantity

    def __str__(self):
        return f"{self.quantity} x {self.product_name}"


class ProductPriceHistory(models.Model):
    product = models.ForeignKey("stock.Product", on_delete=models.PROTECT, related_name="price_history")
    old_purchase_price = models.DecimalField(max_digits=12, decimal_places=2)
    new_purchase_price = models.DecimalField(max_digits=12, decimal_places=2)
    old_selling_price = models.DecimalField(max_digits=12, decimal_places=2)
    new_selling_price = models.DecimalField(max_digits=12, decimal_places=2)
    reason = models.CharField(max_length=255, blank=True)
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="store_price_changes")
    changed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-changed_at"]

    def __str__(self):
        return f"Price change: {self.product} at {self.changed_at:%Y-%m-%d %H:%M}"
