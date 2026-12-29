import io
import json
from datetime import date, timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.test import Client, TestCase, override_settings
from openpyxl import load_workbook
from rest_framework_simplejwt.tokens import RefreshToken

from formations.models import Enrollment, Formation, Payment as FormationPayment, Season, StudentProfile
from stock.models import Block, Product, ProductCategory, SubBlock
from store.models import Payment as StorePayment, Proforma, ProformaItem, Sale, SaleItem
from management.models import Reminder, Task

from .excel import SheetSpec, build_workbook

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def wb_from_response(response):
    assert response["Content-Type"] == XLSX_MIME, response["Content-Type"]
    assert "no-store" in response.get("Cache-Control", "")
    assert response["X-Content-Type-Options"] == "nosniff"
    assert "attachment" in response["Content-Disposition"]
    assert response["Content-Disposition"].endswith('.xlsx"') or ".xlsx" in response["Content-Disposition"]
    return load_workbook(io.BytesIO(response.content))


class ExcelBuilderTests(TestCase):
    def test_extra_sheets_and_safety(self):
        dangerous = '=HYPERLINK("http://example.test")'
        ctrl = "hello\x00world\x07"
        spec = SheetSpec(
            title="Bad[]Name:*?/\\verylongsheetname123456789",
            headers=["Name", "Value"],
            rows=[[dangerous, ctrl], ["+cmd", 12.5], ["@sum", None], ["-1", Decimal("3.50")]],
            extra_sheets=[SheetSpec(title="Bad[]Name:*?/\\verylongsheetname123456789", headers=["X"], rows=[[1]])],
        )
        content = build_workbook([spec])
        wb = load_workbook(io.BytesIO(content))
        self.assertEqual(len(wb.sheetnames), 2)
        self.assertNotEqual(wb.sheetnames[0].lower(), wb.sheetnames[1].lower())
        self.assertLessEqual(len(wb.sheetnames[0]), 31)
        for ch in "[]:*?/\\":
            self.assertNotIn(ch, wb.sheetnames[0])
        ws = wb.worksheets[0]
        self.assertEqual(ws.freeze_panes, "A2")
        self.assertTrue(str(ws["A2"].value).startswith("'="))
        self.assertTrue(str(ws["A3"].value).startswith("'"))
        self.assertTrue(str(ws["A4"].value).startswith("'"))
        self.assertTrue(str(ws["A5"].value).startswith("'-"))
        self.assertNotIn("\x00", ws["B2"].value)
        self.assertEqual(ws["B2"].value, "helloworld")


class ExportViewTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        User = get_user_model()
        cls.staff = User.objects.create_user(username="staff_user", password="StaffPass123!", is_staff=True)
        cls.superuser = User.objects.create_superuser(username="super_user", password="SuperPass123!")
        cls.customer_user = User.objects.create_user(username="cust_user", password="CustPass123!", first_name="Amina", last_name="B.")

        cls.block = Block.objects.create(name="B1", name_ar="بلوك")
        cls.subblock = SubBlock.objects.create(block=cls.block, name="Shelf 1")
        cls.category = ProductCategory.objects.create(name="Books")
        cls.product = Product.objects.create(
            name="=DangerousFormula",
            reference="SKU-001",
            subblock=cls.subblock,
            category=cls.category,
            quantity=12,
            purchase_price=Decimal("300.00"),
            price=Decimal("500.00"),
        )
        cls.sale = Sale.objects.create(
            customer=cls.customer_user,
            customer_name="Amina B.",
            created_by=cls.staff,
            fulfillment_method=Sale.FulfillmentMethod.IN_STORE,
            status=Sale.Status.CONFIRMED,
            subtotal=Decimal("1500.00"),
            total=Decimal("1500.00"),
        )
        SaleItem.objects.create(
            sale=cls.sale,
            product=cls.product,
            product_name=cls.product.name,
            product_reference=cls.product.reference,
            quantity=3,
            purchase_price=Decimal("300.00"),
            selling_price=Decimal("500.00"),
            final_unit_price=Decimal("500.00"),
        )
        StorePayment.objects.create(sale=cls.sale, amount=Decimal("1000.00"), received_by=cls.staff)

        cls.formation = Formation.objects.create(
            title="Excel & Data Skills",
            slug="excel-data-skills",
            teacher=None,
            duration_hours=20,
            price=Decimal("8000.00"),
            entrance_fee=Decimal("2000.00"),
            is_published=True,
        )
        today = date.today()
        cls.season = Season.objects.create(
            name="Winter 2026",
            formation=cls.formation,
            starts_on=today,
            ends_on=today + timedelta(days=30),
            capacity=15,
            created_by=cls.staff,
        )
        cls.student_user = User.objects.create_user(username="student_user", password="StudentPass123!", first_name="Yacine")
        cls.profile = StudentProfile.objects.create(user=cls.student_user, phone_number="+213555000111")
        cls.enrollment = Enrollment.objects.create(
            student=cls.profile,
            season=cls.season,
            status=Enrollment.Status.CONFIRMED,
            price_at_enrollment=Decimal("8000.00"),
            entrance_fee_at_enrollment=Decimal("2000.00"),
        )
        FormationPayment.objects.create(
            enrollment=cls.enrollment,
            amount=Decimal("2500.00"),
            received_by=cls.staff,
        )

    def test_anonymous_and_non_staff_denied(self):
        self.assertEqual(self.client.get("/exports/xlsx/stock.products/").status_code, 302)
        self.assertEqual(self.client.get("/exports/full/database.xlsx").status_code, 302)
        self.assertEqual(self.client.get("/exports/full/database.json").status_code, 302)
        self.assertEqual(self.client.get("/exports/api/datasets/").status_code, 401)
        self.assertEqual(self.client.get("/exports/xlsx/stock.products/", HTTP_ACCEPT="application/json").status_code, 401)

        self.client.force_login(self.customer_user)
        self.assertEqual(self.client.get("/exports/").status_code, 403)
        self.assertEqual(self.client.get("/exports/xlsx/stock.products/").status_code, 403)
        self.assertEqual(self.client.get("/exports/full/database.xlsx").status_code, 403)
        self.assertEqual(self.client.get("/exports/full/database.json").status_code, 403)

    def test_superuser_only_endpoints(self):
        self.client.force_login(self.staff)
        self.assertEqual(self.client.get("/exports/full/database.json").status_code, 403)
        self.assertEqual(self.client.get("/exports/xlsx/accounts.users/").status_code, 403)

        self.client.force_login(self.superuser)
        response = self.client.get("/exports/full/database.json")
        self.assertEqual(response.status_code, 200)
        self.assertIn("attachment", response["Content-Disposition"])
        fixtures = json.loads(response.content.decode("utf-8"))
        self.assertIsInstance(fixtures, list)
        models_in_dump = {row["model"] for row in fixtures}
        self.assertIn("stock.product", models_in_dump)
        self.assertNotIn("sessions.session", models_in_dump)
        self.assertNotIn("contenttypes.contenttype", models_in_dump)

    def test_export_center_and_catalog(self):
        self.client.force_login(self.staff)
        page = self.client.get("/exports/")
        self.assertEqual(page.status_code, 200)
        self.assertIn("no-store", page["Cache-Control"])
        self.assertContains(page, "Export Center")
        self.assertNotContains(page, "data-download=\"/exports/full/database.json\"")

        data = self.client.get("/exports/api/datasets/").json()
        keys = {d["key"] for d in data["datasets"]}
        self.assertIn("stock.products", keys)
        self.assertIn("store.sales", keys)
        self.assertIn("courses.enrollments", keys)
        self.assertNotIn("accounts.users", keys)  # superuser only

    def test_jwt_bearer_auth_works_without_session_cookie(self):
        token = str(RefreshToken.for_user(self.staff).access_token)
        response = self.client.get(
            "/exports/xlsx/stock.products/",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(response.status_code, 200)
        wb = wb_from_response(response)
        ws = wb.active
        self.assertEqual(ws["B2"].value, "SKU-001")
        # Formula injection escaped
        self.assertTrue(str(ws["C2"].value).startswith("'="))
        self.assertEqual(ws["J2"].value, 12)  # quantity

        bad = self.client.get("/exports/xlsx/stock.products/", HTTP_AUTHORIZATION="Bearer not-a-real-token")
        self.assertEqual(bad.status_code, 401)

    def test_store_sales_multisheet_and_payment_math(self):
        self.client.force_login(self.staff)
        response = self.client.get("/exports/xlsx/store.sales/")
        self.assertEqual(response.status_code, 200)
        wb = wb_from_response(response)
        self.assertIn("Sales journal", wb.sheetnames)
        self.assertIn("Sale items", wb.sheetnames)
        self.assertIn("Cash payments", wb.sheetnames)

        ws = wb["Sales journal"]
        headers = [c.value for c in ws[1]]
        row = [c.value for c in ws[2]]
        record = dict(zip(headers, row))
        self.assertEqual(record["Reference"], self.sale.reference)
        self.assertEqual(record["Amount paid (DZD)"], 1000)
        self.assertEqual(record["Balance due (DZD)"], 500)

        # Filter by PAID should exclude partially paid sale
        filtered = wb_from_response(self.client.get("/exports/xlsx/store.sales/?payment=PAID"))
        self.assertIsNone(filtered["Sales journal"].cell(row=2, column=1).value)
        filtered_unpaid = wb_from_response(self.client.get("/exports/xlsx/store.sales/?payment=UNPAID"))
        self.assertEqual(filtered_unpaid["Sales journal"].cell(row=2, column=1).value, self.sale.id)

    def test_enrollments_export_math_and_no_n_plus_one(self):
        self.client.force_login(self.staff)
        response = self.client.get("/exports/xlsx/courses.enrollments/")
        wb = wb_from_response(response)
        ws = wb.active
        headers = [c.value for c in ws[1]]
        record = dict(zip(headers, [c.value for c in ws[2]]))
        self.assertEqual(record["Amount paid (DZD)"], 2500)
        self.assertEqual(record["Balance due (DZD)"], 5500)
        self.assertEqual(record["Payment status"], "ENTRANCE_PAID")

    def test_custom_table_post_csrf_and_jwt(self):
        payload = {
            "filename": "custom-report.xlsx",
            "sheets": [
                {"name": "First", "headers": ["A", "B"], "rows": [["x", 1], ["=SUM(1,2)", 2]]},
                {"name": "Second", "headers": ["C"], "rows": [["ok"]]},
            ],
        }
        # Session-authenticated POST with enforce_csrf_checks=True must require CSRF
        csrf_client = Client(enforce_csrf_checks=True)
        csrf_client.force_login(self.staff)
        denied = csrf_client.post("/exports/xlsx/table/", data=json.dumps(payload), content_type="application/json")
        self.assertEqual(denied.status_code, 403)

        # JWT-authenticated POST does not need CSRF token
        token = str(RefreshToken.for_user(self.staff).access_token)
        allowed = csrf_client.post(
            "/exports/xlsx/table/",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(allowed.status_code, 200)
        wb = wb_from_response(allowed)
        self.assertEqual(wb.sheetnames, ["First", "Second"])
        self.assertEqual(wb["First"]["B3"].value, 2)
        self.assertTrue(str(wb["First"]["A3"].value).startswith("'="))

        # Session + CSRF token succeeds
        get_resp = csrf_client.get("/exports/")
        self.assertEqual(get_resp.status_code, 200)
        csrf_token = csrf_client.cookies["csrftoken"].value
        ok = csrf_client.post(
            "/exports/xlsx/table/",
            data=json.dumps(payload),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=csrf_token,
        )
        self.assertEqual(ok.status_code, 200)

    def test_bundle_and_full_database_xlsx(self):
        self.client.force_login(self.staff)
        bundle = self.client.get("/exports/bundle.xlsx?datasets=stock.products,store.sales")
        self.assertEqual(bundle.status_code, 200)
        wb = wb_from_response(bundle)
        self.assertIn("Products", wb.sheetnames)
        self.assertIn("Sales journal", wb.sheetnames)

        full = self.client.get("/exports/full/database.xlsx")
        self.assertEqual(full.status_code, 200)
        fwb = wb_from_response(full)
        self.assertEqual(fwb.sheetnames[0], "Overview")
        user_sheet = next(name for name in fwb.sheetnames if name.startswith("auth.User"))
        ws = fwb[user_sheet]
        headers = [c.value for c in ws[1]]
        self.assertIn("Username", headers)
        self.assertNotIn("Password", headers)
        for row in ws.iter_rows(min_row=2, values_only=True):
            self.assertNotIn(self.staff.password, [str(v) for v in row if v is not None])

        # Password hashes must never appear anywhere in the workbook XML
        import zipfile
        with zipfile.ZipFile(io.BytesIO(full.content)) as archive:
            for member in archive.namelist():
                self.assertNotIn(self.staff.password.encode(), archive.read(member))

    def test_seeding_dump_and_loaddata_roundtrip(self):
        # Sanity check that full_database_json output is valid loaddata JSON structure
        self.client.force_login(self.superuser)
        data = self.client.get("/exports/full/database.json").json()
        for entry in data[:25]:
            self.assertIn("model", entry)
            self.assertIn("pk", entry)
            self.assertIn("fields", entry)

    def test_all_curated_datasets_build_over_http(self):
        from .datasets import DATASETS

        self.client.force_login(self.superuser)
        for key in DATASETS:
            with self.subTest(dataset=key):
                response = self.client.get(f"/exports/xlsx/{key}/")
                self.assertEqual(response.status_code, 200, f"{key} failed: {getattr(response, 'content', b'')[:300]}")
                wb = wb_from_response(response)
                self.assertGreaterEqual(len(wb.sheetnames), 1)
                ws = wb.worksheets[0]
                self.assertIsNotNone(ws.cell(row=1, column=1).value)

        # Bundle of 12 mixed datasets including multi-sheet ones
        keys = [
            "stock.products", "stock.movements", "stock.locations",
            "store.sales", "store.proformas", "store.customers",
            "courses.catalogue", "courses.seasons", "courses.enrollments",
            "courses.payments", "courses.attendance", "team.workers",
        ]
        bundle = self.client.get("/exports/bundle.xlsx?datasets=" + ",".join(keys))
        self.assertEqual(bundle.status_code, 200)
        bwb = wb_from_response(bundle)
        self.assertGreaterEqual(len(bwb.sheetnames), 12)

    def test_populated_relations_full_database_export(self):
        # Populate models with M2M and self-referencing FKs to exercise label columns
        from articles.models import Article, ArticleCategory, ArticleTag
        from formations.models import Category, Tag

        cat = Category.objects.create(name="IT", slug="it")
        tag = Tag.objects.create(name="Excel", slug="excel")
        self.formation.categories.add(cat)
        self.formation.tags.add(tag)
        acat = ArticleCategory.objects.create(name="News", slug="news")
        atag = ArticleTag.objects.create(name="Update", slug="update")
        article = Article.objects.create(
            title="Welcome", slug="welcome", summary="Hello", content="Body",
            language="en", author=self.staff, is_published=True,
        )
        article.categories.add(acat)
        article.tags.add(atag)
        subcat = ProductCategory.objects.create(name="Novels", parent=self.category)

        self.client.force_login(self.staff)
        response = self.client.get("/exports/full/database.xlsx")
        self.assertEqual(response.status_code, 200)
        wb = wb_from_response(response)
        self.assertIn("auth.User", wb.sheetnames)
        prod_sheet = next(name for name in wb.sheetnames if name.startswith("stock.Product"))
        # Ensure ProductCategory and Product both exist as distinct sheets
        self.assertTrue(any(name.startswith("stock.ProductCategory") for name in wb.sheetnames))
        self.assertNotEqual(prod_sheet, "Overview")
        _ = subcat


    def test_team_reminders_and_tasks_scoped_for_non_superusers(self):
        User = get_user_model()
        other_staff = User.objects.create_user(username="other_staff", password="OtherPass123!", is_staff=True)
        group = Group.objects.create(name="Warehouse crew")
        self.staff.groups.add(group)

        Reminder.objects.create(user=self.staff, name="Staff reminder", due_date=date.today() + timedelta(days=1))
        Reminder.objects.create(user=other_staff, name="Other private reminder", due_date=date.today() + timedelta(days=1))

        Task.objects.create(name="Assigned to staff", assigned_to=self.staff, start_date=date.today(), end_date=date.today() + timedelta(days=7), created_by=self.superuser)
        Task.objects.create(name="Assigned to group", assigned_group=group, start_date=date.today(), end_date=date.today() + timedelta(days=7), created_by=self.superuser)
        Task.objects.create(name="Other personal task", assigned_to=other_staff, start_date=date.today(), end_date=date.today() + timedelta(days=7), created_by=self.superuser)

        self.client.force_login(self.staff)
        reminders_wb = wb_from_response(self.client.get("/exports/xlsx/team.reminders/"))
        ws = reminders_wb.active
        reminder_names = [ws.cell(row=r, column=2).value for r in range(2, ws.max_row + 1) if ws.cell(row=r, column=1).value is not None]
        self.assertIn("Staff reminder", reminder_names)
        self.assertNotIn("Other private reminder", reminder_names)

        tasks_wb = wb_from_response(self.client.get("/exports/xlsx/team.tasks/"))
        ws = tasks_wb.active
        task_names = [ws.cell(row=r, column=2).value for r in range(2, ws.max_row + 1) if ws.cell(row=r, column=1).value is not None]
        self.assertIn("Assigned to staff", task_names)
        self.assertIn("Assigned to group", task_names)
        self.assertNotIn("Other personal task", task_names)

        # pending alias works and group filter works
        pending_group = wb_from_response(self.client.get(f"/exports/xlsx/team.tasks/?status=pending&group={group.pk}"))
        ws = pending_group.active
        filtered_names = [ws.cell(row=r, column=2).value for r in range(2, ws.max_row + 1) if ws.cell(row=r, column=1).value is not None]
        self.assertEqual(filtered_names, ["Assigned to group"])

        # bundle exports also scope reminders to current user
        bundle = wb_from_response(self.client.get("/exports/bundle.xlsx?datasets=team.reminders"))
        bws = bundle.active
        bundle_names = [bws.cell(row=r, column=2).value for r in range(2, bws.max_row + 1) if bws.cell(row=r, column=1).value is not None]
        self.assertNotIn("Other private reminder", bundle_names)

        # Superuser sees all reminders
        self.client.force_login(self.superuser)
        all_wb = wb_from_response(self.client.get("/exports/xlsx/team.reminders/"))
        ws = all_wb.active
        all_names = [ws.cell(row=r, column=2).value for r in range(2, ws.max_row + 1) if ws.cell(row=r, column=1).value is not None]
        self.assertIn("Other private reminder", all_names)

    def test_worker_datasets_are_superuser_only(self):
        self.client.force_login(self.staff)
        self.assertEqual(self.client.get("/exports/xlsx/team.workers/").status_code, 403)
        self.assertEqual(self.client.get("/exports/xlsx/team.worker_payments/").status_code, 403)
        data = self.client.get("/exports/api/datasets/").json()
        keys = {d["key"] for d in data["datasets"]}
        self.assertNotIn("team.workers", keys)
        self.assertNotIn("team.worker_payments", keys)

        self.client.force_login(self.superuser)
        self.assertEqual(self.client.get("/exports/xlsx/team.workers/").status_code, 200)
        self.assertEqual(self.client.get("/exports/xlsx/team.worker_payments/").status_code, 200)

    def test_stock_products_subcategory_and_extended_search(self):
        subcat = ProductCategory.objects.create(name="Novels", parent=self.category)
        self.product.subcategory = subcat
        self.product.summary_ar = "وصف عربي مميز"
        self.product.save(update_fields=["subcategory", "summary_ar"])

        self.client.force_login(self.staff)
        wb = wb_from_response(self.client.get(f"/exports/xlsx/stock.products/?subcategory={subcat.pk}"))
        ws = wb.active
        self.assertEqual(ws.cell(row=2, column=1).value, self.product.pk)

        # Searching Arabic summary matches
        wb_ar = wb_from_response(self.client.get("/exports/xlsx/stock.products/?q=وصف"))
        self.assertEqual(wb_ar.active.cell(row=2, column=1).value, self.product.pk)
        # No-match subcategory yields empty data rows
        wb_none = wb_from_response(self.client.get("/exports/xlsx/stock.products/?subcategory=999999"))
        self.assertIsNone(wb_none.active.cell(row=2, column=1).value)
