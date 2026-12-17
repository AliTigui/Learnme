from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from io import BytesIO
import tempfile

from PIL import Image
from rest_framework.test import APITestCase

from .models import Block, ProductCategory, SubBlock, Product


class InventoryAccessTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.staff = User.objects.create_user("inventory-staff", is_staff=True)
        cls.customer = User.objects.create_user("inventory-customer")
        cls.block = Block.objects.create(name="Components")
        cls.subblock = SubBlock.objects.create(name="Boards", block=cls.block)
        cls.category = ProductCategory.objects.create(name="Development boards")
        cls.product = Product.objects.create(
            name="Controller",
            reference="TEST-001",
            subblock=cls.subblock,
            category=cls.category,
            price="100",
        )

    def test_guests_and_customers_cannot_read_or_modify_inventory(self):
        for user in (None, self.customer):
            self.client.force_authenticate(user=user)
            for path in (
                "blocks", "subblocks", "product-categories", "products", "stock-updates",
            ):
                with self.subTest(user=user, path=path):
                    url = f"/stock/api/{path}/"
                    self.assertEqual(self.client.get(url).status_code, 403)
                    self.assertEqual(self.client.post(url, {}, format="json").status_code, 403)
            self.assertEqual(self.client.patch(
                f"/stock/api/products/{self.product.pk}/", {"price": "1"}, format="json",
            ).status_code, 403)
            self.assertEqual(self.client.delete(f"/stock/api/products/{self.product.pk}/").status_code, 403)

    def test_staff_can_load_and_create_inventory_with_initial_stock(self):
        self.client.force_authenticate(user=self.staff)
        self.assertEqual(self.client.get("/stock/api/products/").status_code, 200)
        response = self.client.post("/stock/api/products/", {
            "name": "Sensor", "reference": "TEST-002", "subblock": self.subblock.pk,
            "price": "250", "initial_quantity": 12,
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        product = Product.objects.get(pk=response.data["id"])
        self.assertEqual(product.quantity, 12)
        self.assertEqual(product.stock_updates.get().user, self.staff)
        self.assertEqual(self.client.get("/stock/api/stock-updates/?search=Sensor").status_code, 200)

    def test_location_crud_and_validation(self):
        self.client.force_authenticate(self.staff)
        created = self.client.post("/stock/api/blocks/", {"name": "Workshop"}, format="json")
        self.assertEqual(created.status_code, 201, created.data)
        block_id = created.data["id"]
        self.assertEqual(self.client.post("/stock/api/blocks/", {"name": "Workshop"}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/stock/api/subblocks/", {"name": "Shelf", "block": 99999}, format="json").status_code, 400)
        created = self.client.post("/stock/api/subblocks/", {"name": "Shelf", "block": block_id}, format="json")
        self.assertEqual(created.status_code, 201, created.data)
        sub_id = created.data["id"]
        self.assertEqual(self.client.post("/stock/api/subblocks/", {"name": "Shelf", "block": block_id}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(f"/stock/api/subblocks/{sub_id}/", {"name": "Shelf B"}, format="json").status_code, 200)
        self.assertEqual(self.client.delete(f"/stock/api/subblocks/{sub_id}/").status_code, 204)
        self.assertEqual(self.client.delete(f"/stock/api/blocks/{block_id}/").status_code, 204)

    def test_product_summary_and_full_description_flow(self):
        self.client.force_authenticate(self.staff)
        content = {
            "summary": "Compact programmable controller.",
            "summary_ar": "وحدة تحكم صغيرة قابلة للبرمجة.",
            "description": "Full specifications\n" + ("Detailed usage instructions. " * 30).strip(),
            "description_ar": "المواصفات الكاملة\nتعليمات الاستخدام.",
        }
        created = self.client.post("/stock/api/products/", {
            "name": "Summary controller", "reference": "SUMMARY-001",
            "subblock": self.subblock.pk, **content,
        }, format="multipart")
        self.assertEqual(created.status_code, 201, created.data)
        product_id = created.data["id"]
        updated = self.client.patch(f"/stock/api/products/{product_id}/", {
            "summary": "Updated compact controller.",
        }, format="multipart")
        self.assertEqual(updated.status_code, 200, updated.data)
        content["summary"] = "Updated compact controller."
        product = Product.objects.get(pk=product_id)
        for field, value in content.items():
            self.assertEqual(getattr(product, field), value)
            self.assertEqual(updated.data[field], value)

        # Catalogue payloads stay small; opening a product loads both descriptions.
        for user in (None, self.customer, self.staff):
            self.client.force_authenticate(user)
            with self.subTest(user=user):
                listed = self.client.get("/store/api/products/?search=SUMMARY-001")
                self.assertEqual(listed.status_code, 200, listed.data)
                card = listed.data["results"][0]
                self.assertEqual(card["summary"], content["summary"])
                self.assertEqual(card["summary_ar"], content["summary_ar"])
                self.assertNotIn("description", card)
                self.assertNotIn("description_ar", card)
                detail = self.client.get(f"/store/api/products/{product_id}/")
                self.assertEqual(detail.status_code, 200, detail.data)
                for field, value in content.items():
                    self.assertEqual(detail.data[field], value)

    def test_product_summary_length_is_validated(self):
        self.client.force_authenticate(self.staff)
        for field in ("summary", "summary_ar"):
            with self.subTest(field=field):
                response = self.client.patch(
                    f"/stock/api/products/{self.product.pk}/",
                    {field: "x" * 281}, format="json",
                )
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn(field, response.data)

    def test_product_category_crud_and_filter(self):
        self.client.force_authenticate(user=self.staff)
        listed = self.client.get("/stock/api/products/")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(
            listed.data["results"][0]["category_name"], "Development boards"
        )

        created = self.client.post(
            "/stock/api/product-categories/",
            {"name": "Sensors", "name_ar": "الحساسات"},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(
            self.client.post(
                "/stock/api/product-categories/", {"name": "Sensors"}, format="json"
            ).status_code,
            400,
        )

        changed = self.client.patch(
            f"/stock/api/products/{self.product.pk}/",
            {"category": created.data["id"]},
            format="json",
        )
        self.assertEqual(changed.status_code, 200, changed.data)
        self.assertEqual(changed.data["category_name"], "Sensors")
        filtered = self.client.get(
            f"/stock/api/products/?category={created.data['id']}"
        )
        self.assertEqual(filtered.data["count"], 1)
        self.assertEqual(
            self.client.get("/stock/api/products/?search=Sensors").data["count"], 1
        )

        self.assertEqual(
            self.client.delete(
                f"/stock/api/product-categories/{created.data['id']}/"
            ).status_code,
            204,
        )
        self.product.refresh_from_db()
        self.assertIsNone(self.product.category_id)

    def test_deleting_occupied_locations_returns_validation_error(self):
        self.client.force_authenticate(self.staff)
        for url in (f"/stock/api/blocks/{self.block.pk}/", f"/stock/api/subblocks/{self.subblock.pk}/"):
            self.assertEqual(self.client.delete(url).status_code, 400)
        self.assertTrue(Product.objects.filter(pk=self.product.pk).exists())

    def test_subcategories_validation_and_filtering(self):
        self.client.force_authenticate(self.staff)
        parent = self.client.post(
            "/stock/api/product-categories/",
            {"name": "Robotics", "name_ar": "الروبوتات"},
            format="json",
        )
        self.assertEqual(parent.status_code, 201, parent.data)
        child = self.client.post(
            "/stock/api/product-categories/",
            {"name": "Robot arms", "parent": parent.data["id"]},
            format="json",
        )
        self.assertEqual(child.status_code, 201, child.data)

        # A subcategory cannot itself have children (only one level is supported).
        grandchild = self.client.post(
            "/stock/api/product-categories/",
            {"name": "Grippers", "parent": child.data["id"]},
            format="json",
        )
        self.assertEqual(grandchild.status_code, 400, grandchild.data)

        # The product cannot use a top-level category as its subcategory.
        wrong_level = self.client.patch(
            f"/stock/api/products/{self.product.pk}/",
            {"category": parent.data["id"], "subcategory": parent.data["id"]},
            format="json",
        )
        self.assertEqual(wrong_level.status_code, 400, wrong_level.data)

        # A subcategory must belong to the selected category.
        other_parent = self.client.post(
            "/stock/api/product-categories/", {"name": "Audio"}, format="json"
        )
        mismatch = self.client.patch(
            f"/stock/api/products/{self.product.pk}/",
            {"category": other_parent.data["id"], "subcategory": child.data["id"]},
            format="json",
        )
        self.assertEqual(mismatch.status_code, 400, mismatch.data)

        assigned = self.client.patch(
            f"/stock/api/products/{self.product.pk}/",
            {"category": parent.data["id"], "subcategory": child.data["id"]},
            format="json",
        )
        self.assertEqual(assigned.status_code, 200, assigned.data)
        self.assertEqual(assigned.data["category_name"], "Robotics")
        self.assertEqual(assigned.data["subcategory_name"], "Robot arms")

        # Filtering by the parent category also matches products in its subcategories.
        by_category = self.client.get(
            f"/stock/api/products/?category={parent.data['id']}"
        )
        self.assertEqual(by_category.data["count"], 1)
        by_subcategory = self.client.get(
            f"/stock/api/products/?subcategory={child.data['id']}"
        )
        self.assertEqual(by_subcategory.data["count"], 1)
        self.assertEqual(
            self.client.get(
                f"/stock/api/product-categories/?parent={parent.data['id']}"
            ).data[0]["id"],
            child.data["id"],
        )

    def test_staff_can_upload_a_product_image(self):
        self.client.force_authenticate(user=self.staff)
        buffer = BytesIO()
        Image.new("RGB", (8, 8), "green").save(buffer, format="PNG")
        image = SimpleUploadedFile(
            "product.png", buffer.getvalue(), content_type="image/png"
        )
        with tempfile.TemporaryDirectory() as media_root, override_settings(
            MEDIA_ROOT=media_root
        ):
            response = self.client.patch(
                f"/stock/api/products/{self.product.pk}/",
                {"image": image},
                format="multipart",
            )
            self.assertEqual(response.status_code, 200, response.data)
            self.assertTrue(response.data["image"].endswith(".png"))
            self.product.refresh_from_db()
            self.assertTrue(self.product.image.storage.exists(self.product.image.name))
