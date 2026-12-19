from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APITestCase, APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from index.models import AccountDetails
from articles.models import Article
from formations.models import (
    Attendance, Certificate, ClassSession, Enrollment, Formation, Program, Season, SeasonGroup,
    WishlistEntry, Payment as FormationPayment,
)
from management.models import Reminder, Task
from stock.models import Product, ProductCategory, Stock_Update
from store.models import (
    Delivery, Payment as StorePayment, ProductPriceHistory, Proforma, Sale, Wishlist,
)


class SharedAccountTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.reader = User.objects.create_user("reader", password="test-account-123")
        cls.staff = User.objects.create_user("staff", password="test-account-123", is_staff=True)
        cls.admin = User.objects.create_superuser("admin", password="test-account-123")

    def token(self, user):
        return str(RefreshToken.for_user(user).access_token)

    def test_guest_identity_does_not_expose_staff_controls(self):
        response = self.client.get("/api/account/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "authenticated": False,
            "is_staff": False,
            "is_superuser": False,
            "is_customer": False,
            "is_student": False,
            "is_minor": False,
            "guardian_phone": "",
            "address_line": "",
            "city": "",
            "wilaya": "",
            "postal_code": "",
            "name": "",
        })
        self.assertIn("csrftoken", response.cookies)

    def test_session_and_jwt_report_the_same_roles(self):
        for user in (self.reader, self.staff, self.admin):
            with self.subTest(user=user.username):
                self.client.force_login(user)
                session_identity = self.client.get("/api/account/").json()
                self.client.logout()
                jwt_identity = self.client.get(
                    "/api/account/", HTTP_AUTHORIZATION=f"Bearer {self.token(user)}",
                ).json()
                self.assertEqual(session_identity, jwt_identity)
                self.assertTrue(jwt_identity["authenticated"])
                self.assertEqual(jwt_identity["is_staff"], user.is_staff)
                self.assertEqual(jwt_identity["is_superuser"], user.is_superuser)

    def test_jwt_signin_opens_all_staff_pages_without_bearer_header(self):
        response = self.client.post(
            "/api/account/session/", HTTP_AUTHORIZATION=f"Bearer {self.token(self.staff)}",
        )
        self.assertEqual(response.status_code, 200)
        for path in ("/stock/", "/management/", "/admin/"):
            self.assertEqual(self.client.get(path).status_code, 200, path)
        self.assertTrue(self.client.get("/api/account/").json()["is_staff"])

    def test_reader_session_cannot_open_staff_pages_or_write_content(self):
        self.client.post("/api/account/session/", HTTP_AUTHORIZATION=f"Bearer {self.token(self.reader)}")
        for path in ("/stock/", "/management/", "/admin/"):
            self.assertEqual(self.client.get(path).status_code, 302, path)
        for path in ("/stock/api/products/", "/articles/api/articles/", "/formations/api/catalog/"):
            self.assertEqual(self.client.post(path, {}, format="json").status_code, 403, path)

    def test_session_connection_requires_valid_jwt(self):
        self.assertEqual(self.client.post("/api/account/session/").status_code, 401)
        self.assertEqual(self.client.post(
            "/api/account/session/", HTTP_AUTHORIZATION="Bearer invalid",
        ).status_code, 401)

    def test_signin_switches_existing_session_to_jwt_identity(self):
        self.client.force_login(self.staff)
        response = self.client.post(
            "/api/account/session/", HTTP_AUTHORIZATION=f"Bearer {self.token(self.reader)}",
        )
        self.assertEqual(response.status_code, 200)
        identity = self.client.get("/api/account/").json()
        self.assertEqual(identity["name"], "reader")
        self.assertFalse(identity["is_staff"])

    def test_logout_requires_csrf_and_clears_session(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.staff)
        client.get("/api/account/")
        self.assertEqual(client.post("/api/account/logout/").status_code, 403)
        csrf = client.cookies["csrftoken"].value
        self.assertEqual(client.post("/api/account/logout/", HTTP_X_CSRFTOKEN=csrf).status_code, 200)
        self.assertFalse(client.get("/api/account/").json()["authenticated"])
        self.assertEqual(client.get("/stock/").status_code, 302)

    def test_inactive_user_cannot_connect_session(self):
        token = self.token(self.reader)
        self.reader.is_active = False
        self.reader.save(update_fields=["is_active"])
        self.assertEqual(self.client.post(
            "/api/account/session/", HTTP_AUTHORIZATION=f"Bearer {token}",
        ).status_code, 401)


class AccountPasswordTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        cls.old_password = "Old-Account-Secret-42!"
        cls.new_password = "Changed-Secure-Secret-79!"
        cls.user = get_user_model().objects.create_user("password-owner", password=cls.old_password)
        cls.other = get_user_model().objects.create_user("password-other", password=cls.old_password)

    def payload(self, **overrides):
        return {
            "current_password": self.old_password, "new_password": self.new_password,
            "confirm_password": self.new_password, **overrides,
        }

    def test_session_password_change_keeps_current_session_and_invalidates_other_session(self):
        self.client.force_login(self.user)
        other_session = APIClient()
        other_session.force_login(self.user)
        response = self.client.post("/api/account/password/", self.payload(user_id=self.other.pk), format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn(self.new_password, str(response.data))
        self.user.refresh_from_db()
        self.other.refresh_from_db()
        self.assertTrue(self.user.check_password(self.new_password))
        self.assertTrue(self.other.check_password(self.old_password))
        self.assertTrue(self.client.get("/api/account/").data["authenticated"])
        self.assertFalse(other_session.get("/api/account/").data["authenticated"])
        self.assertEqual(APIClient().post("/api/token/", {
            "username": self.user.username, "password": self.old_password,
        }).status_code, 401)
        self.assertEqual(APIClient().post("/api/token/", {
            "username": self.user.username, "password": self.new_password,
        }).status_code, 200)

    def test_jwt_user_can_change_password(self):
        token = str(RefreshToken.for_user(self.user).access_token)
        response = self.client.post("/api/account/password/", self.payload(), format="json",
                                    HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(response.status_code, 200, response.data)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password(self.new_password))

    def test_password_validation_leaves_password_unchanged(self):
        self.client.force_login(self.user)
        invalid = [
            {}, self.payload(current_password="wrong"),
            self.payload(confirm_password="Different-confirmation-42!"),
            self.payload(new_password=self.old_password, confirm_password=self.old_password),
            self.payload(new_password="12345678", confirm_password="12345678"),
            self.payload(new_password="short", confirm_password="short"),
            self.payload(new_password="", confirm_password=""),
        ]
        for payload in invalid:
            with self.subTest(fields=list(payload)):
                response = self.client.post("/api/account/password/", payload, format="json")
                self.assertEqual(response.status_code, 400, response.data)
                self.user.refresh_from_db()
                self.assertTrue(self.user.check_password(self.old_password))

    def test_authentication_and_session_csrf_required(self):
        self.assertEqual(self.client.post("/api/account/password/", self.payload(), format="json").status_code, 403)
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.user)
        client.get("/api/account/")
        self.assertEqual(client.post("/api/account/password/", self.payload(), format="json").status_code, 403)
        response = client.post("/api/account/password/", self.payload(), format="json",
                               HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value)
        self.assertEqual(response.status_code, 200, response.data)


class SeedDemoDataTests(TestCase):
    """The demo command must be safe to re-run and only own its own records."""

    def snapshot(self):
        return {
            "account_details": AccountDetails.objects.count(),
            "articles": Article.objects.count(),
            "products": Product.objects.count(),
            "product_categories": ProductCategory.objects.count(),
            "product_price_history": ProductPriceHistory.objects.count(),
            "stock_updates": Stock_Update.objects.count(),
            "wishlists": Wishlist.objects.count(),
            "sales": Sale.objects.count(),
            "store_payments": StorePayment.objects.count(),
            "deliveries": Delivery.objects.count(),
            "proformas": Proforma.objects.count(),
            "programs": Program.objects.count(),
            "formations": Formation.objects.count(),
            "seasons": Season.objects.count(),
            "season_groups": SeasonGroup.objects.count(),
            "certificates": Certificate.objects.count(),
            "enrollments": Enrollment.objects.count(),
            "formation_payments": FormationPayment.objects.count(),
            "course_interests": WishlistEntry.objects.filter(formation__isnull=False).count(),
            "program_interests": WishlistEntry.objects.filter(program__isnull=False).count(),
            "sessions": ClassSession.objects.count(),
            "attendance": Attendance.objects.count(),
            "tasks": Task.objects.count(),
            "reminders": Reminder.objects.count(),
        }

    def run_seed(self, **options):
        output = StringIO()
        call_command("seed_demo_data", stdout=output, stderr=output, **options)
        return output.getvalue()

    def test_seed_creates_sample_data_for_every_section(self):
        self.run_seed()
        counts = self.snapshot()
        for label, count in counts.items():
            self.assertGreater(count, 0, label)
        self.assertGreaterEqual(Article.objects.filter(is_published=True).count(), 3)
        self.assertGreaterEqual(Product.objects.filter(quantity__gt=0).count(), 1)
        self.assertGreaterEqual(Sale.objects.count(), 2)
        self.assertGreaterEqual(Proforma.objects.count(), 1)
        self.assertGreaterEqual(Formation.objects.filter(is_published=True).count(), 3)
        self.assertGreaterEqual(Season.objects.filter(status=Season.Status.OPEN).count(), 1)
        self.assertTrue(
            get_user_model().objects.filter(username="demo_staff", is_staff=True).exists()
        )

        # Shared account details, including the minor/guardian example.
        self.assertGreaterEqual(AccountDetails.objects.count(), 7)
        self.assertTrue(
            AccountDetails.objects.filter(is_minor=True).exclude(guardian_phone="").exists()
        )

        # Product summaries and low/out-of-stock examples.
        self.assertEqual(Product.objects.exclude(summary="").count(), Product.objects.count())
        self.assertTrue(Product.objects.filter(quantity=3, reference="DEMO-LOWSTOCK").exists())
        self.assertTrue(Product.objects.filter(quantity=0, reference="DEMO-OUTSTOCK").exists())
        self.assertGreaterEqual(ProductPriceHistory.objects.count(), 1)

        # Store status matrix and shareable guest list.
        self.assertTrue(Wishlist.objects.exclude(guest_key="").filter(is_public=True).exists())
        self.assertGreaterEqual(StorePayment.objects.count(), 2)
        self.assertGreaterEqual(Delivery.objects.count(), 2)
        self.assertGreaterEqual(
            Proforma.objects.values_list("status", flat=True).distinct().count(), 4
        )

        # Program discovery, interests and all delivery modes.
        self.assertGreaterEqual(Program.objects.count(), 3)
        self.assertGreaterEqual(WishlistEntry.objects.filter(program__isnull=False).count(), 2)
        self.assertGreaterEqual(WishlistEntry.objects.filter(formation__isnull=False).count(), 3)
        self.assertSetEqual(
            set(Formation.objects.values_list("delivery_mode", flat=True)),
            {"ONSITE", "ONLINE", "HYBRID"},
        )

        # Class workflow variants.
        self.assertGreaterEqual(
            Enrollment.objects.values_list("status", flat=True).distinct().count(), 10
        )
        self.assertGreaterEqual(Attendance.objects.count(), 8)
        self.assertGreaterEqual(
            Attendance.objects.values_list("status", flat=True).distinct().count(), 4
        )

        # Content publishing and management states.
        self.assertTrue(Article.objects.filter(is_published=False).exists())
        from django.utils import timezone
        self.assertTrue(Article.objects.filter(published_at__gt=timezone.now()).exists())
        self.assertTrue(Task.objects.filter(is_completed=True).exists())
        self.assertTrue(Task.objects.exclude(assigned_group__isnull=True).exists())
        self.assertTrue(Reminder.objects.filter(is_completed=True).exists())

    def test_seed_is_idempotent(self):
        self.run_seed()
        first = self.snapshot()
        quantities = dict(Product.objects.values_list("reference", "quantity"))
        links = list(Certificate.objects.values_list("token", flat=True))
        converted = list(Proforma.objects.values_list("pk", "converted_sale_id"))
        second_output = self.run_seed()
        self.assertEqual(self.snapshot(), first)
        self.assertEqual(dict(Product.objects.values_list("reference", "quantity")), quantities)
        self.assertEqual(list(Certificate.objects.values_list("token", flat=True)), links)
        self.assertEqual(list(Proforma.objects.values_list("pk", "converted_sale_id")), converted)
        self.assertIn("0 records created", second_output)

    def test_profile_learning_groups_and_price_validity_scenarios(self):
        from formations.learning import learning_progress
        from store.serializers import ProformaSerializer
        self.run_seed()
        self.client = APIClient()
        User = get_user_model()
        learner = User.objects.get(username="demo_student_1")
        self.client.force_authenticate(learner)
        profile = self.client.get("/api/account/profile/").data
        self.assertTrue(profile["user"]["is_customer"])
        self.assertTrue(profile["user"]["is_student"])
        for key in ("applications", "interests", "orders", "wishlists"):
            self.assertTrue(profile[key], key)
        current = next(row for row in profile["applications"] if row["status"] == "IN_PROGRESS")
        self.assertEqual(current["progress"]["progress_percent"], 50)
        self.assertIn("Morning", current["progress"]["next_class"]["topic"])
        self.assertEqual(current["group_name"], "Morning")
        completed = next(row for row in profile["applications"] if row["status"] == "COMPLETED")
        self.assertEqual(completed["progress"]["progress_percent"], 100)
        self.assertIsNotNone(completed["progress"]["certificate"])
        evening = Enrollment.objects.get(student__user__username="demo_student_2", season__name="Demo · Arduino & Sensors · Current class")
        self.assertIn("Evening", learning_progress(evening)["next_class"]["topic"])
        self.assertEqual(Certificate.objects.count(), 2)
        self.assertSetEqual(set(Enrollment.objects.values_list("status", flat=True)), set(Enrollment.Status.values))
        self.assertSetEqual({row.payment_status for row in Enrollment.objects.all()}, {"UNPAID", "PARTIAL", "ENTRANCE_PAID", "PAID_IN_FULL"})
        self.assertSetEqual(set(Delivery.objects.values_list("status", flat=True)), set(Delivery.Status.values))
        self.assertSetEqual(set(Stock_Update.objects.values_list("action_type", flat=True)), {"IN", "OUT", "ADJUSTMENT"})
        for group in SeasonGroup.objects.all():
            self.assertLessEqual(group.enrolled_count, group.capacity)
        for username in ("demo_customer_1", "demo_new"):
            self.client.force_authenticate(User.objects.get(username=username))
            data = self.client.get("/api/account/profile/").data
            self.assertEqual(data["applications"], [])
            self.assertEqual(data["interests"], [])
            if username == "demo_new":
                self.assertEqual(data["orders"], [])
                self.assertEqual(data["wishlists"], [])
        valid = Proforma.objects.get(note="Demo seed · price-valid")
        invalid = Proforma.objects.get(note="Demo seed · price-invalid")
        discount = Proforma.objects.get(note="Demo seed · approved-discount")
        self.assertEqual(valid.validity_status, "VALID")
        self.assertEqual(invalid.validity_status, "INVALID")
        self.assertEqual(discount.validity_status, "VALID")
        self.assertGreater(discount.discount_total, 0)
        self.assertEqual(sum(row["price_changed"] for row in ProformaSerializer(invalid).data["items"]), 1)
        Product.objects.filter(reference="DEMO-PRICE-CHECK").update(price=1000)
        self.assertEqual(invalid.validity_status, "VALID")
        self.assertEqual(valid.validity_status, "VALID")

    def test_rerun_preserves_password_stock_and_live_price_changes(self):
        self.run_seed()
        User = get_user_model()
        user = User.objects.get(username="demo_new")
        user.set_password("Changed-Test-Password-42!")
        user.save(update_fields=["password"])
        product = Product.objects.get(reference="DEMO-PRICE-CHECK")
        Stock_Update.objects.create(product=product, action_type="OUT", quantity=2, user=user, note="Manual test purchase")
        Product.objects.filter(pk=product.pk).update(price=1000)
        product.refresh_from_db()
        quantity = product.quantity
        self.run_seed()
        product.refresh_from_db()
        user.refresh_from_db()
        self.assertEqual(product.quantity, quantity)
        self.assertEqual(product.price, 1000)
        self.assertTrue(user.check_password("Changed-Test-Password-42!"))

    def test_clear_preserves_unrelated_activity_and_shared_course_enrollment(self):
        from formations.models import StudentProfile
        from store.tests import make_customer, make_product
        self.run_seed()
        outsider = make_customer("real-customer")
        product = make_product("REAL-KEEP")
        sale = Sale.objects.create(customer=outsider, created_by=outsider, fulfillment_method="IN_STORE")
        student = StudentProfile.objects.create(user=outsider, phone_number="0550900123")
        season = Season.objects.get(name="Demo · Electronics Basics · Next intake")
        application = Enrollment.objects.create(student=student, season=season, price_at_enrollment=100)
        self.run_seed(clear=True)
        for row in (outsider, product, sale, student, season, application):
            self.assertTrue(type(row).objects.filter(pk=row.pk).exists())

    def test_reset_rebuilds_the_same_sample_set(self):
        self.run_seed()
        first = self.snapshot()
        self.run_seed(reset=True)
        self.assertEqual(self.snapshot(), first)

    def test_clear_removes_only_demo_records(self):
        self.run_seed()
        self.run_seed(clear=True)
        self.assertEqual(self.snapshot(), {key: 0 for key in self.snapshot()})
        self.assertFalse(
            get_user_model().objects.filter(username__startswith="demo_").exists()
        )
