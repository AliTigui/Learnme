
from django.urls import include, path
from rest_framework.routers import DefaultRouter
from . import views
from .invoices import invoice_view, proforma_view

from .api import (
    CartItemViewSet, CartViewSet, CustomerAddressViewSet, CustomerContactViewSet,
    CustomerRegisterView, CustomerViewSet, CurrentCustomerView, DeliveryViewSet,
    PaymentViewSet, ProductPriceHistoryViewSet, ProductViewSet, ProformaViewSet,
    PublicWishlistView, SaleViewSet, StockMovementViewSet, WishlistViewSet,
)

app_name = 'store'

router = DefaultRouter()
router.register("register", CustomerRegisterView, basename="store-register")
router.register("me", CurrentCustomerView, basename="store-me")
router.register("customers", CustomerViewSet, basename="store-customer")
router.register("contacts", CustomerContactViewSet, basename="store-contact")
router.register("addresses", CustomerAddressViewSet, basename="store-address")
router.register("products", ProductViewSet, basename="store-product")
router.register("stock-movements", StockMovementViewSet, basename="store-stock-movement")
router.register("price-history", ProductPriceHistoryViewSet, basename="store-price-history")
router.register("wishlist", WishlistViewSet, basename="store-wishlist")
router.register("cart", CartViewSet, basename="store-cart")
router.register("cart-items", CartItemViewSet, basename="store-cart-item")
router.register("sales", SaleViewSet, basename="store-sale")
router.register("payments", PaymentViewSet, basename="store-payment")
router.register("deliveries", DeliveryViewSet, basename="store-delivery")
router.register("proformas", ProformaViewSet, basename="store-proforma")

urlpatterns = [
    path("quotations/<str:token>/", proforma_view, name="proforma-document"),
    path("quotations/<str:token>/download/", proforma_view, {"download": True}, name="proforma-download"),
    path("invoices/<str:token>/", invoice_view, name="invoice"),
    path("invoices/<str:token>/download/", invoice_view, {"download": True}, name="invoice-download"),
    path("api/public-wishlists/<str:token>/", PublicWishlistView.as_view(), name="public-wishlist"),
    path("api/", include(router.urls)),
    path("wishlist/<str:token>/", views.index, name="shared-wishlist"),
    # Friendly product deep links: /store/product/<id>/ is rendered by the store SPA.
    path("product/<int:pk>/", views.index, name="product-detail"),
    path('', views.index, name='index'),
]
