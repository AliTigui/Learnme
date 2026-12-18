from django.contrib import admin

from .models import (
    Cart, CartItem, CustomerAddress, CustomerContact, CustomerProfile,
    Delivery, Payment, ProductPriceHistory, Proforma, ProformaItem,
    Sale, SaleItem, Wishlist, WishlistItem,
)


class CustomerContactInline(admin.TabularInline):
    model = CustomerContact
    extra = 0


class CustomerAddressInline(admin.TabularInline):
    model = CustomerAddress
    extra = 0


@admin.register(CustomerProfile)
class CustomerProfileAdmin(admin.ModelAdmin):
    list_display = ("display_name", "customer_type", "company_name", "phone", "email", "created_at")
    search_fields = ("user__username", "user__email", "user__first_name", "user__last_name", "company_name", "phone")
    list_filter = ("customer_type", "created_at")
    autocomplete_fields = ("user",)
    inlines = (CustomerContactInline, CustomerAddressInline)

    @admin.display(description="Customer")
    def display_name(self, obj):
        return obj.company_name or obj.user.get_full_name() or obj.user.username

    @admin.display(description="Email")
    def email(self, obj):
        return obj.user.email


@admin.register(CustomerContact)
class CustomerContactAdmin(admin.ModelAdmin):
    list_display = ("customer", "contact_type", "value", "is_primary")
    list_filter = ("contact_type", "is_primary")
    search_fields = ("customer__user__username", "customer__company_name", "value")
    autocomplete_fields = ("customer",)


@admin.register(CustomerAddress)
class CustomerAddressAdmin(admin.ModelAdmin):
    list_display = ("customer", "label", "recipient_name", "city", "wilaya", "is_default")
    list_filter = ("wilaya", "city", "is_default")
    search_fields = ("customer__user__username", "recipient_name", "phone", "address_line", "city", "wilaya")
    autocomplete_fields = ("customer",)


@admin.register(Wishlist)
class WishlistAdmin(admin.ModelAdmin):
    list_display = ("name", "customer", "is_public", "item_count", "updated_at")
    list_filter = ("is_public", "updated_at")
    search_fields = ("name", "customer__username", "customer__email")
    autocomplete_fields = ("customer",)
    readonly_fields = ("share_token", "created_at", "updated_at")

    @admin.display(description="Items")
    def item_count(self, obj):
        return obj.items.count()


@admin.register(WishlistItem)
class WishlistItemAdmin(admin.ModelAdmin):
    list_display = ("wishlist", "customer", "product", "quantity", "created_at")
    search_fields = ("wishlist__name", "customer__username", "product__name", "product__reference")
    autocomplete_fields = ("wishlist", "customer", "product")
    readonly_fields = ("created_at",)


class CartItemInline(admin.TabularInline):
    model = CartItem
    extra = 0
    readonly_fields = ("product", "quantity", "added_at")
    can_delete = False


@admin.register(Cart)
class CartAdmin(admin.ModelAdmin):
    list_display = ("id", "customer", "status", "created_at", "updated_at")
    list_filter = ("status", "created_at")
    search_fields = ("customer__username", "customer__email")
    autocomplete_fields = ("customer",)
    readonly_fields = ("created_at", "updated_at")
    inlines = (CartItemInline,)


class SaleItemInline(admin.TabularInline):
    model = SaleItem
    extra = 0
    can_delete = False
    readonly_fields = (
        "product", "product_name", "product_reference", "quantity", "purchase_price",
        "selling_price", "final_unit_price", "discount_reason",
    )

    def has_add_permission(self, request, obj=None):
        return False


class PaymentInline(admin.TabularInline):
    model = Payment
    extra = 0
    can_delete = False
    readonly_fields = ("amount", "note", "received_by", "received_at")

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(Sale)
class SaleAdmin(admin.ModelAdmin):
    list_display = (
        "reference", "customer_name", "fulfillment_method", "status", "payment_status",
        "total", "cash_paid", "created_at",
    )
    list_filter = ("status", "payment_status", "fulfillment_method", "created_at")
    search_fields = ("reference", "customer_name", "customer_email", "customer_phone", "customer__username")
    date_hierarchy = "created_at"
    readonly_fields = (
        "reference", "customer", "customer_name", "customer_email", "customer_phone",
        "customer_company_name", "created_by", "fulfillment_method", "status", "payment_status",
        "currency", "subtotal", "discount_total", "shipping_fee", "total", "customer_note",
        "internal_note", "created_at", "completed_at", "cancelled_at",
    )
    inlines = (SaleItemInline, PaymentInline)

    @admin.display(description="Customer")
    def customer_name(self, obj):
        return obj.customer_name or "Walk-in customer"

    @admin.display(description="Cash received")
    def cash_paid(self, obj):
        return obj.amount_paid

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return request.user.is_staff or request.user.is_superuser


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ("sale", "amount", "received_by", "received_at")
    list_filter = ("received_at",)
    search_fields = ("sale__reference", "sale__customer_name", "received_by__username")
    readonly_fields = ("sale", "amount", "note", "received_by", "received_at")
    date_hierarchy = "received_at"

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Delivery)
class DeliveryAdmin(admin.ModelAdmin):
    list_display = ("sale", "provider", "status", "recipient_name", "city", "wilaya", "tracking_number", "updated_at")
    list_filter = ("provider", "status", "wilaya", "created_at")
    search_fields = ("sale__reference", "recipient_name", "phone", "tracking_number", "city", "wilaya")
    readonly_fields = ("sale", "management_task", "created_at", "updated_at", "shipped_at", "delivered_at")
    date_hierarchy = "created_at"


class ProformaItemInline(admin.TabularInline):
    model = ProformaItem
    extra = 0
    can_delete = False
    readonly_fields = ("product", "product_name", "product_reference", "quantity", "unit_price", "final_unit_price")

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(Proforma)
class ProformaAdmin(admin.ModelAdmin):
    list_display = ("reference", "customer", "validity_status", "total", "created_at")
    list_filter = ("created_at",)
    exclude = ("status", "valid_until")
    search_fields = ("reference", "customer__username", "customer__email")
    readonly_fields = (
        "reference", "customer", "created_by", "validity_status", "currency", "subtotal",
        "discount_total", "total", "converted_sale", "created_at",
    )
    inlines = (ProformaItemInline,)
    date_hierarchy = "created_at"

    def get_queryset(self, request):
        return super().get_queryset(request).prefetch_related("items__product")

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(ProductPriceHistory)
class ProductPriceHistoryAdmin(admin.ModelAdmin):
    list_display = (
        "product", "old_purchase_price", "new_purchase_price", "old_selling_price",
        "new_selling_price", "changed_by", "changed_at",
    )
    list_filter = ("changed_at",)
    search_fields = ("product__name", "product__reference", "changed_by__username", "reason")
    readonly_fields = (
        "product", "old_purchase_price", "new_purchase_price", "old_selling_price",
        "new_selling_price", "reason", "changed_by", "changed_at",
    )
    date_hierarchy = "changed_at"

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
