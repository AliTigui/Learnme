from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient, APITestCase

from stock.models import Block, Product, ProductCategory, SubBlock

from .models import CustomerProfile, Wishlist, WishlistItem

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
