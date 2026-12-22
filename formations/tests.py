from datetime import timedelta, time
import json
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase
from django.urls import reverse
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase

from .models import Attendance, Category, Certificate, ClassSession, Enrollment, Formation, Program, ProgramFormation, Season, SeasonGroup, StudentProfile, Tag, Teacher, WishlistEntry
from .certificates import certificate_qr


class SeasonGroupMigrationTests(TransactionTestCase):
    def test_existing_students_classes_and_attendance_keep_their_links(self):
        old_target = [("formations", "0009_program_discovery_and_interest")]
        new_target = [("formations", "0011_preserve_existing_season_groups")]
        executor = MigrationExecutor(connection)
        executor.migrate(old_target)
        try:
            old = executor.loader.project_state(old_target).apps
            User = old.get_model("auth", "User")
            user = User.objects.create(username="migration-learner", first_name="Existing", last_name="Student")
            course = old.get_model("formations", "Formation").objects.create(title="Existing course", slug="migration-course", duration_hours=10, price=100)
            season = old.get_model("formations", "Season").objects.create(
                formation=course, name="Existing season", starts_on=timezone.localdate()-timedelta(days=10),
                ends_on=timezone.localdate(), capacity=10, status="COMPLETED", created_by=user,
            )
            student = old.get_model("formations", "StudentProfile").objects.create(user=user, phone_number="0550199999")
            enrollment = old.get_model("formations", "Enrollment").objects.create(student=student, season=season, price_at_enrollment=100, status="COMPLETED")
            session = old.get_model("formations", "ClassSession").objects.create(season=season, session_number=1, date=season.ends_on)
            record = old.get_model("formations", "Attendance").objects.create(session=session, enrollment=enrollment, marked_by=user)
            executor = MigrationExecutor(connection)
            executor.migrate(new_target)
            new = executor.loader.project_state(new_target).apps
            group = new.get_model("formations", "SeasonGroup").objects.get(season_id=season.pk)
            self.assertEqual(group.status, "COMPLETED")
            self.assertEqual(new.get_model("formations", "Enrollment").objects.get(pk=enrollment.pk).group_id, group.pk)
            self.assertEqual(new.get_model("formations", "ClassSession").objects.get(pk=session.pk).group_id, group.pk)
            preserved = new.get_model("formations", "Attendance").objects.get(pk=record.pk)
            self.assertEqual(preserved.session_id, session.pk)
            self.assertEqual(preserved.enrollment_id, enrollment.pk)
            certificate = new.get_model("formations", "Certificate").objects.get(enrollment_id=enrollment.pk)
            self.assertEqual(certificate.student_name, "Existing Student")
            self.assertEqual(certificate.course_title, "Existing course")
        finally:
            MigrationExecutor(connection).migrate(new_target)


class GroupLearningCertificateTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.staff = User.objects.create_user("group-manager", is_staff=True)
        cls.student = StudentProfile.objects.create(user=User.objects.create_user("group-student", first_name="Ada", last_name="Learner"), phone_number="0550100001")
        cls.other = StudentProfile.objects.create(user=User.objects.create_user("other-group-student"), phone_number="0550100002")
        cls.teacher = Teacher.objects.create(name="Class teacher", email="private-teacher@example.com")
        cls.course = Formation.objects.create(title="Practical robotics", slug="group-robotics", price="100", duration_hours=20, is_published=True)
        cls.today = timezone.localdate()
        cls.season = Season.objects.create(formation=cls.course, name="Winter", starts_on=cls.today-timedelta(days=10), ends_on=cls.today+timedelta(days=30), capacity=10, status="OPEN", created_by=cls.staff)
        cls.a = SeasonGroup.objects.create(season=cls.season, name="Morning", capacity=2, status="ACTIVE")
        cls.b = SeasonGroup.objects.create(season=cls.season, name="Evening", capacity=2, status="ACTIVE")
        cls.enrollment = Enrollment.objects.create(student=cls.student, season=cls.season, group=cls.a, price_at_enrollment=100, status="IN_PROGRESS", internal_notes="PRIVATE STUDENT NOTE")
        cls.other_enrollment = Enrollment.objects.create(student=cls.other, season=cls.season, group=cls.b, price_at_enrollment=100, status="IN_PROGRESS")
        cls.past = ClassSession.objects.create(season=cls.season, group=cls.a, session_number=1, date=cls.today-timedelta(days=1), teacher=cls.teacher, hours="2", is_completed=True, topic="Build a circuit", notes="PRIVATE SESSION NOTE")
        cls.next = ClassSession.objects.create(season=cls.season, group=cls.a, session_number=2, date=cls.today+timedelta(days=1), starts_at=time(10), ends_at=time(12), topic="Sensors", teacher=cls.teacher)
        cls.other_class = ClassSession.objects.create(season=cls.season, group=cls.b, session_number=1, date=cls.today+timedelta(days=1), starts_at=time(8), topic="Other group topic")
        Attendance.objects.create(session=cls.past, enrollment=cls.enrollment, marked_by=cls.staff, status="PRESENT", note="PRIVATE ATTENDANCE NOTE")

    def test_course_season_creation_default_group_and_dates(self):
        self.client.force_authenticate(self.staff)
        payload = {"formation": self.course.pk, "name": "Next season", "starts_on": str(self.today), "ends_on": str(self.today+timedelta(days=30)), "capacity": 15, "status": "OPEN"}
        response = self.client.post("/courses/api/seasons/", payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["groups"][0]["name"], "Group 1")
        self.assertEqual(response.data["groups"][0]["capacity"], 15)
        response = self.client.patch(f"/courses/api/seasons/{self.season.pk}/", {"ends_on": str(self.today)}, format="json")
        self.assertEqual(response.status_code, 400)
        payload["ends_on"] = str(self.today-timedelta(days=1))
        self.assertEqual(self.client.post("/courses/api/seasons/", payload, format="json").status_code, 400)

    def test_parallel_groups_have_independent_numbers_and_rosters(self):
        self.client.force_authenticate(self.staff)
        payload = {"season": self.season.pk, "group": self.b.pk, "session_number": 2, "date": str(self.today), "topic": "Evening class"}
        response = self.client.post("/courses/api/sessions/", payload, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(self.client.post("/courses/api/sessions/", payload, format="json").status_code, 400)
        roster = self.client.get("/courses/api/attendance/roster/", {"session": self.past.pk}).data
        self.assertEqual([row["enrollment_id"] for row in roster], [self.enrollment.pk])
        response = self.client.post("/courses/api/attendance/", {"session": self.past.pk, "enrollment": self.other_enrollment.pk, "status": "PRESENT"}, format="json")
        self.assertEqual(response.status_code, 400)
        shared = ClassSession.objects.create(season=self.season, session_number=1, date=self.today)
        roster = self.client.get("/courses/api/attendance/roster/", {"session": shared.pk}).data
        self.assertEqual({row["enrollment_id"] for row in roster}, {self.enrollment.pk, self.other_enrollment.pk})
        payload["date"] = str(self.season.ends_on+timedelta(days=1))
        payload["session_number"] = 3
        self.assertEqual(self.client.post("/courses/api/sessions/", payload, format="json").status_code, 400)

    def test_named_initial_group_and_additional_groups_expand_season_capacity(self):
        self.client.force_authenticate(self.staff)
        payload = {"formation": self.course.pk, "name": "Small intake", "starts_on": str(self.today),
                   "ends_on": str(self.today + timedelta(days=30)), "capacity": 1, "status": "OPEN",
                   "initial_group_name": "Morning", "initial_group_name_ar": "الصباح"}
        result = self.client.post("/courses/api/seasons/", payload, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        season = Season.objects.get(pk=result.data["id"])
        self.assertEqual(season.groups.count(), 1)
        initial = season.groups.get()
        self.assertEqual((initial.name, initial.name_ar, initial.capacity), ("Morning", "الصباح", 1))
        Enrollment.objects.create(student=self.student, season=season, group=initial, price_at_enrollment=100, status="CONFIRMED")
        result = self.client.post("/courses/api/groups/", {"season": season.pk, "name": "Evening", "capacity": 2}, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        extra = result.data["id"]
        season.refresh_from_db()
        self.assertEqual(season.capacity, 3)
        result = self.client.post("/courses/api/enrollments/", {"student_id": self.other.pk, "season": season.pk, "group": extra}, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(result.data["group"], extra)
        self.assertEqual(self.client.patch(f"/courses/api/groups/{extra}/", {"capacity": 4}, format="json").status_code, 200)
        season.refresh_from_db()
        self.assertEqual(season.capacity, 5)
        self.assertEqual(self.client.patch(f"/courses/api/seasons/{season.pk}/", {"initial_group_name": "Wrong"}, format="json").status_code, 400)
        self.assertEqual(season.groups.count(), 2)
        for capacity in (0, -1):
            payload["capacity"] = capacity
            self.assertEqual(self.client.post("/courses/api/seasons/", payload, format="json").status_code, 400)
        self.assertEqual(Season.objects.filter(name="Small intake").count(), 1)

    def test_review_assigns_pending_application_without_changing_status(self):
        self.client.force_authenticate(self.staff)
        self.other_enrollment.status = "APPLIED"
        self.other_enrollment.group = None
        self.other_enrollment.save()
        endpoint = f"/courses/api/enrollments/{self.other_enrollment.pk}/assign-group/"
        response = self.client.post(endpoint, {"group": self.a.pk}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], "APPLIED")
        self.assertEqual(response.data["group"], self.a.pk)
        self.assertEqual(self.a.enrolled_count, 2)
        self.assertEqual(self.client.post(endpoint, {"group": self.a.pk}, format="json").status_code, 200)
        self.client.force_authenticate(self.other.user)
        self.assertEqual(self.client.post(endpoint, {"group": self.b.pk}, format="json").status_code, 403)

    def test_group_capacity_and_cross_season_assignment_are_enforced(self):
        third = StudentProfile.objects.create(user=get_user_model().objects.create_user("third-group-student"), phone_number="0550100003")
        self.client.force_authenticate(third.user)
        response = self.client.post("/courses/api/enrollments/", {"season": self.season.pk, "group": self.a.pk}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["group"], self.a.pk)
        fourth = StudentProfile.objects.create(user=get_user_model().objects.create_user("fourth-group-student"), phone_number="0550100004")
        self.client.force_authenticate(fourth.user)
        self.assertEqual(self.client.post("/courses/api/enrollments/", {"season": self.season.pk, "group": self.a.pk}, format="json").status_code, 400)
        another = Season.objects.create(formation=self.course, name="Other", starts_on=self.today, ends_on=self.today+timedelta(days=20), capacity=10, status="OPEN", created_by=self.staff)
        foreign = SeasonGroup.objects.create(season=another, name="Foreign", capacity=5)
        self.assertEqual(self.client.post("/courses/api/enrollments/", {"season": self.season.pk, "group": foreign.pk}, format="json").status_code, 400)
        self.client.force_authenticate(self.staff)
        self.assertEqual(self.client.post(f"/courses/api/enrollments/{self.other_enrollment.pk}/assign-group/", {"group": self.a.pk}, format="json").status_code, 400)
        self.assertEqual(self.client.post(f"/courses/api/enrollments/{self.other_enrollment.pk}/assign-group/", {"group": foreign.pk}, format="json").status_code, 404)
        self.assertEqual(self.client.post(f"/courses/api/enrollments/{self.enrollment.pk}/assign-group/", {"group": self.b.pk}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(f"/courses/api/groups/{self.a.pk}/", {"capacity": 1}, format="json").status_code, 400)

    def test_progress_is_private_group_specific_and_includes_shared_classes(self):
        self.client.force_authenticate(self.student.user)
        response = self.client.get(f"/courses/api/enrollments/{self.enrollment.pk}/learning/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["progress_percent"], 50)
        self.assertEqual(response.data["attended_sessions"], 1)
        self.assertEqual(Decimal(response.data["completed_hours"]), 2)
        self.assertEqual(response.data["next_class"]["id"], self.next.pk)
        self.assertNotIn("Other group topic", str(response.data))
        self.assertNotIn("PRIVATE", str(response.data))
        self.assertNotIn(self.teacher.email, str(response.data))
        self.assertEqual(self.client.get(f"/courses/api/enrollments/{self.other_enrollment.pk}/learning/").status_code, 404)
        self.assertEqual(self.client.post(f"/courses/api/enrollments/{self.enrollment.pk}/change-status/", {"status": "COMPLETED"}).status_code, 403)
        self.assertEqual(self.client.post(f"/courses/api/enrollments/{self.enrollment.pk}/issue-certificate/", {}).status_code, 403)
        self.assertEqual(self.client.post("/courses/api/groups/", {"season": self.season.pk, "name": "Blocked", "capacity": 5}).status_code, 403)
        shared = ClassSession.objects.create(season=self.season, session_number=1, date=self.today+timedelta(days=2))
        data = self.client.get(f"/courses/api/enrollments/{self.enrollment.pk}/learning/").data
        self.assertEqual(data["total_sessions"], 3)
        self.assertIn(shared.pk, [row["id"] for row in data["sessions"]])
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(f"/courses/api/enrollments/{self.enrollment.pk}/learning/").status_code, 403)

    def test_completion_issues_one_stable_certificate_and_qr_link(self):
        self.client.force_authenticate(self.staff)
        endpoint = f"/courses/api/enrollments/{self.enrollment.pk}/change-status/"
        self.assertEqual(self.client.post(endpoint, {"status": "COMPLETED"}).status_code, 400)
        self.assertFalse(Certificate.objects.exists())
        self.next.date = self.today
        self.next.hours = Decimal("2")
        self.next.is_completed = True
        self.next.save()
        response = self.client.post(endpoint, {"status": "COMPLETED"})
        self.assertEqual(response.status_code, 200, response.data)
        certificate = Certificate.objects.get(enrollment=self.enrollment)
        url = reverse("formations:certificate", kwargs={"token": certificate.token})
        self.assertTrue(url.startswith("/courses/certificates/"))
        self.assertEqual(response.data["certificate"]["url"], url)
        self.assertEqual(self.client.post(endpoint, {"status": "COMPLETED"}).status_code, 200)
        self.assertEqual(Certificate.objects.count(), 1)
        self.client.force_authenticate(self.student.user)
        progress = self.client.get(f"/courses/api/enrollments/{self.enrollment.pk}/learning/").data
        self.assertEqual(progress["progress_percent"], 100)
        self.assertIsNone(progress["next_class"])
        self.assertEqual(progress["certificate"]["url"], url)
        self.client.force_authenticate(None)
        with patch("formations.certificates.certificate_qr", wraps=certificate_qr) as qr:
            response = self.client.get(url, secure=True)
            self.assertContains(response, "Ada Learner")
            self.assertContains(response, "Practical robotics")
            self.assertNotContains(response, self.student.phone_number)
            self.assertNotContains(response, "PRIVATE")
            qr.assert_called_once_with(f"https://testserver{url}")
        pdf = self.client.get(progress["certificate"]["download_url"], secure=True)
        self.assertEqual(pdf["Content-Type"], "application/pdf")
        self.assertTrue(pdf.content.startswith(b"%PDF-"))
        self.assertTrue(pdf["Content-Disposition"].startswith("attachment;"))
        self.assertIn(f"https://testserver{url}".encode(), pdf.content)
        self.student.user.first_name = "Updated"
        self.student.user.save()
        self.assertContains(self.client.get(url), "Ada Learner")
        self.assertEqual(self.client.get("/courses/certificates/00000000-0000-0000-0000-000000000000/").status_code, 404)

    def test_single_group_auto_assignment_and_closed_groups(self):
        season = Season.objects.create(formation=self.course, name="Single", starts_on=self.today, ends_on=self.today+timedelta(days=10), capacity=10, status="OPEN", created_by=self.staff)
        group = SeasonGroup.objects.create(season=season, name="Only group", capacity=5)
        self.client.force_authenticate(self.student.user)
        response = self.client.post("/courses/api/enrollments/", {"season": season.pk}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["group"], group.pk)
        group.status = "CANCELLED"
        group.save()
        self.client.force_authenticate(self.other.user)
        response = self.client.post("/courses/api/enrollments/", {"season": season.pk, "group": group.pk}, format="json")
        self.assertEqual(response.status_code, 400)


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

    def test_course_editor_persists_kit_teacher_and_clearable_taxonomy(self):
        from stock.models import Block, Product, SubBlock
        product = Product.objects.create(name="Sensor", reference="EDITOR-SENSOR",
            subblock=SubBlock.objects.create(name="Shelf", block=Block.objects.create(name="Lab")))
        teacher = Teacher.objects.create(name="Course teacher")
        tag = Tag.objects.create(name="Practical", slug="practical")
        payload = {
            "title": "Complete course", "title_ar": "دورة كاملة", "slug": "complete-course",
            "description": "Full details", "description_ar": "تفاصيل", "short_description": "Summary",
            "duration_hours": 12, "duration_weeks": "", "price": "150", "entrance_fee": "25",
            "teacher": teacher.pk, "category_ids": json.dumps([self.category.pk]),
            "tag_ids": json.dumps([tag.pk]), "is_published": True,
            "component_items": json.dumps([{"product_id": product.pk, "quantity": 2, "is_optional": False, "note": "Bring two", "note_ar": "اثنان"}]),
        }
        self.client.force_authenticate(self.staff)
        result = self.client.post("/courses/api/catalog/", payload, format="multipart")
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(result.data["teacher"], teacher.pk)
        self.assertEqual(result.data["components"][0]["quantity"], 2)
        self.assertEqual(result.data["components"][0]["note_ar"], "اثنان")
        self.assertIsNone(result.data["duration_weeks"])
        listed = self.client.get("/courses/api/catalog/", {"search": "Complete course"}).data["results"][0]
        self.assertEqual(listed["components"][0]["product"], product.pk)
        url = "/courses/api/catalog/complete-course/"
        # Bad kit rows must roll back all course edits.
        result = self.client.patch(url, {"title": "Should roll back", "component_items": '[{"product_id": 999999, "quantity": 1}]'}, format="multipart")
        self.assertEqual(result.status_code, 400)
        course = Formation.objects.get(slug="complete-course")
        self.assertEqual(course.title, "Complete course")
        self.assertEqual(course.components.get().quantity, 2)
        result = self.client.patch(url, {"title": "Renamed"}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(len(result.data["components"]), 1)
        result = self.client.patch(url, {"teacher": "", "category_ids": "[]", "tag_ids": "[]", "component_items": "[]"}, format="multipart")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertIsNone(result.data["teacher"])
        for field in ("categories", "tags", "components"):
            self.assertEqual(result.data[field], [])
        self.client.force_authenticate(self.user)
        self.assertEqual(self.client.post("/courses/api/catalog/", payload, format="multipart").status_code, 403)


class PaymentProformaTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.staff = User.objects.create_user("proforma-staff", is_staff=True)
        cls.student = StudentProfile.objects.create(
            user=User.objects.create_user("proforma-student", first_name="Lina", last_name="Pay"),
            phone_number="0550111222",
        )
        course = Formation.objects.create(title="Excel basics", slug="proforma-excel", price=500, duration_hours=10)
        cls.season = Season.objects.create(
            formation=course, name="January", starts_on=timezone.localdate(),
            ends_on=timezone.localdate() + timedelta(days=20), capacity=10, status="OPEN", created_by=cls.staff,
        )
        cls.enrollment = Enrollment.objects.create(
            student=cls.student, season=cls.season, price_at_enrollment=500,
            entrance_fee_at_enrollment=50, status="CONFIRMED",
        )
        from .models import Payment
        cls.payment = Payment.objects.create(
            enrollment=cls.enrollment, amount=200, kind=Payment.Kind.PAYMENT,
            method=Payment.Method.CASH, reference="CASH-01", received_by=cls.staff,
        )

    def test_proforma_html_has_download_and_print_ui(self):
        url = f"/courses/payments/{self.payment.pk}/proforma/"
        self.assertEqual(self.client.get(url).status_code, 302)
        self.client.force_login(self.staff)
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "private, no-store")
        self.assertContains(response, "Lina Pay")
        self.assertContains(response, "Excel basics")
        self.assertContains(response, f"/courses/payments/{self.payment.pk}/proforma/pdf/")
        self.assertContains(response, "Download PDF")
        self.assertContains(response, "window.print()")

    def test_proforma_pdf_generated_on_the_fly(self):
        url = f"/courses/payments/{self.payment.pk}/proforma/pdf/"
        self.assertEqual(self.client.get(url).status_code, 302)
        self.client.force_login(self.staff)
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/pdf")
        self.assertEqual(response["Content-Disposition"], f'attachment; filename="Learn-Me-receipt-{self.payment.pk}.pdf"')
        self.assertEqual(response["Cache-Control"], "private, no-store")
        self.assertTrue(response.content.startswith(b"%PDF-"))
        self.assertGreater(len(response.content), 1000)

    def test_payment_serializer_exposes_pdf_url(self):
        self.client.force_authenticate(self.staff)
        response = self.client.get("/courses/api/payments/")
        self.assertEqual(response.status_code, 200)
        row = response.data["results"][0]
        self.assertEqual(row["proforma_url"], f"/courses/payments/{self.payment.pk}/proforma/")
        self.assertEqual(row["proforma_pdf_url"], f"/courses/payments/{self.payment.pk}/proforma/pdf/")
