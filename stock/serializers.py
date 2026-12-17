from django.core.exceptions import ValidationError as DjangoValidationError

from rest_framework import serializers

from .models import Block, ProductCategory, SubBlock, Product, Stock_Update


# -------------------------
# PRODUCT CATEGORY SERIALIZER
# -------------------------

class ProductCategorySerializer(serializers.ModelSerializer):

    product_count = serializers.SerializerMethodField()
    subcategory_count = serializers.SerializerMethodField()
    parent_name = serializers.CharField(source="parent.name", read_only=True, default=None)
    parent_name_ar = serializers.CharField(source="parent.name_ar", read_only=True, default=None)

    class Meta:
        model = ProductCategory
        fields = [
            "id",
            "name",
            "name_ar",
            "parent",
            "parent_name",
            "parent_name_ar",
            "product_count",
            "subcategory_count",
        ]

    def get_product_count(self, obj):
        return obj.products.count()

    def get_subcategory_count(self, obj):
        return obj.children.count()

    def validate(self, attrs):
        parent = attrs.get("parent", getattr(self.instance, "parent", None))
        name = attrs.get("name", getattr(self.instance, "name", ""))
        if parent is not None and parent.parent_id is not None:
            raise serializers.ValidationError(
                {"parent": "Categories only support one level of subcategories."}
            )
        if self.instance is not None and parent is not None and parent.pk == self.instance.pk:
            raise serializers.ValidationError({"parent": "A category cannot be its own parent."})
        queryset = ProductCategory.objects.filter(parent=parent, name=name)
        if self.instance is not None:
            queryset = queryset.exclude(pk=self.instance.pk)
        if queryset.exists():
            raise serializers.ValidationError(
                {"name": "A category with this name already exists here."}
            )
        return attrs


# -------------------------
# BLOCK SERIALIZER
# -------------------------

class BlockSerializer(serializers.ModelSerializer):

    subblock_count = serializers.SerializerMethodField()

    class Meta:
        model = Block
        fields = [
            "id",
            "name",
            "name_ar",
            "subblock_count",
        ]

    def get_subblock_count(self, obj):
        return obj.subblocks.count()


# -------------------------
# SUBBLOCK SERIALIZER
# -------------------------

class SubBlockSerializer(serializers.ModelSerializer):

    block_name = serializers.CharField(
        source="block.name",
        read_only=True
    )
    block_name_ar = serializers.CharField(
        source="block.name_ar",
        read_only=True
    )

    product_count = serializers.SerializerMethodField()

    class Meta:
        model = SubBlock
        fields = [
            "id",
            "name",
            "name_ar",
            "block",
            "block_name",
            "block_name_ar",
            "product_count",
        ]

    def get_product_count(self, obj):
        return obj.products.count()


# -------------------------
# PRODUCT SERIALIZER
# -------------------------

class NullablePrimaryKeyRelatedField(serializers.PrimaryKeyRelatedField):
    """Allow multipart forms to clear a relation by sending an empty value."""

    def to_internal_value(self, data):
        if data in ("", "null", "None"):
            return None
        return super().to_internal_value(data)


class ProductSerializer(serializers.ModelSerializer):

    category = NullablePrimaryKeyRelatedField(
        queryset=ProductCategory.objects.all(),
        required=False,
        allow_null=True,
    )
    subcategory = NullablePrimaryKeyRelatedField(
        queryset=ProductCategory.objects.all(),
        required=False,
        allow_null=True,
    )

    subblock_name = serializers.CharField(
        source="subblock.name",
        read_only=True
    )
    subblock_name_ar = serializers.CharField(
        source="subblock.name_ar",
        read_only=True
    )

    block_name = serializers.CharField(
        source="subblock.block.name",
        read_only=True
    )
    block_name_ar = serializers.CharField(
        source="subblock.block.name_ar",
        read_only=True
    )
    category_name = serializers.CharField(
        source="category.name",
        read_only=True,
        default=None,
    )
    category_name_ar = serializers.CharField(
        source="category.name_ar",
        read_only=True,
        default=None,
    )
    subcategory_name = serializers.CharField(
        source="subcategory.name",
        read_only=True,
        default=None,
    )
    subcategory_name_ar = serializers.CharField(
        source="subcategory.name_ar",
        read_only=True,
        default=None,
    )
    initial_quantity = serializers.IntegerField(
    write_only=True,
    required=False,
    min_value=0
)

    class Meta:
        model = Product

        fields = [
    "id", "name", "name_ar", "reference", "image", "coordinate", "summary", "summary_ar",
    "description", "description_ar", "note", "note_ar", "quantity", "purchase_price", "price", "subblock",
    "subblock_name", "subblock_name_ar", "block_name", "block_name_ar", "category",
    "category_name", "category_name_ar", "subcategory", "subcategory_name",
    "subcategory_name_ar", "initial_quantity",
]
        read_only_fields = ["id", "quantity"]

    def validate(self, attrs):
        category = attrs.get("category", getattr(self.instance, "category", None))
        subcategory = attrs.get("subcategory", getattr(self.instance, "subcategory", None))
        if subcategory is not None:
            if subcategory.parent_id is None:
                raise serializers.ValidationError(
                    {"subcategory": "Choose a subcategory, not a top-level category."}
                )
            if category is not None and subcategory.parent_id != category.pk:
                raise serializers.ValidationError(
                    {"subcategory": "The subcategory must belong to the selected category."}
                )
        return attrs

    def validate_initial_quantity(self, value):
        if self.instance is not None:
            raise serializers.ValidationError(
                "Initial quantity can only be set when creating a product. "
                "Use stock adjustments to change existing stock."
            )
        return value


    def create(self, validated_data):
        from django.db import transaction

        initial_quantity = validated_data.pop("initial_quantity", 0)
        user = self.context["request"].user

        with transaction.atomic():

            product = super().create(validated_data)

            if initial_quantity > 0:
                Stock_Update.objects.create(
                    product=product,
                    action_type="IN",
                    quantity=initial_quantity,
                    note="Initial stock",
                    user=user
                )

                product.refresh_from_db(fields=["quantity"])

            return product

# -------------------------
# STOCK UPDATE SERIALIZER
# -------------------------

class StockUpdateSerializer(serializers.ModelSerializer):

    product = serializers.SerializerMethodField()

    product_id = serializers.PrimaryKeyRelatedField(
        source="product",
        queryset=Product.objects.all(),
        write_only=True
    )

    user = serializers.StringRelatedField(read_only=True)

    quantity = serializers.IntegerField(min_value=0)

    class Meta:
        model = Stock_Update

        fields = [
            "id",
            "update_date",
            "action_type",
            "quantity",
            "note",
            "product",
            "product_id",
            "user",
        ]

        read_only_fields = [
            "id",
            "update_date",
            "user",
        ]

    def get_product(self, obj):
        return {
            "id": obj.product.id,
            "name": obj.product.name,
            "name_ar": obj.product.name_ar,
            "reference": obj.product.reference,
        }

    def validate(self, attrs):

        action_type = attrs.get("action_type")
        quantity = attrs.get("quantity")

        if action_type in ("IN", "OUT") and quantity < 1:
            raise serializers.ValidationError({
                "quantity": "Quantity must be greater than zero."
            })

        return attrs

    def create(self, validated_data):

        try:
            return super().create(validated_data)

        except DjangoValidationError as exc:

            if hasattr(exc, "message_dict"):
                raise serializers.ValidationError(exc.message_dict)

            raise serializers.ValidationError(exc.messages)

    def update(self, instance, validated_data):

        raise serializers.ValidationError(
            "Stock updates cannot be modified. Create a correction instead."
        )
