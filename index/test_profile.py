from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from formations.learning import issue_certificate, learning_progress
from formations.models import (
    Attendance, Certificate, ClassSession, Enrollment, Formation, Program,
    Season, SeasonGroup, StudentProfile, Teacher, WishlistEntry,
)
from store.invoices import invoice_path
from store.models import CustomerProfile, Sale, SaleItem, Wishlist, WishlistItem
from store.tests import make_product


class AccountProfileTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.user = User.objects.create_user("profile-learner", first_name="Ada", last_name="Learner", email="ada@example.com")
        cls.other = User.objects.create_user("profile-other")
        cls.staff = User.objects.create_user("profile-staff", is_staff=True)
        cls.consumer = User.objects.create_user("profile-consumer")
        CustomerProfile.objects.create(user=cls.consumer, phone="0550010000")
        CustomerProfile.objects.create(user=cls.user, phone="0550010001")
        cls.student = StudentProfile.objects.create(user=cls.user, phone_number="0550010001")
        cls.other_student = StudentProfile.objects.create(user=cls.other, phone_number="0550010002")
        cls.course = Formation.objects.create(title="Robotics", title_ar="الروبوتات", slug="profile-robotics", duration_hours=10, price=100, is_published=True)
        cls.program = Program.objects.create(title="Electronics program", slug="profile-program", price=200, is_published=True)
        cls.today = timezone.localdate()
        cls.season = Season.objects.create(
            name="Winter", formation=cls.course, starts_on=cls.today - timedelta(days=7),
            ends_on=cls.today + timedelta(days=7), capacity=10, status="STARTED", created_by=cls.staff,
        )
        cls.group = SeasonGroup.objects.create(season=cls.season, name="Morning", capacity=5, status="ACTIVE")
        cls.other_group = SeasonGroup.objects.create(season=cls.season, name="Evening", capacity=5)
        cls.enrollment = Enrollment.objects.create(
            student=cls.student, season=cls.season, group=cls.group, status="IN_PROGRESS",
            price_at_enrollment=100, internal_notes="PRIVATE APPLICATION NOTE",
        )
        cls.enrollment.courses.add(cls.course)
        Enrollment.objects.create(student=cls.other_student, season=cls.season, group=cls.other_group, price_at_enrollment=100)
        teacher = Teacher.objects.create(name="Teacher", email="private-teacher@example.com")
        cls.past = ClassSession.objects.create(
            season=cls.season, group=cls.group, session_number=1, date=cls.today - timedelta(days=1),
            topic="Circuits", teacher=teacher, hours=2, is_completed=True, notes="PRIVATE CLASS NOTE",
        )
        cls.next = ClassSession.objects.create(
            season=cls.season, group=cls.group, session_number=2, date=cls.today + timedelta(days=1), topic="Sensors",
        )
        ClassSession.objects.create(season=cls.season, group=cls.other_group, session_number=1, date=cls.today, topic="OTHER GROUP ONLY")
        Attendance.objects.create(session=cls.past, enrollment=cls.enrollment, marked_by=cls.staff, status="PRESENT", note="PRIVATE ATTENDANCE")
        WishlistEntry.objects.create(student=cls.student, formation=cls.course)
        WishlistEntry.objects.create(student=cls.student, program=cls.program)
        WishlistEntry.objects.create(student=cls.other_student, formation=cls.course)
        cls.product = make_product("PROFILE-PRODUCT", "125.00")
        cls.sale = Sale.objects.create(
            customer=cls.user, created_by=cls.staff, subtotal=125, total=125, internal_note="PRIVATE SALE NOTE",
        )
        SaleItem.objects.create(
            sale=cls.sale, product=cls.product, product_name=cls.product.name, product_reference=cls.product.reference,
            quantity=1, purchase_price=50, selling_price=125, final_unit_price=125, discount_reason="PRIVATE DISCOUNT",
        )
        Sale.objects.create(customer=cls.other, created_by=cls.staff)
        cls.wishlist = Wishlist.objects.create(customer=cls.user, name="Workshop parts")
        WishlistItem.objects.create(wishlist=cls.wishlist, product=cls.product, quantity=3)
        Wishlist.objects.create(customer=cls.other, name="OTHER WISHLIST")

    def profile(self, user=None, **params):
        self.client.force_authenticate(user or self.user)
        response = self.client.get("/api/account/profile/", params)
        self.assertEqual(response.status_code, 200, response.data)
        return response

    def test_own_activity_and_private_notes_are_filtered_even_with_another_user_parameter(self):
        response = self.profile(user_id=self.other.pk, student=self.other_student.pk)
        data = response.data
        self.assertEqual(data["user"]["name"], "Ada Learner")
        self.assertEqual([row["id"] for row in data["applications"]], [self.enrollment.pk])
        self.assertEqual(len(data["interests"]), 2)
        self.assertEqual([row["id"] for row in data["orders"]], [self.sale.pk])
        self.assertEqual([row["id"] for row in data["wishlists"]], [self.wishlist.pk])
        self.assertEqual(data["wishlists"][0]["items"][0]["quantity"], 3)
        self.assertEqual(data["orders"][0]["invoice_url"], invoice_path(self.sale))
        self.assertEqual(data["orders"][0]["download_url"], invoice_path(self.sale, download=True))
        self.assertEqual(data["orders"][0]["items"][0]["unit_price"], "125.00")
        for secret in ("PRIVATE", "OTHER GROUP ONLY", "OTHER WISHLIST", "private-teacher@example.com", "purchase_price"):
            self.assertNotIn(secret, str(data))
        self.assertIn("no-store", response["Cache-Control"])

    def test_progress_matches_learning_workspace_and_only_includes_assigned_group(self):
        row = self.profile().data["applications"][0]
        self.assertEqual(row["group_name"], "Morning")
        self.assertEqual(row["progress"], learning_progress(self.enrollment))
        self.assertEqual(row["progress"]["progress_percent"], 50)
        self.assertEqual(row["progress"]["attended_sessions"], 1)
        self.assertEqual(row["progress"]["next_class"]["id"], self.next.pk)
        self.assertEqual(row["course"]["url"], "/courses/formation/profile-robotics/")

    def test_completed_course_and_certificate_links_and_missing_certificate(self):
        Enrollment.objects.filter(pk=self.enrollment.pk).update(status="COMPLETED")
        self.assertIsNone(self.profile().data["applications"][0]["progress"]["certificate"])
        self.assertFalse(Certificate.objects.exists())  # Reading a profile never issues a certificate.
        self.enrollment.refresh_from_db()
        certificate = issue_certificate(self.enrollment, self.staff)
        row = self.profile().data["applications"][0]
        self.assertEqual(row["status"], "COMPLETED")
        self.assertIsNone(row["progress"]["next_class"])
        self.assertIn(str(certificate.token), row["progress"]["certificate"]["url"])
        self.assertEqual(self.client.get(row["progress"]["certificate"]["url"]).status_code, 200)
        self.assertEqual(self.client.get(row["progress"]["certificate"]["download_url"])["Content-Type"], "application/pdf")

    def test_all_application_states_program_links_and_unpublished_interests(self):
        for status in Enrollment.Status.values:
            Enrollment.objects.filter(pk=self.enrollment.pk).update(status=status)
            self.assertEqual(self.profile().data["applications"][0]["status"], status)
        interests = self.profile().data["interests"]
        self.assertIn("/courses/program/profile-program/", [row["course"]["url"] for row in interests])
        Formation.objects.filter(pk=self.course.pk).update(is_published=False)
        course = next(row["course"] for row in self.profile().data["interests"] if row["course"]["title"] == "Robotics")
        self.assertIsNone(course["url"])

    def test_consumer_empty_learning_does_not_create_student_or_wishlist(self):
        before = (StudentProfile.objects.count(), Wishlist.objects.count())
        data = self.profile(self.consumer).data
        self.assertFalse(data["user"]["is_student"])
        self.assertTrue(data["user"]["is_customer"])
        self.assertEqual(data["user"]["phone"], "0550010000")
        for key in ("applications", "interests", "orders", "wishlists"):
            self.assertEqual(data[key], [])
        self.assertEqual((StudentProfile.objects.count(), Wishlist.objects.count()), before)

    def test_staff_profile_does_not_return_every_customers_records(self):
        data = self.profile(self.staff).data
        for key in ("applications", "interests", "orders", "wishlists"):
            self.assertEqual(data[key], [])

    def test_profile_requires_login_and_supports_session_and_jwt(self):
        self.assertEqual(self.client.get("/api/account/profile/").status_code, 403)
        self.assertEqual(self.client.get("/account/").status_code, 200)
        self.client.force_login(self.user)
        session_data = self.client.get("/api/account/profile/").json()
        self.client.logout()
        token = str(RefreshToken.for_user(self.user).access_token)
        jwt_data = self.client.get("/api/account/profile/", HTTP_AUTHORIZATION=f"Bearer {token}").json()
        self.assertEqual(session_data, jwt_data)

    def test_multiple_enrollments_use_batched_related_data(self):
        for index in range(8):
            season = Season.objects.create(
                name=f"Extra {index}", formation=self.course, starts_on=self.today,
                ends_on=self.today + timedelta(days=3), capacity=10, created_by=self.staff,
            )
            Enrollment.objects.create(student=self.student, season=season, price_at_enrollment=100)
        self.client.force_authenticate(self.user)
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get("/api/account/profile/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["applications"]), 9)
        self.assertLess(len(queries), 20)
