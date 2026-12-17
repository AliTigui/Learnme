from rest_framework import viewsets, filters, mixins
from rest_framework.permissions import BasePermission
from rest_framework.exceptions import ValidationError
from django.db import models
from django.db.models.deletion import ProtectedError

from .models import Block, ProductCategory, SubBlock, Product, Stock_Update

from .serializers import (
    BlockSerializer,
    ProductCategorySerializer,
    SubBlockSerializer,
    ProductSerializer,
    StockUpdateSerializer,
)

class IsStockStaff(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


# -------------------------
# PRODUCT CATEGORY VIEWSET
# -------------------------

class ProductCategoryViewSet(viewsets.ModelViewSet):

    queryset = ProductCategory.objects.select_related("parent").prefetch_related(
        "products", "children"
    )

    serializer_class = ProductCategorySerializer

    permission_classes = [IsStockStaff]

    filter_backends = [filters.SearchFilter, filters.OrderingFilter]

    search_fields = ["name", "name_ar"]

    ordering_fields = ["name"]

    ordering = ["name"]

    pagination_class = None

    def get_queryset(self):
        queryset = super().get_queryset()
        parent = self.request.query_params.get("parent")
        if parent == "root":
            queryset = queryset.filter(parent__isnull=True)
        elif parent == "all":
            pass
        elif parent:
            queryset = queryset.filter(parent_id=parent)
        return queryset


# -------------------------
# BLOCK VIEWSET
# -------------------------

class LocationViewSet(viewsets.ModelViewSet):
    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            raise ValidationError("This location contains products. Move the products before deleting it.")


class BlockViewSet(LocationViewSet):

    queryset = Block.objects.prefetch_related("subblocks")

    serializer_class = BlockSerializer

    permission_classes = [IsStockStaff]


# -------------------------
# SUBBLOCK VIEWSET
# -------------------------

class SubBlockViewSet(LocationViewSet):

    queryset = SubBlock.objects.select_related(
        "block"
    ).prefetch_related("products")

    serializer_class = SubBlockSerializer

    permission_classes = [IsStockStaff]
    pagination_class = None

# -------------------------
# PRODUCT VIEWSET
# -------------------------

class ProductViewSet(viewsets.ModelViewSet):

    queryset = Product.objects.select_related(
        "subblock",
        "subblock__block",
        "category",
        "subcategory",
    )

    serializer_class = ProductSerializer

    permission_classes = [IsStockStaff]

    filter_backends = [
        filters.SearchFilter,
        filters.OrderingFilter,
    ]

    search_fields = [
        "name",
        "name_ar",
        "reference",
        "summary",
        "summary_ar",
        "description",
        "description_ar",
        "note",
        "note_ar",
        "subblock__name",
        "subblock__name_ar",
        "subblock__block__name",
        "subblock__block__name_ar",
        "category__name",
        "category__name_ar",
        "subcategory__name",
        "subcategory__name_ar",
    ]

    ordering_fields = [
        "name",
        "reference",
        "quantity",
        "price",
        "category__name",
    ]

    ordering = ["name"]
    def get_queryset(self):
        queryset = super().get_queryset()

        block_id = self.request.query_params.get("block")
        subblock_id = self.request.query_params.get("subblock")
        category_id = self.request.query_params.get("category")
        subcategory_id = self.request.query_params.get("subcategory")

        if block_id:
            queryset = queryset.filter(subblock__block_id=block_id)

        if subblock_id:
            queryset = queryset.filter(subblock_id=subblock_id)

        if category_id:
            queryset = queryset.filter(
                models.Q(category_id=category_id)
                | models.Q(subcategory_id=category_id)
            )

        if subcategory_id:
            queryset = queryset.filter(subcategory_id=subcategory_id)

        return queryset


# -------------------------
# STOCK UPDATE VIEWSET
# -------------------------

class StockUpdateViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet
):

    queryset = Stock_Update.objects.select_related(
        "product",
        "user"
    )

    serializer_class = StockUpdateSerializer

    permission_classes = [IsStockStaff]

    filter_backends = [
        filters.SearchFilter,
        filters.OrderingFilter,
    ]

    search_fields = [
        "product__name",
        "product__name_ar",
        "product__reference",
        "note",
        "user__username",
    ]

    ordering_fields = [
        "update_date",
        "quantity",
    ]

    ordering = ["-update_date"]

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)
