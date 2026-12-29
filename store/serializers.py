from decimal import Decimal

from django.contrib.auth import get_user_model
from django.db.models import Q
from rest_framework import serializers

from stock.models import Product

from .models import (
    Cart, CartItem, CustomerAddress, CustomerContact, CustomerProfile,
    Delivery, Payment, ProductPriceHistory, Proforma, ProformaItem,
    Sale, SaleItem, Wishlist, WishlistItem,
)

User = get_user_model()


class CustomerRegistrationSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, min_length=8, trim_whitespace=False)
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    phone = serializers.CharField(max_length=40)
    customer_type = serializers.ChoiceField(choices=CustomerProfile.CustomerType.choices, default="INDIVIDUAL")
    company_name = serializers.CharField(max_length=200, required=False, allow_blank=True)

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("This username is already in use.")
        return value

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value

    def validate(self, attrs):
        if attrs["customer_type"] == CustomerProfile.CustomerType.COMPANY and not attrs.get("company_name", "").strip():
            raise serializers.ValidationError({"company_name": "Company name is required for company accounts."})
        return attrs

    def create(self, validated_data):
        from django.db import transaction

        with transaction.atomic():
            password = validated_data.pop("password")
            phone = validated_data.pop("phone")
            customer_type = validated_data.pop("customer_type")
            company_name = validated_data.pop("company_name", "")
            user = User.objects.create_user(password=password, **validated_data)
            CustomerProfile.objects.create(
                user=user, phone=phone, customer_type=customer_type, company_name=company_name
            )
        return user


class AccountRegistrationSerializer(serializers.Serializer):
    """Create one login that can be a client, a student, or both."""
    username = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, min_length=8, trim_whitespace=False)
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    phone = serializers.CharField(max_length=40)
    account_type = serializers.ChoiceField(
        choices=[("CLIENT", "Client"), ("STUDENT", "Student"), ("BOTH", "Client and student")],
        default="BOTH",
    )
    customer_type = serializers.ChoiceField(choices=CustomerProfile.CustomerType.choices, default="INDIVIDUAL")
    company_name = serializers.CharField(max_length=200, required=False, allow_blank=True)
    is_minor = serializers.BooleanField(required=False, default=False)
    guardian_phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    address_line = serializers.CharField(max_length=255)
    city = serializers.CharField(max_length=100)
    wilaya = serializers.CharField(max_length=100)
    postal_code = serializers.CharField(max_length=20, required=False, allow_blank=True)

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("This username is already in use.")
        return value

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value

    def validate(self, attrs):
        if attrs.get("customer_type") == CustomerProfile.CustomerType.COMPANY and not attrs.get("company_name", "").strip():
            raise serializers.ValidationError({"company_name": "Company name is required for company accounts."})
        if attrs.get("is_minor") and not attrs.get("guardian_phone", "").strip():
            raise serializers.ValidationError({"guardian_phone": "Add a parent or guardian phone number for a minor account."})
        if attrs.get("account_type") in ("STUDENT", "BOTH"):
            from formations.models import StudentProfile
            if StudentProfile.objects.filter(phone_number=attrs["phone"]).exists():
                raise serializers.ValidationError({"phone": "This phone number is already registered as a student."})
        return attrs

    def create(self, validated_data):
        from django.db import transaction
        from formations.models import StudentProfile
        from index.models import AccountDetails

        password = validated_data.pop("password")
        phone = validated_data.pop("phone")
        account_type = validated_data.pop("account_type", "BOTH")
        customer_type = validated_data.pop("customer_type", "INDIVIDUAL")
        company_name = validated_data.pop("company_name", "")
        is_minor = validated_data.pop("is_minor", False)
        guardian_phone = validated_data.pop("guardian_phone", "")
        address_line = validated_data.pop("address_line", "")
        city = validated_data.pop("city", "")
        wilaya = validated_data.pop("wilaya", "")
        postal_code = validated_data.pop("postal_code", "")
        with transaction.atomic():
            user = User.objects.create_user(password=password, **validated_data)
            AccountDetails.objects.create(
                user=user,
                is_minor=is_minor,
                guardian_phone=guardian_phone,
                address_line=address_line,
                city=city,
                wilaya=wilaya,
                postal_code=postal_code,
            )
            if account_type in ("CLIENT", "BOTH"):
                CustomerProfile.objects.create(
                    user=user, phone=phone, customer_type=customer_type, company_name=company_name
                )
            if account_type in ("STUDENT", "BOTH"):
                StudentProfile.objects.create(user=user, phone_number=phone)
        return user


class CustomerProfileSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    first_name = serializers.CharField(source="user.first_name", read_only=True)
    last_name = serializers.CharField(source="user.last_name", read_only=True)
    contacts = serializers.SerializerMethodField()
    addresses = serializers.SerializerMethodField()

    class Meta:
        model = CustomerProfile
        fields = [
            "id", "user", "username", "email", "first_name", "last_name",
            "customer_type", "company_name", "phone", "contacts", "addresses",
            "created_at", "updated_at",
        ]
        read_only_fields = ["id", "user", "created_at", "updated_at"]

    def get_contacts(self, obj):
        return CustomerContactSerializer(obj.contacts.all(), many=True).data

    def get_addresses(self, obj):
        return CustomerAddressSerializer(obj.addresses.all(), many=True).data

    def validate(self, attrs):
        customer_type = attrs.get("customer_type", self.instance.customer_type if self.instance else "INDIVIDUAL")
        company_name = attrs.get("company_name", self.instance.company_name if self.instance else "")
        if customer_type == "COMPANY" and not company_name.strip():
            raise serializers.ValidationError({"company_name": "Company name is required for company accounts."})
        return attrs


class StaffCustomerCreateSerializer(CustomerRegistrationSerializer):
    """Staff-created customer accounts use the same required account/profile fields."""


class CustomerContactSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomerContact
        fields = ["id", "customer", "contact_type", "label", "value", "is_primary", "created_at"]
        read_only_fields = ["id", "customer", "created_at"]


class CustomerAddressSerializer(serializers.ModelSerializer):
    class Meta:
        model = CustomerAddress
        fields = [
            "id", "customer", "label", "recipient_name", "phone", "address_line",
            "city", "wilaya", "postal_code", "delivery_notes", "is_default", "created_at",
        ]
        read_only_fields = ["id", "customer", "created_at"]


class PublicProductSerializer(serializers.ModelSerializer):
    subblock_name = serializers.CharField(source="subblock.name", read_only=True)
    subblock_name_ar = serializers.CharField(source="subblock.name_ar", read_only=True)
    block_name = serializers.CharField(source="subblock.block.name", read_only=True)
    block_name_ar = serializers.CharField(source="subblock.block.name_ar", read_only=True)
    category_name = serializers.CharField(source="category.name", read_only=True, default=None)
    category_name_ar = serializers.CharField(source="category.name_ar", read_only=True, default=None)
    subcategory_name = serializers.CharField(source="subcategory.name", read_only=True, default=None)
    subcategory_name_ar = serializers.CharField(source="subcategory.name_ar", read_only=True, default=None)
    in_stock = serializers.SerializerMethodField()
    units_sold = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = [
            "id", "name", "name_ar", "reference", "image", "summary", "summary_ar",
            "quantity", "coordinate", "in_stock", "price", "subblock", "subblock_name", "subblock_name_ar",
            "block_name", "block_name_ar", "category", "category_name", "category_name_ar",
            "subcategory", "subcategory_name", "subcategory_name_ar", "units_sold",
        ]
        read_only_fields = fields

    def get_in_stock(self, obj):
        return obj.quantity > 0

    def get_units_sold(self, obj):
        return getattr(obj, "units_sold", None)


class PublicProductDetailSerializer(PublicProductSerializer):
    class Meta(PublicProductSerializer.Meta):
        fields = PublicProductSerializer.Meta.fields + ["description", "description_ar"]
        read_only_fields = fields


class StaffProductSerializer(serializers.ModelSerializer):
    subblock_name = serializers.CharField(source="subblock.name", read_only=True)
    subblock_name_ar = serializers.CharField(source="subblock.name_ar", read_only=True)
    block_name = serializers.CharField(source="subblock.block.name", read_only=True)
    block_name_ar = serializers.CharField(source="subblock.block.name_ar", read_only=True)
    price_change_reason = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = Product
        fields = [
            "id", "name", "name_ar", "reference", "image", "summary", "summary_ar", "description", "description_ar",
            "quantity", "coordinate", "price", "purchase_price", "subblock", "subblock_name", "subblock_name_ar",
            "block_name", "block_name_ar", "price_change_reason",
        ]
        read_only_fields = ["id", "quantity", "coordinate"]

    def validate_price(self, value):
        if value < 0:
            raise serializers.ValidationError("Selling price cannot be negative.")
        return value

    def validate_purchase_price(self, value):
        if value < 0:
            raise serializers.ValidationError("Purchase price cannot be negative.")
        return value

    def update(self, instance, validated_data):
        # This is an audit-only form field, not a Product model field.
        validated_data.pop("price_change_reason", None)
        return super().update(instance, validated_data)


class StaffProductSummarySerializer(StaffProductSerializer):
    class Meta(StaffProductSerializer.Meta):
        fields = [
            field for field in StaffProductSerializer.Meta.fields
            if field not in ("description", "description_ar")
        ]


class WishlistItemSerializer(serializers.ModelSerializer):
    product = PublicProductSerializer(read_only=True)
    product_id = serializers.PrimaryKeyRelatedField(source="product", queryset=Product.objects.all(), write_only=True)
    line_total = serializers.SerializerMethodField()

    class Meta:
        model = WishlistItem
        fields = ["id", "wishlist", "product", "product_id", "quantity", "line_total", "created_at"]
        read_only_fields = ["id", "wishlist", "created_at"]

    def get_line_total(self, obj):
        return str(obj.product.price * obj.quantity)


class WishlistSerializer(serializers.ModelSerializer):
    items = WishlistItemSerializer(many=True, read_only=True)
    item_count = serializers.SerializerMethodField()
    subtotal = serializers.SerializerMethodField()
    share_url = serializers.SerializerMethodField()
    owner_name = serializers.SerializerMethodField()

    class Meta:
        model = Wishlist
        fields = [
            "id", "name", "share_token", "share_url", "is_public", "items",
            "item_count", "subtotal", "owner_name", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "share_token", "share_url", "owner_name", "created_at", "updated_at"]

    def validate_name(self, value):
        request = self.context.get("request")
        instance = self.instance
        customer = getattr(instance, "customer", None)
        guest_key = getattr(instance, "guest_key", "")
        if instance is None and request is not None:
            if request.user.is_authenticated:
                customer = request.user
            else:
                guest_key = getattr(request, "_store_guest_key", "")
        owner = Q(customer=customer) if customer is not None else Q(customer__isnull=True, guest_key=guest_key)
        if customer is not None or guest_key:
            duplicates = Wishlist.objects.filter(owner, name__iexact=value).exclude(
                pk=getattr(instance, "pk", None)
            )
            if duplicates.exists():
                raise serializers.ValidationError(
                    "You already have a wishlist with this name."
                )
        return value

    def _share_path(self, obj):
        return f"/store/wishlist/{obj.share_token}/"

    def get_share_url(self, obj):
        request = self.context.get("request")
        path = self._share_path(obj)
        return request.build_absolute_uri(path) if request else path

    def get_item_count(self, obj):
        return sum(item.quantity for item in obj.items.all())

    def get_subtotal(self, obj):
        return str(sum(item.product.price * item.quantity for item in obj.items.all()))

    def get_owner_name(self, obj):
        user = obj.customer
        if user is None:
            return "Guest"
        return user.get_full_name() or user.username


class PublicWishlistSerializer(WishlistSerializer):
    class Meta(WishlistSerializer.Meta):
        fields = [
            "id", "name", "share_token", "share_url", "items", "item_count",
            "subtotal", "owner_name", "updated_at",
        ]
        read_only_fields = fields


class CartItemSerializer(serializers.ModelSerializer):
    product = PublicProductSerializer(read_only=True)
    product_id = serializers.PrimaryKeyRelatedField(source="product", queryset=Product.objects.all(), write_only=True)
    line_total = serializers.SerializerMethodField()

    class Meta:
        model = CartItem
        fields = ["id", "product", "product_id", "quantity", "line_total", "added_at"]
        read_only_fields = ["id", "added_at"]

    def get_line_total(self, obj):
        return str(obj.product.price * obj.quantity)


class CartSerializer(serializers.ModelSerializer):
    items = CartItemSerializer(many=True, read_only=True)
    item_count = serializers.SerializerMethodField()
    subtotal = serializers.SerializerMethodField()

    class Meta:
        model = Cart
        fields = ["id", "status", "items", "item_count", "subtotal", "created_at", "updated_at"]

    def get_item_count(self, obj):
        return sum(item.quantity for item in obj.items.all())

    def get_subtotal(self, obj):
        return str(sum((item.product.price * item.quantity for item in obj.items.select_related("product")), Decimal("0.00")))


class SaleItemSerializer(serializers.ModelSerializer):
    line_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)

    class Meta:
        model = SaleItem
        fields = [
            "id", "product", "product_name", "product_reference", "quantity",
            "purchase_price", "selling_price", "final_unit_price", "discount_reason", "line_total",
        ]
        read_only_fields = fields


class PaymentSerializer(serializers.ModelSerializer):
    received_by_name = serializers.CharField(source="received_by.username", read_only=True)

    class Meta:
        model = Payment
        fields = ["id", "sale", "amount", "note", "received_by", "received_by_name", "received_at"]
        read_only_fields = ["id", "received_by", "received_by_name", "received_at"]

    def validate(self, attrs):
        sale = attrs.get("sale")
        amount = attrs.get("amount")
        if sale:
            if sale.status in (Sale.Status.CANCELLED, Sale.Status.RETURNED):
                raise serializers.ValidationError({"sale": "Cannot collect cash for a cancelled or returned sale."})
            if amount is not None and amount > sale.balance_due:
                raise serializers.ValidationError({"amount": f"Amount exceeds the outstanding balance ({sale.balance_due})."})
        return attrs


class DeliverySerializer(serializers.ModelSerializer):
    provider_display = serializers.CharField(source="get_provider_display", read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)

    class Meta:
        model = Delivery
        fields = [
            "id", "sale", "provider", "provider_display", "status", "status_display",
            "recipient_name", "phone", "address_line", "city", "wilaya", "postal_code",
            "delivery_notes", "tracking_number", "estimated_delivery_date", "shipped_at",
            "delivered_at", "returned_at", "management_task", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "sale", "management_task", "created_at", "updated_at"]

    def validate_provider(self, value):
        if value != Delivery.Provider.YALIDINE:
            raise serializers.ValidationError("Only Yalidine is available as a delivery carrier.")
        return value


class ProformaItemSerializer(serializers.ModelSerializer):
    line_total = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    price_changed = serializers.BooleanField(read_only=True)
    current_unit_price = serializers.DecimalField(source="product.price", max_digits=12, decimal_places=2, read_only=True)

    class Meta:
        model = ProformaItem
        fields = [
            "id", "product", "product_name", "product_reference", "quantity",
            "unit_price", "final_unit_price", "line_total", "price_changed", "current_unit_price",
        ]
        read_only_fields = fields


class ProformaSerializer(serializers.ModelSerializer):
    status = serializers.CharField(source="validity_status", read_only=True)
    document_url = serializers.SerializerMethodField()
    items = ProformaItemSerializer(many=True, read_only=True)
    customer_name = serializers.SerializerMethodField()

    class Meta:
        model = Proforma
        fields = [
            "id", "reference", "customer", "customer_name", "created_by", "status",
            "currency", "subtotal", "discount_total", "total", "note",
            "converted_sale", "created_at", "items", "document_url",
        ]
        read_only_fields = fields

    def get_document_url(self, obj):
        from .invoices import proforma_path
        return proforma_path(obj)

    def get_customer_name(self, obj):
        profile = getattr(obj.customer, "customer_profile", None)
        if profile and profile.customer_type == "COMPANY":
            return profile.company_name
        return obj.customer.get_full_name() or obj.customer.username


class ProductPriceHistorySerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(source="changed_by.username", read_only=True)

    class Meta:
        model = ProductPriceHistory
        fields = [
            "id", "product", "old_purchase_price", "new_purchase_price",
            "old_selling_price", "new_selling_price", "reason", "changed_by_name", "changed_at",
        ]
        read_only_fields = fields


class StockMovementInputSerializer(serializers.Serializer):
    product_id = serializers.PrimaryKeyRelatedField(source="product", queryset=Product.objects.all())
    action_type = serializers.ChoiceField(choices=[("IN", "Stock In"), ("ADJUSTMENT", "Stock Adjustment")])
    quantity = serializers.IntegerField(min_value=0)
    note = serializers.CharField(required=False, allow_blank=True)
    new_purchase_price = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, min_value=Decimal("0.00"))

    def validate(self, attrs):
        if attrs["action_type"] == "IN" and attrs["quantity"] < 1:
            raise serializers.ValidationError({"quantity": "Stock received must be at least 1."})
        return attrs


class SaleCreateSerializer(serializers.Serializer):
    customer_id = serializers.IntegerField(required=False, allow_null=True)
    fulfillment_method = serializers.ChoiceField(choices=Sale.FulfillmentMethod.choices)
    items = serializers.ListField(child=serializers.DictField(), allow_empty=False)
    delivery = serializers.DictField(required=False, allow_null=True)
    shipping_fee = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, min_value=Decimal("0.00"), default=Decimal("0.00"))
    customer_note = serializers.CharField(required=False, allow_blank=True)
    internal_note = serializers.CharField(required=False, allow_blank=True)
    cash_received = serializers.DecimalField(max_digits=14, decimal_places=2, required=False, min_value=Decimal("0.00"), default=Decimal("0.00"))

    def validate(self, attrs):
        request = self.context["request"]
        if not request.user.is_staff and not request.user.is_superuser:
            if attrs.get("customer_id") not in (None, request.user.pk):
                raise serializers.ValidationError({"customer_id": "You can only place orders for your own account."})
            if attrs.get("cash_received", Decimal("0.00")) > 0:
                raise serializers.ValidationError({"cash_received": "Customers cannot record cash received. A staff member records cash when it is collected."})
        if attrs["fulfillment_method"] == Sale.FulfillmentMethod.DELIVERY and not attrs.get("delivery"):
            raise serializers.ValidationError({"delivery": "Delivery details are required."})
        if attrs["fulfillment_method"] == Sale.FulfillmentMethod.IN_STORE:
            # Pickup orders never need delivery details.
            attrs["delivery"] = None
        return attrs


class ProformaCreateSerializer(serializers.Serializer):
    customer_id = serializers.IntegerField(required=False)
    note = serializers.CharField(required=False, allow_blank=True)
    items = serializers.ListField(child=serializers.DictField(), allow_empty=False)


class PaymentCreateSerializer(serializers.Serializer):
    sale_id = serializers.PrimaryKeyRelatedField(source="sale", queryset=Sale.objects.all())
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    note = serializers.CharField(required=False, allow_blank=True)

    def validate(self, attrs):
        sale = attrs["sale"]
        amount = attrs["amount"]
        if sale.status in (Sale.Status.CANCELLED, Sale.Status.RETURNED):
            raise serializers.ValidationError({"sale_id": "Cannot record a payment for a cancelled or returned sale."})
        if amount > sale.balance_due:
            raise serializers.ValidationError({"amount": f"Amount exceeds the outstanding balance ({sale.balance_due})."})
        return attrs


class SaleSerializer(serializers.ModelSerializer):
    invoice_url = serializers.SerializerMethodField()
    items = SaleItemSerializer(many=True, read_only=True)
    payments = PaymentSerializer(many=True, read_only=True)
    delivery = DeliverySerializer(read_only=True)
    amount_paid = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    balance_due = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    created_by_name = serializers.CharField(source="created_by.username", read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    payment_status_display = serializers.CharField(source="get_payment_status_display", read_only=True)
    fulfillment_method_display = serializers.CharField(source="get_fulfillment_method_display", read_only=True)

    def get_invoice_url(self, obj):
        from .invoices import invoice_path
        return invoice_path(obj)

    class Meta:
        model = Sale
        fields = [
            "id", "reference", "customer", "customer_name", "customer_email", "customer_phone",
            "customer_company_name", "created_by", "created_by_name", "fulfillment_method",
            "fulfillment_method_display", "status", "status_display", "payment_status",
            "payment_status_display", "currency", "subtotal", "discount_total", "shipping_fee",
            "total", "amount_paid", "balance_due", "customer_note", "internal_note",
            "created_at", "completed_at", "cancelled_at", "returned_at", "items", "payments", "delivery", "invoice_url",
        ]
        read_only_fields = fields
