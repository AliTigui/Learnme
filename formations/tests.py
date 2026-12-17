from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Attendance, Category, ClassSession, Enrollment, Formation, Program, ProgramFormation, Season, StudentProfile, Teacher, WishlistEntry


class TeachingHoursTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.staff = User.objects.create_user("manager", is_staff=True)
        cls.student_user = User.objects.create_user("student")
        cls.teacher = Teacher.objects.create(name="Responsible teacher", email="private@example.com")
        cls.substitute = Teacher.objects.create(name="Substitute")
        cls.formation = Formation.objects.create(
            title="Robotics", slug="robotics", duration_hours=20, price="100",
            teacher=cls.teacher, is_published=True,
        )
        cls.today = timezone.localdate()
        cls.season = Season.objects.create(
            formation=cls.formation, name="Robotics session", starts_on=cls.today - timedelta(days=30),
            ends_on=cls.today + timedelta(days=30), capacity=20, created_by=cls.staff, status="STARTED",
        )
        cls.session = ClassSession.objects.create(season=cls.season, session_number=1, date=cls.today)

    def setUp(self):
        self.client.force_authenticate(self.staff)

    def update_session(self, **data):
        return self.client.patch(f"/formations/api/sessions/{self.session.pk}/", data, format="json")

    def test_teacher_directory_and_hours_are_staff_only(self):
        for user in (None, self.student_user):
            self.client.force_authenticate(user)
            for path in ("teachers/", "teachers/hours/", "sessions/"):
                with self.subTest(user=user, path=path):
                    self.assertEqual(self.client.get("/formations/api/" + path).status_code, 403)
                    self.assertEqual(self.client.post("/formations/api/" + path, {}, format="json").status_code, 403)
            self.assertEqual(self.update_session(hours="1").status_code, 403)
            self.assertEqual(self.client.patch(
                f"/formations/api/teachers/{self.teacher.pk}/", {"name": "Changed"}, format="json",
            ).status_code, 403)
            public = self.client.get("/formations/api/catalog/robotics/").data
            self.assertEqual(public["teacher_name"], self.teacher.name)
            self.assertNotIn("private@example.com", str(public))

    def test_actual_teacher_is_independent_and_hours_not_multiplied_by_attendance(self):
        result = self.update_session(teacher=self.substitute.pk, hours="2.50", is_completed=True, updated_by=self.student_user.pk)
        self.assertEqual(result.status_code, 200, result.data)
        self.session.refresh_from_db()
        self.assertEqual(self.session.updated_by, self.staff)
        self.formation.refresh_from_db()
        self.assertEqual(self.formation.teacher, self.teacher)
        for n in range(3):
            student = StudentProfile.objects.create(
                user=get_user_model().objects.create_user(f"learner{n}"), phone_number=f"055000{n}",
            )
            enrollment = Enrollment.objects.create(student=student, season=self.season, price_at_enrollment=100)
            Attendance.objects.create(session=self.session, enrollment=enrollment, status="PRESENT", marked_by=self.staff)
        report = self.client.get("/formations/api/teachers/hours/", {"teacher": self.substitute.pk}).data
        self.assertEqual(Decimal(report["total_hours"]), Decimal("2.50"))
        self.assertEqual(report["completed_classes"], 1)
        self.assertEqual(report["totals"][0]["class_count"], 1)
        original = self.client.get("/formations/api/teachers/hours/", {"teacher": self.teacher.pk}).data
        self.assertEqual(Decimal(original["total_hours"]), 0)
        self.assertEqual(self.update_session(is_completed=False).status_code, 200)
        self.assertEqual(self.client.get("/formations/api/teachers/hours/").data["completed_classes"], 0)

    def test_completion_requires_teacher_hours_and_past_or_current_date(self):
        invalid = [
            {"is_completed": True}, {"teacher": self.teacher.pk, "is_completed": True},
            {"hours": "2", "is_completed": True},
            *({"hours": value} for value in ("0", "-1", "24.01", "1.001")),
            {"teacher": 999999, "hours": "2", "is_completed": True},
            {"teacher": self.teacher.pk, "hours": "2", "is_completed": True,
             "date": str(self.today + timedelta(days=1))},
        ]
        for data in invalid:
            with self.subTest(data=data):
                self.assertEqual(self.update_session(**data).status_code, 400)
        self.assertEqual(self.update_session(teacher=self.teacher.pk, hours="24", is_completed=True).status_code, 200)
        self.assertEqual(self.update_session(teacher=None).status_code, 400)
        self.assertEqual(self.update_session(hours=None).status_code, 400)
        self.assertEqual(self.update_session(is_completed=False, teacher=None, hours=None).status_code, 200)

    def test_report_totals_cover_all_pages_and_date_bounds_are_inclusive(self):
        ClassSession.objects.bulk_create([
            ClassSession(season=self.season, session_number=n + 2, date=self.today - timedelta(days=n),
                         teacher=self.teacher, hours="1.25", is_completed=True)
            for n in range(12)
        ])
        ClassSession.objects.create(season=self.season, session_number=20, date=self.today, teacher=self.teacher, hours="9")
        params = {"teacher": self.teacher.pk, "from": str(self.today - timedelta(days=11)), "to": str(self.today)}
        first = self.client.get("/formations/api/teachers/hours/", params).data
        second = self.client.get("/formations/api/teachers/hours/", {**params, "page": 2}).data
        self.assertEqual(first["count"], 13)
        self.assertEqual(len(first["results"]), 10)
        self.assertEqual(len(second["results"]), 3)
        for page in (first, second):
            self.assertEqual(Decimal(page["total_hours"]), Decimal("15"))
            self.assertEqual(page["completed_classes"], 12)
        day = self.client.get("/formations/api/teachers/hours/", {**params, "from": str(self.today)}).data
        self.assertEqual(Decimal(day["total_hours"]), Decimal("1.25"))
        for query in ({"from": "2026-02-30"}, {"to": "bad"}, {"teacher": "invalid"}, {"teacher": "9" * 40},
                      {"from": "2026-02-02", "to": "2026-01-01"}):
            with self.subTest(query=query):
                self.assertEqual(self.client.get("/formations/api/teachers/hours/", query).status_code, 400)

    def test_teacher_crud_archive_preserves_records_and_protects_references(self):
        created = self.client.post("/formations/api/teachers/", {"name": "New teacher"}, format="json")
        self.assertEqual(created.status_code, 201)
        self.assertEqual(self.client.delete(f"/formations/api/teachers/{created.data['id']}/").status_code, 204)
        url = f"/formations/api/teachers/{self.teacher.pk}/"
        self.assertEqual(self.client.delete(url).status_code, 400)
        self.assertEqual(self.client.patch(url, {"is_active": False}, format="json").status_code, 200)
        self.formation.refresh_from_db()
        self.assertEqual(self.formation.teacher_id, self.teacher.pk)

    def test_taxonomy_management_and_public_filter(self):
        response = self.client.post("/formations/api/categories/", {"name": "Robotique"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        slug = response.data["slug"]
        category = Category.objects.get(pk=response.data["id"])
        self.formation.categories.add(category)
        for name in ("Web ++", "Web --", "روبوتات"):
            self.assertEqual(self.client.post("/formations/api/tags/", {"name": name}, format="json").status_code, 201)
        self.assertEqual(self.client.patch(f"/formations/api/categories/{slug}/", {"name": "Robotics"}, format="json").status_code, 200)
        self.client.force_authenticate(None)
        response = self.client.get("/formations/api/catalog/", {"category": slug})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(self.client.get("/formations/api/catalog/", {"category": "unknown"}).data["count"], 0)
        self.assertEqual(self.client.delete(f"/formations/api/categories/{slug}/").status_code, 403)
        self.client.force_authenticate(self.staff)
        self.assertEqual(self.client.delete(f"/formations/api/categories/{slug}/").status_code, 204)
        self.assertTrue(Formation.objects.filter(pk=self.formation.pk).exists())


class FormationDeepLinkTests(APITestCase):
    def test_formation_and_program_pages_render_the_spa(self):
        formation = self.client.get("/formations/formation/robotics/")
        self.assertEqual(formation.status_code, 200)
        self.assertContains(formation, "formations")

        program = self.client.get("/formations/program/robotics-path/")
        self.assertEqual(program.status_code, 200)
        self.assertContains(program, "formations")


class LearningDiscoveryTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.staff = User.objects.create_user("discovery-staff", is_staff=True)
        cls.user = User.objects.create_user("interested-student")
        cls.student = StudentProfile.objects.create(user=cls.user, phone_number="0551230001")
        cls.other = User.objects.create_user("other-student")
        StudentProfile.objects.create(user=cls.other, phone_number="0551230002")
        cls.category = Category.objects.create(name="Electronics", slug="electronics")
        cls.courses = [
            Formation.objects.create(title=f"Course {n}", slug=f"course-{n}", description="Full course details.",
                                     duration_hours=12, price="100", is_published=True)
            for n in range(2)
        ]
        cls.program = Program.objects.create(
            title="Electronics path", slug="electronics-path", summary="Two practical courses.",
            summary_ar="دورتان عمليتان", description="Full program details.", price="150",
            entrance_fee="25", is_published=True,
        )
        cls.program.categories.add(cls.category)
        for index, course in enumerate(cls.courses):
            ProgramFormation.objects.create(program=cls.program, formation=course, position=index)
        today = timezone.localdate()
        cls.season = Season.objects.create(
            program=cls.program, name="Upcoming program", starts_on=today + timedelta(days=10),
            ends_on=today + timedelta(days=40), capacity=10, status="OPEN", created_by=cls.staff,
        )
        cls.active = Season.objects.create(
            formation=cls.courses[0], name="Active course", starts_on=today - timedelta(days=10),
            ends_on=today + timedelta(days=10), capacity=10, status="STARTED", created_by=cls.staff,
        )
        cls.upcoming = Season.objects.create(
            formation=cls.courses[0], name="Upcoming course", starts_on=today + timedelta(days=20),
            ends_on=today + timedelta(days=40), capacity=10, status="OPEN", created_by=cls.staff,
        )

    def test_program_summary_categories_and_details(self):
        listed = self.client.get("/courses/api/programs/", {"category": self.category.slug})
        self.assertEqual(listed.status_code, 200, listed.data)
        self.assertEqual(listed.data["count"], 1)
        card = listed.data["results"][0]
        self.assertEqual(card["summary"], self.program.summary)
        self.assertEqual(card["summary_ar"], self.program.summary_ar)
        self.assertNotIn("description", card)
        self.assertEqual([item["id"] for item in card["formations"]], [item.id for item in self.courses])
        self.assertEqual(self.client.get("/courses/api/programs/?category=missing").data["count"], 0)
        self.assertEqual(self.client.get(f"/courses/api/programs/?category={self.category.id}").data["count"], 1)
        detail = self.client.get("/courses/api/programs/electronics-path/")
        self.assertEqual(detail.data["description"], self.program.description)
        self.assertEqual([item["id"] for item in detail.data["seasons"]], [self.season.id])
        for prefix in ("courses", "formations"):
            for target in ("formation/course-0", "program/electronics-path"):
                self.assertEqual(self.client.get(f"/{prefix}/{target}/").status_code, 200)

    def test_course_shows_active_upcoming_seasons_only(self):
        today = timezone.localdate()
        for state in ("DRAFT", "COMPLETED", "CANCELLED"):
            Season.objects.create(formation=self.courses[0], name=state, starts_on=today,
                                  ends_on=today + timedelta(days=20), capacity=10, status=state, created_by=self.staff)
        Season.objects.create(formation=self.courses[0], name="Expired", starts_on=today - timedelta(days=30),
                              ends_on=today - timedelta(days=1), capacity=10, status="OPEN", created_by=self.staff)
        result = self.client.get("/courses/api/catalog/course-0/")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual({item["id"] for item in result.data["seasons"]}, {self.active.id, self.upcoming.id})
        self.assertEqual(result.data["description"], self.courses[0].description)
        seasons = self.client.get("/courses/api/seasons/").data["results"]
        self.assertEqual({item["id"] for item in seasons}, {self.season.id, self.active.id, self.upcoming.id})

    def test_interest_is_persistent_idempotent_and_private(self):
        self.client.force_authenticate(self.user)
        for target in ({"formation": self.courses[0].id}, {"program": self.program.id}):
            first = self.client.post("/courses/api/wishlist/", target, format="json")
            second = self.client.post("/courses/api/wishlist/", target, format="json")
            self.assertEqual(first.status_code, 201, first.data)
            self.assertEqual(second.status_code, 200, second.data)
            self.assertEqual(first.data["id"], second.data["id"])
        self.assertEqual(WishlistEntry.objects.filter(student=self.student).count(), 2)
        self.assertEqual(Enrollment.objects.count(), 0)
        own = self.client.get("/courses/api/wishlist/").data["results"]
        self.assertEqual(len(own), 2)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get("/courses/api/wishlist/").data["count"], 0)
        self.assertEqual(self.client.delete(f"/courses/api/wishlist/{own[0]['id']}/").status_code, 404)
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.delete(f"/courses/api/wishlist/{own[0]['id']}/").status_code, 204)
        self.assertEqual(self.client.get("/courses/api/wishlist/").data["count"], 1)

    def test_interest_validation_and_permissions(self):
        for user in (None, self.staff):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.post("/courses/api/wishlist/", {"program": self.program.id}).status_code, 403)
        self.client.force_authenticate(self.user)
        for payload in ({}, {"formation": self.courses[0].id, "program": self.program.id}, {"program": 999999}):
            self.assertEqual(self.client.post("/courses/api/wishlist/", payload, format="json").status_code, 400)
        self.program.is_published = False
        self.program.save()
        self.assertEqual(self.client.post("/courses/api/wishlist/", {"program": self.program.id}).status_code, 400)
        self.assertEqual(self.client.get("/courses/api/programs/electronics-path/").status_code, 404)
        self.assertEqual(self.client.get(f"/courses/api/seasons/{self.season.id}/").status_code, 404)

    def test_program_application_includes_every_course_once_at_program_price(self):
        self.client.force_authenticate(self.user)
        response = self.client.post("/courses/api/enrollments/", {
            "season": self.season.id, "student_id": self.other.student_profile.id, "price_at_enrollment": "1",
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        enrollment = Enrollment.objects.get(pk=response.data["id"])
        self.assertEqual(enrollment.student, self.student)
        self.assertEqual(enrollment.price_at_enrollment, Decimal("150"))
        self.assertEqual(enrollment.entrance_fee_at_enrollment, Decimal("25"))
        self.assertEqual(set(enrollment.courses.values_list("pk", flat=True)), {item.id for item in self.courses})
        self.assertEqual({course["id"] for course in response.data["courses"]}, {item.id for item in self.courses})
        self.assertEqual(enrollment.status_history.count(), 1)
        self.assertEqual(self.client.post("/courses/api/enrollments/", {"season": self.season.id}).status_code, 400)
        self.assertEqual(Enrollment.objects.count(), 1)
        # Later catalogue edits do not remove courses from the submitted application.
        self.program.formation_links.all().delete()
        self.assertEqual(enrollment.courses.count(), 2)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(f"/courses/api/enrollments/{enrollment.id}/").status_code, 404)

    def test_application_requires_open_available_season(self):
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.post("/courses/api/enrollments/", {"season": self.active.id}).status_code, 400)
        self.season.capacity = 1
        self.season.save()
        Enrollment.objects.create(student=self.other.student_profile, season=self.season,
                                  price_at_enrollment=150, status="ENTRANCE_PAID")
        self.assertEqual(self.client.post("/courses/api/enrollments/", {"season": self.season.id}).status_code, 400)
        self.assertFalse(Enrollment.objects.filter(student=self.student).exists())
        course_application = self.client.post("/courses/api/enrollments/", {"season": self.upcoming.id})
        self.assertEqual(course_application.status_code, 201, course_application.data)
        self.assertEqual([item["id"] for item in course_application.data["courses"]], [self.courses[0].id])

    def test_staff_can_edit_program_summary_categories_and_course_list(self):
        self.client.force_authenticate(self.staff)
        url = "/courses/api/programs/electronics-path/"
        result = self.client.patch(url, {
            "summary": "Updated summary", "summary_ar": "ملخص جديد",
            "category_ids": f"[{self.category.id}]", "formation_ids": f"[{self.courses[1].id}, {self.courses[0].id}]",
        }, format="multipart")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["summary"], "Updated summary")
        self.assertEqual(result.data["summary_ar"], "ملخص جديد")
        self.assertEqual(result.data["categories"][0]["id"], self.category.id)
        self.assertEqual([item["id"] for item in result.data["formations"]], [self.courses[1].id, self.courses[0].id])
        invalid = self.client.patch(url, {"formation_ids": [self.courses[0].id] * 2}, format="json")
        self.assertEqual(invalid.status_code, 400)
        cleared = self.client.patch(url, {"category_ids": "[]", "formation_ids": "[]"}, format="multipart")
        self.assertEqual(cleared.status_code, 200, cleared.data)
        self.assertEqual(cleared.data["categories"], [])
        self.assertEqual(cleared.data["formations"], [])
