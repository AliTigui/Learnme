from django.contrib.auth import get_user_model
from decimal import Decimal
from unittest.mock import patch
from django.core import signing
from django.test import TestCase
from rest_framework.test import APIClient, APITestCase

from stock.models import Block, Product, ProductCategory, SubBlock, Stock_Update

from .models import Cart, CartItem, CustomerProfile, Delivery, Proforma, Sale, SaleItem, Wishlist, WishlistItem
from .invoices import invoice_path, invoice_qr, proforma_path

User = get_user_model()


def make_customer(username):
    user = User.objects.create_user(username=username, password="test-pass-12345")
    CustomerProfile.objects.create(user=user, phone="0555000000")
    return user


def make_product(reference, price="100.00"):
    block = Block.objects.create(name=f"Block {reference}")
    subblock = SubBlock.objects.create(name=f"Subblock {reference}", block=block)
    category = ProductCategory.objects.create(name=f"Category {reference}")
    return Product.objects.create(
        name=f"Product {reference}",
        reference=reference,
        subblock=subblock,
        category=category,
        price=price,
    )


class CheckoutTests(APITestCase):
    def setUp(self):
        self.customer = make_customer("pickup-customer")
        self.product = make_product("PICKUP-001", price="150.00")
        Stock_Update.objects.create(product=self.product, action_type="IN", quantity=10, user=self.customer)
        self.cart = Cart.objects.create(customer=self.customer)
        CartItem.objects.create(cart=self.cart, product=self.product, quantity=2)
        self.client.force_authenticate(self.customer)

    def checkout(self, **payload):
        return self.client.post("/store/api/cart/checkout/", payload, format="json")

    def assert_pickup(self, response):
        self.assertEqual(response.status_code, 201, response.data)
        sale = Sale.objects.get(pk=response.data["id"])
        self.assertEqual(sale.customer, self.customer)
        self.assertEqual(sale.fulfillment_method, "IN_STORE")
        self.assertEqual(sale.total, Decimal("300"))
        self.assertEqual(sale.shipping_fee, 0)
        self.assertFalse(Delivery.objects.filter(sale=sale).exists())
        self.product.refresh_from_db()
        self.cart.refresh_from_db()
        self.assertEqual(self.product.quantity, 8)
        self.assertEqual(self.cart.status, Cart.Status.CHECKED_OUT)
        self.assertEqual(sale.items.get().quantity, 2)

    def test_pickup_without_delivery_fields_and_repeat_submit(self):
        self.assert_pickup(self.checkout(fulfillment_method="IN_STORE", customer_note="Collect tomorrow"))
        self.assertEqual(self.checkout(fulfillment_method="IN_STORE").status_code, 400)
        self.assertEqual(Sale.objects.count(), 1)
        self.assertEqual(self.product.stock_updates.filter(action_type="OUT").count(), 1)

    def test_pickup_accepts_null_delivery_and_discards_shipping_fee(self):
        self.assert_pickup(self.checkout(fulfillment_method="IN_STORE", delivery=None, shipping_fee="500"))

    def test_pickup_is_default_and_ignores_stale_delivery_details(self):
        self.assert_pickup(self.checkout(delivery={"recipient_name": "", "address_line": ""}))

    def test_delivery_still_requires_complete_address_and_keeps_cart_on_failure(self):
        for delivery in (None, {}, {"recipient_name": "Customer"}):
            response = self.checkout(fulfillment_method="DELIVERY", delivery=delivery)
            self.assertEqual(response.status_code, 400, response.data)
        self.product.refresh_from_db()
        self.cart.refresh_from_db()
        self.assertEqual(self.product.quantity, 10)
        self.assertEqual(self.cart.status, Cart.Status.ACTIVE)
        self.assertEqual(Sale.objects.count(), 0)

    def test_delivery_with_address_still_creates_delivery(self):
        response = self.checkout(fulfillment_method="DELIVERY", delivery={
            "recipient_name": "Customer", "phone": "0555000000", "address_line": "1 Test Street",
            "city": "Algiers", "wilaya": "Algiers",
        })
        self.assertEqual(response.status_code, 201, response.data)
        delivery = Delivery.objects.get(sale_id=response.data["id"])
        self.assertEqual(delivery.address_line, "1 Test Street")
        self.assertEqual(delivery.provider, Delivery.Provider.YALIDINE)
        self.assertIsNotNone(delivery.management_task_id)

    def test_delivery_rejects_non_yalidine_carrier(self):
        response = self.checkout(fulfillment_method="DELIVERY", delivery={
            "recipient_name": "Customer", "phone": "0555000000", "address_line": "1 Test Street",
            "city": "Algiers", "wilaya": "Algiers", "provider": "IN_HOUSE",
        })
        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(Delivery.objects.exists())

    def test_checkout_does_not_use_other_customers_cart(self):
        self.client.force_authenticate(make_customer("other-pickup-customer"))
        self.assertEqual(self.checkout(fulfillment_method="IN_STORE").status_code, 400)
        self.assertEqual(Sale.objects.count(), 0)


class DeliveryTrackingTests(APITestCase):
    def setUp(self):
        self.staff = User.objects.create_user("delivery-staff", password="test-pass-12345", is_staff=True)
        self.customer = make_customer("delivery-customer")
        self.product = make_product("DELIV-001", price="200.00")
        Stock_Update.objects.create(product=self.product, action_type="IN", quantity=50, user=self.staff)
        self.client.force_authenticate(self.staff)

    def make_delivery_sale(self, delivery_status):
        sale = Sale.objects.create(
            customer=self.customer,
            customer_name="Delivery Customer",
            created_by=self.staff,
            fulfillment_method=Sale.FulfillmentMethod.DELIVERY,
            status=Sale.Status.RETURNED if delivery_status == "RETURNED" else (
                Sale.Status.CANCELLED if delivery_status == "CANCELLED" else Sale.Status.CONFIRMED
            ),
            subtotal=Decimal("200"), total=Decimal("200"),
        )
        return Delivery.objects.create(
            sale=sale,
            provider=Delivery.Provider.YALIDINE,
            status=delivery_status,
            recipient_name="Delivery Customer",
            phone="0555000000",
            address_line="12 Didouche Mourad",
            city="Algiers",
            wilaya="Algiers",
        )

    def test_pos_sale_defaults_and_enforces_yalidine(self):
        payload = {
            "fulfillment_method": "DELIVERY",
            "items": [{"product_id": self.product.id, "quantity": 1}],
            "delivery": {
                "recipient_name": "Customer", "phone": "0555000000",
                "address_line": "5 Test Street", "city": "Oran", "wilaya": "Oran",
            },
        }
        response = self.client.post("/store/api/sales/", payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(Delivery.objects.get(sale_id=response.data["id"]).provider, "YALIDINE")

        payload["delivery"]["provider"] = "ALGERIA_POST"
        response = self.client.post("/store/api/sales/", payload, format="json")
        self.assertEqual(response.status_code, 400, response.data)

    def test_awaiting_delivery_and_include_closed_lists(self):
        open_delivery = self.make_delivery_sale("SHIPPED")
        done_delivery = self.make_delivery_sale("DELIVERED")
        returned_delivery = self.make_delivery_sale("RETURNED")
        cancelled_delivery = self.make_delivery_sale("CANCELLED")

        open_ids = {row["id"] for row in self.client.get("/store/api/sales/awaiting-delivery/").data}
        self.assertIn(open_delivery.sale_id, open_ids)
        self.assertNotIn(done_delivery.sale_id, open_ids)
        self.assertNotIn(returned_delivery.sale_id, open_ids)

        all_rows = self.client.get("/store/api/sales/awaiting-delivery/?include_closed=1").data
        all_ids = {row["id"] for row in all_rows}
        self.assertTrue({open_delivery.sale_id, done_delivery.sale_id, returned_delivery.sale_id} <= all_ids)
        self.assertNotIn(cancelled_delivery.sale_id, all_ids)

        from exports.datasets import build_store_deliveries

        sheet = build_store_deliveries({})
        carrier_idx = sheet.headers.index("Carrier")
        label_idx = sheet.headers.index("Status (UI)")
        code_idx = sheet.headers.index("Status code")
        self.assertTrue(sheet.rows)
        for row in sheet.rows:
            self.assertEqual(row[carrier_idx], "Yalidine")
            self.assertIn(row[label_idx], {"Pending", "Completed", "Returned"})
            self.assertEqual(row[label_idx], {"PENDING": "Pending", "DELIVERED": "Completed", "RETURNED": "Returned"}[row[code_idx]])

        pending_sheet = build_store_deliveries({"status": "PENDING"})
        self.assertIn(open_delivery.sale.reference, {r[sheet.headers.index("Sale reference")] for r in pending_sheet.rows})
        self.assertNotIn(done_delivery.sale.reference, {r[sheet.headers.index("Sale reference")] for r in pending_sheet.rows})

    def test_delivery_serializer_rejects_non_yalidine_patch(self):
        delivery = self.make_delivery_sale("PENDING")
        bad = self.client.patch(f"/store/api/deliveries/{delivery.id}/", {"provider": "IN_HOUSE"}, format="json")
        self.assertEqual(bad.status_code, 400, bad.data)
        ok = self.client.patch(f"/store/api/deliveries/{delivery.id}/", {"provider": "YALIDINE", "status": "DELIVERED"}, format="json")
        self.assertEqual(ok.status_code, 200, ok.data)
        delivery.refresh_from_db()
        self.assertEqual(delivery.status, Delivery.Status.DELIVERED)


class InvoiceTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = make_customer("invoice-owner")
        cls.other = make_customer("invoice-other")
        cls.staff = User.objects.create_user("invoice-staff", is_staff=True)
        cls.product = make_product("INVOICE-001")
        cls.sale = Sale.objects.create(
            customer=cls.owner, created_by=cls.staff, customer_name="Invoice Customer",
            fulfillment_method="IN_STORE", subtotal="250.00", total="250.00",
            customer_note="<script>alert('unsafe')</script>", internal_note="PRIVATE STAFF NOTE",
        )
        SaleItem.objects.create(
            sale=cls.sale, product=cls.product, product_name="Invoice product", product_reference="INVOICE-001",
            quantity=2, selling_price="125.00", final_unit_price="125.00",
        )
        cls.other_sale = Sale.objects.create(customer=cls.other, created_by=cls.staff, fulfillment_method="IN_STORE")

    def test_owner_list_exposes_only_their_stable_invoice_link(self):
        self.client.force_authenticate(self.owner)
        response = self.client.get("/store/api/sales/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["id"] for row in response.data], [self.sale.pk])
        self.assertEqual(response.data[0]["invoice_url"], invoice_path(self.sale))
        self.assertEqual(self.client.get(f"/store/api/sales/{self.other_sale.pk}/").status_code, 404)
        self.assertEqual(self.client.get(f"/store/api/sales/{self.other_sale.pk}/invoice-pdf/").status_code, 404)

    def test_signed_link_opens_online_without_login_and_escapes_content(self):
        path = invoice_path(self.sale)
        response = self.client.get(path)
        self.assertContains(response, "Invoice Customer")
        self.assertContains(response, "Invoice product")
        self.assertContains(response, "<svg")
        self.assertContains(response, f'href="http://testserver{path}"')
        self.assertContains(response, f'href="{invoice_path(self.sale, download=True)}"')
        self.assertContains(response, "&lt;script&gt;")
        self.assertNotContains(response, "<script>alert")
        self.assertNotContains(response, "PRIVATE STAFF NOTE")
        self.assertEqual(response["Cache-Control"], "private, no-store")
        self.assertEqual(response["Referrer-Policy"], "no-referrer")
        self.assertEqual(response["X-Robots-Tag"], "noindex, nofollow")
        self.assertEqual(self.client.post(path).status_code, 405)

    def test_qr_in_online_and_downloaded_invoices_uses_the_same_url(self):
        path = invoice_path(self.sale)
        expected = f"https://testserver{path}"
        with patch("store.api.invoice_qr", wraps=invoice_qr) as qr:
            self.assertEqual(self.client.get(path, secure=True).status_code, 200)
            qr.assert_called_once_with(expected)
        with patch("store.api.invoice_qr", wraps=invoice_qr) as qr:
            response = self.client.get(invoice_path(self.sale, download=True), secure=True)
            qr.assert_called_once_with(expected)
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertTrue(response.content.startswith(b"%PDF-"))
        self.assertEqual(response["Content-Disposition"], f'attachment; filename="{self.sale.reference}.pdf"')
        # ReportLab preserves link annotations uncompressed in the PDF.
        self.assertIn(expected.encode(), response.content)
        self.client.force_authenticate(self.owner)
        response = self.client.get(f"/store/api/sales/{self.sale.pk}/invoice-pdf/", secure=True)
        self.assertIn(expected.encode(), response.content)
        self.assertTrue(response["Content-Disposition"].startswith("attachment;"))

    def test_unknown_or_tampered_links_are_not_accessible(self):
        path = invoice_path(self.sale)
        wrong_sale_path = path.replace(f"/{self.sale.pk}:", f"/{self.other_sale.pk}:")
        missing = signing.Signer(salt="store.sale-invoice").sign("999999999")
        for url in (wrong_sale_path, "/store/invoices/unsigned/", f"/store/invoices/{missing}/", path[:-2] + "x/"):
            self.assertEqual(self.client.get(url).status_code, 404)
            self.assertEqual(self.client.get(url + "download/").status_code, 404)
        self.assertEqual(self.client.get(f"/store/api/sales/{self.sale.pk}/invoice-pdf/").status_code, 403)


class QuotationTests(APITestCase):
    def setUp(self):
        self.owner = make_customer("quotation-owner")
        self.other = make_customer("quotation-other")
        self.staff = User.objects.create_user("quotation-staff", is_staff=True)
        self.products = [make_product("QUOTE-001"), make_product("QUOTE-002", "200.00")]
        for product in self.products:
            Stock_Update.objects.create(product=product, action_type="IN", quantity=10, user=self.staff)
        self.client.force_authenticate(self.owner)
        response = self.client.post("/store/api/proformas/", {
            "items": [{"product_id": product.pk, "quantity": 2} for product in self.products],
            "note": "<script>alert('unsafe')</script>",
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.quote = Proforma.objects.get(pk=response.data["id"])
        self.detail = f"/store/api/proformas/{self.quote.pk}/"

    def test_any_price_change_and_restoration_are_reflected_in_saved_quote(self):
        initial = self.client.get(self.detail).data
        self.assertEqual(initial["status"], "VALID")
        self.assertNotIn("valid_until", initial)
        self.assertTrue(all(not item["price_changed"] for item in initial["items"]))
        for price in ("201.00", "199.00"):
            with self.subTest(price=price):
                Product.objects.filter(pk=self.products[1].pk).update(price=price)
                updated = self.client.get(self.detail).data
                self.assertEqual(updated["status"], "INVALID")
                self.assertEqual([item["price_changed"] for item in updated["items"]], [False, True])
                self.assertEqual(updated["items"][1]["current_unit_price"], price)
                self.assertEqual(updated["total"], "600.00")
                self.assertEqual(updated["items"][1]["unit_price"], "200.00")
        Product.objects.filter(pk=self.products[1].pk).update(price="200.00")
        self.assertEqual(self.client.get(self.detail).data["status"], "VALID")

    def test_legacy_status_dates_purchase_cost_and_unrelated_prices_do_not_invalidate(self):
        unrelated = make_product("QUOTE-UNRELATED")
        Product.objects.filter(pk=unrelated.pk).update(price="500.00")
        Product.objects.filter(pk=self.products[0].pk).update(purchase_price="90.00")
        for status in Proforma.Status.values:
            Proforma.objects.filter(pk=self.quote.pk).update(status=status, valid_until="2000-01-01")
            self.assertEqual(self.client.get(self.detail).data["status"], "VALID")

    def test_staff_discount_remains_valid_and_is_preserved_on_conversion(self):
        self.client.force_authenticate(self.staff)
        response = self.client.post("/store/api/proformas/", {
            "customer_id": self.owner.pk,
            "items": [{"product_id": self.products[0].pk, "quantity": 1, "final_unit_price": "75.00"}],
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["status"], "VALID")
        self.assertEqual(response.data["items"][0]["unit_price"], "100.00")
        self.assertEqual(response.data["items"][0]["final_unit_price"], "75.00")
        self.client.force_authenticate(self.owner)
        converted = self.client.post(f"/store/api/proformas/{response.data['id']}/convert/", {}, format="json")
        self.assertEqual(converted.status_code, 201, converted.data)
        self.assertEqual(converted.data["sale"]["total"], "75.00")
        self.assertEqual(converted.data["proforma"]["status"], "VALID")

    def test_invalid_conversion_has_no_effect_and_restored_quote_converts_only_once(self):
        Product.objects.filter(pk=self.products[0].pk).update(price="110.00")
        response = self.client.post(self.detail + "convert/", {}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("invalid", str(response.data))
        self.assertFalse(Sale.objects.exists())
        self.assertFalse(Stock_Update.objects.filter(action_type="OUT").exists())
        Product.objects.filter(pk=self.products[0].pk).update(price="100.00")
        Proforma.objects.filter(pk=self.quote.pk).update(status="EXPIRED", valid_until="2000-01-01")
        response = self.client.post(self.detail + "convert/", {}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["proforma"]["status"], "VALID")
        self.assertEqual(self.client.post(self.detail + "convert/", {}, format="json").status_code, 400)
        self.assertEqual(Sale.objects.count(), 1)
        self.assertEqual(list(Product.objects.filter(pk__in=[p.pk for p in self.products]).values_list("quantity", flat=True)), [8, 8])

    def test_account_isolation_and_signed_document_access(self):
        listed = self.client.get("/store/api/proformas/").data
        self.assertEqual([row["id"] for row in listed], [self.quote.pk])
        self.assertEqual(listed[0]["document_url"], proforma_path(self.quote))
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get("/store/api/proformas/").data, [])
        for suffix in ("", "html/", "pdf/"):
            self.assertEqual(self.client.get(self.detail + suffix).status_code, 404)
        self.assertEqual(self.client.post(self.detail + "convert/", {}, format="json").status_code, 404)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.detail + "pdf/").status_code, 403)
        response = self.client.get(proforma_path(self.quote))
        self.assertContains(response, "Proforma quotation")
        self.assertContains(response, "<strong>Valid</strong>")
        self.assertContains(response, "&lt;script&gt;")
        self.assertNotContains(response, "<script>alert")
        self.assertEqual(response["Cache-Control"], "private, no-store")
        self.assertEqual(response["Referrer-Policy"], "no-referrer")
        self.assertEqual(response["X-Robots-Tag"], "noindex, nofollow")
        Product.objects.filter(pk=self.products[0].pk).update(price="110.00")
        changed = self.client.get(proforma_path(self.quote))
        self.assertContains(changed, "<strong>Invalid</strong>")
        self.assertContains(changed, "100.00 → 110.00")

    def test_online_and_pdf_qr_use_the_same_stable_document_link(self):
        path = proforma_path(self.quote)
        expected = f"https://testserver{path}"
        with patch("store.api.invoice_qr", wraps=invoice_qr) as qr:
            response = self.client.get(path, secure=True)
            qr.assert_called_once_with(expected)
        self.assertContains(response, f'href="{proforma_path(self.quote, download=True)}"')
        for download in (proforma_path(self.quote, download=True), self.detail + "pdf/"):
            with patch("store.api.invoice_qr", wraps=invoice_qr) as qr:
                response = self.client.get(download, secure=True)
                qr.assert_called_once_with(expected)
            self.assertEqual(response["Content-Type"], "application/pdf")
            self.assertTrue(response.content.startswith(b"%PDF-"))
            self.assertEqual(response["Content-Disposition"], f'attachment; filename="{self.quote.reference}.pdf"')
            self.assertIn(expected.encode(), response.content)

    def test_tampered_missing_and_invoice_tokens_are_rejected(self):
        path = proforma_path(self.quote)
        missing = signing.Signer(salt="store.proforma-document").sign("999999999")
        invoice_token = signing.Signer(salt="store.sale-invoice").sign(str(self.quote.pk))
        for url in (
            path[:-2] + "x/", path.replace(f"/{self.quote.pk}:", f"/{self.quote.pk + 1}:"),
            "/store/quotations/unsigned/", f"/store/quotations/{missing}/",
            f"/store/quotations/{invoice_token}/",
        ):
            self.assertEqual(self.client.get(url).status_code, 404)
            self.assertEqual(self.client.get(url + "download/").status_code, 404)
        self.assertEqual(self.client.post(path).status_code, 405)


class WishlistAPITests(APITestCase):
    def setUp(self):
        self.customer = make_customer("wishlist-customer")
        self.other_customer = make_customer("wishlist-other")
        self.product = make_product("WISH-001", price="150.00")
        self.second_product = make_product("WISH-002", price="250.00")

    def test_customer_receives_a_default_wishlist(self):
        self.client.force_authenticate(self.customer)
        response = self.client.get("/store/api/wishlist/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["name"], "My wishlist")

    def test_customer_can_create_multiple_wishlists_and_delete_them(self):
        self.client.force_authenticate(self.customer)
        self.client.get("/store/api/wishlist/")  # triggers the default list
        created = self.client.post(
            "/store/api/wishlist/", {"name": "Gifts"}, format="json"
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data["name"], "Gifts")
        self.assertEqual(
            self.client.post(
                "/store/api/wishlist/", {"name": "Gifts"}, format="json"
            ).status_code,
            400,
        )

        listed = self.client.get("/store/api/wishlist/")
        self.assertEqual(listed.data["count"], 2)

        self.assertEqual(
            self.client.delete(f"/store/api/wishlist/{created.data['id']}/").status_code,
            204,
        )
        remaining = Wishlist.objects.filter(customer=self.customer)
        self.assertEqual(remaining.count(), 1)
        # The last wishlist cannot be deleted.
        last = remaining.get()
        self.assertEqual(
            self.client.delete(f"/store/api/wishlist/{last.id}/").status_code,
            400,
        )

    def test_items_quantities_totals_and_isolation(self):
        self.client.force_authenticate(self.customer)
        wishlist = self.client.get("/store/api/wishlist/").data["results"][0]

        added = self.client.post(
            f"/store/api/wishlist/{wishlist['id']}/items/",
            {"product_id": self.product.id, "quantity": 3},
            format="json",
        )
        self.assertEqual(added.status_code, 201, added.data)
        self.assertEqual(added.data["item_count"], 3)
        self.assertEqual(added.data["subtotal"], "450.00")

        # Adding the same product again updates the quantity instead of duplicating.
        updated = self.client.post(
            f"/store/api/wishlist/{wishlist['id']}/items/",
            {"product_id": self.product.id, "quantity": 5},
            format="json",
        )
        self.assertEqual(updated.status_code, 200, updated.data)
        self.assertEqual(WishlistItem.objects.filter(wishlist_id=wishlist["id"]).count(), 1)
        self.assertEqual(updated.data["item_count"], 5)
        self.assertEqual(updated.data["subtotal"], "750.00")

        item_id = updated.data["items"][0]["id"]
        patched = self.client.patch(
            f"/store/api/wishlist/{wishlist['id']}/items/{item_id}/",
            {"quantity": 2},
            format="json",
        )
        self.assertEqual(patched.status_code, 200, patched.data)
        self.assertEqual(patched.data["subtotal"], "300.00")

        self.assertEqual(
            self.client.patch(
                f"/store/api/wishlist/{wishlist['id']}/items/{item_id}/",
                {"quantity": 0},
                format="json",
            ).status_code,
            400,
        )

        # Another customer cannot see or change this wishlist.
        self.client.force_authenticate(self.other_customer)
        self.assertEqual(
            self.client.get(f"/store/api/wishlist/{wishlist['id']}/").status_code,
            404,
        )
        self.assertEqual(
            self.client.post(
                f"/store/api/wishlist/{wishlist['id']}/items/",
                {"product_id": self.second_product.id, "quantity": 1},
                format="json",
            ).status_code,
            404,
        )

    def test_public_share_link_is_readable_by_anyone(self):
        self.client.force_authenticate(self.customer)
        wishlist = self.client.get("/store/api/wishlist/").data["results"][0]
        self.client.post(
            f"/store/api/wishlist/{wishlist['id']}/items/",
            {"product_id": self.product.id, "quantity": 4},
            format="json",
        )
        shared = self.client.post(
            f"/store/api/wishlist/{wishlist['id']}/share/", {}, format="json"
        )
        self.assertEqual(shared.status_code, 200, shared.data)
        token = shared.data["share_token"]
        self.assertTrue(token)
        self.assertIn(f"/store/wishlist/{token}/", shared.data["share_url"])

        self.client.force_authenticate(user=None)
        public = self.client.get(f"/store/api/public-wishlists/{token}/")
        self.assertEqual(public.status_code, 200, public.data)
        self.assertEqual(public.data["name"], wishlist["name"])
        self.assertEqual(public.data["item_count"], 4)
        self.assertEqual(public.data["subtotal"], "600.00")
        self.assertEqual(public.data["owner_name"], self.customer.username)
        self.assertEqual(public.data["items"][0]["product"]["id"], self.product.id)

    def test_private_wishlist_cannot_be_viewed_publicly(self):
        wishlist = Wishlist.objects.create(
            customer=self.customer, name="Private", is_public=False
        )
        self.client.force_authenticate(user=None)
        response = self.client.get(f"/store/api/public-wishlists/{wishlist.share_token}/")
        self.assertEqual(response.status_code, 404)

    def test_guest_can_create_share_and_manage_wishlists_without_an_account(self):
        guest = APIClient()
        listed = guest.get("/store/api/wishlist/")
        self.assertEqual(listed.status_code, 200, listed.data)
        self.assertEqual(listed.data["count"], 1)
        self.assertIn("learnme_store_guest", listed.cookies)

        created = guest.post(
            "/store/api/wishlist/", {"name": "Birthday"}, format="json"
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data["owner_name"], "Guest")

        added = guest.post(
            f"/store/api/wishlist/{created.data['id']}/items/",
            {"product_id": self.product.id, "quantity": 2},
            format="json",
        )
        self.assertEqual(added.status_code, 201, added.data)
        self.assertEqual(added.data["subtotal"], "300.00")

        self.product.coordinate = 6
        self.product.save(update_fields=["coordinate"])

        shared = guest.post(
            f"/store/api/wishlist/{created.data['id']}/share/", {}, format="json"
        )
        self.assertEqual(shared.status_code, 200, shared.data)
        token = shared.data["share_token"]

        # Anyone with the link can read the guest wishlist.
        visitor = APIClient()
        public = visitor.get(f"/store/api/public-wishlists/{token}/")
        self.assertEqual(public.status_code, 200, public.data)
        self.assertEqual(public.data["item_count"], 2)
        self.assertEqual(public.data["owner_name"], "Guest")
        self.assertEqual(public.data["items"][0]["product"]["id"], self.product.id)

        # Staff-facing storage location fields travel with public wishlist items
        # so the store workspace can show where each saved product lives.
        public_product = public.data["items"][0]["product"]
        self.assertEqual(public_product["coordinate"], 6)
        self.assertEqual(public_product["block_name"], f"Block {self.product.reference}")
        self.assertEqual(public_product["subblock_name"], f"Subblock {self.product.reference}")

        # A different guest browser cannot see or edit these lists.
        stranger = APIClient()
        stranger.get("/store/api/wishlist/")
        self.assertEqual(
            stranger.get(f"/store/api/wishlist/{created.data['id']}/").status_code, 404
        )

        # Names stay unique for the same guest, ignoring case.
        self.assertEqual(
            guest.post(
                "/store/api/wishlist/", {"name": "birthday"}, format="json"
            ).status_code,
            400,
        )


class StoreDeepLinkTests(TestCase):
    def test_product_and_wishlist_pages_render_the_spa(self):
        product = self.client.get("/store/product/1/")
        self.assertEqual(product.status_code, 200)
        self.assertContains(product, "store")

        token = "00000000-0000-0000-0000-000000000000"
        wishlist = self.client.get(f"/store/wishlist/{token}/")
        self.assertEqual(wishlist.status_code, 200)
        self.assertContains(wishlist, "store")
