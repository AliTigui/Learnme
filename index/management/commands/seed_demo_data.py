"""Populate a development/staging database with realistic sample content.

Records are looked up by reserved demo keys. Re-runs fill missing scenarios and
normalise selected demo workflow fields, while retaining passwords, stock ledger
changes, product prices and document tokens. ``--reset`` rebuilds the demo set;
``--clear`` removes it. Shared records with outside references are retained.
"""

import os
from datetime import time as dt_time
from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.contrib.sessions.models import Session
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q, ProtectedError
from django.utils import timezone

from index.models import AccountDetails
from articles.models import Article, ArticleCategory, ArticleTag
from formations.models import (
    Attendance,
    Category as FormationCategory,
    ClassSession,
    Certificate,
    Enrollment,
    EnrollmentStatusHistory,
    Formation,
    FormationComponent,
    Payment as FormationPayment,
    Program,
    ProgramFormation,
    Season,
    SeasonGroup,
    StudentProfile,
    Tag as FormationTag,
    Teacher,
    WishlistEntry,
)
from management.models import Reminder, Task
from stock.models import Block, Product, ProductCategory, Stock_Update, SubBlock
from store.models import (
    Cart,
    CartItem,
    CustomerAddress,
    CustomerContact,
    CustomerProfile,
    Delivery,
    Payment as StorePayment,
    Proforma,
    ProformaItem,
    Sale,
    SaleItem,
    Wishlist,
    WishlistItem,
    ProductPriceHistory,
)

DEMO_ADMIN = "demo_admin"
DEMO_STAFF = "demo_staff"
DEMO_STAFF_OTHER = "demo_staff_other"
DEMO_EMPTY = "demo_new"
DEMO_STUDENTS = ["demo_student_1", "demo_student_2", "demo_student_3"]
DEMO_CUSTOMERS = ["demo_customer_1", "demo_customer_2"]
DEMO_LEARNERS = [*DEMO_STUDENTS, DEMO_EMPTY]
DEMO_STORE_USERS = [*DEMO_CUSTOMERS, DEMO_STUDENTS[0], DEMO_EMPTY]
DEMO_USERNAMES = [DEMO_ADMIN, DEMO_STAFF, DEMO_STAFF_OTHER, *DEMO_LEARNERS, *DEMO_CUSTOMERS]

DEMO_GROUP_NAMES = ["Demo Teaching Team", "Demo Shop Team"]

DEMO_ARTICLE_CATEGORY_NAMES = ["Buying guides", "Workshop notes"]
DEMO_ARTICLE_TAG_NAMES = ["Arduino", "Soldering", "Robotics", "Beginner", "Safety"]
DEMO_ARTICLE_SLUGS = [
    "choosing-your-first-soldering-iron",
    "five-arduino-projects-for-beginners",
    "inside-the-learn-me-electronics-workshop",
    "preparing-for-the-new-school-season",
    "دليل-اللحام-للمبتدئين",
    "scheduled-workshop-open-day",
]

DEMO_BLOCK_NAMES = ["Electronics", "Tools & Consumables"]
DEMO_SUBBLOCKS = {
    "Electronics": ["Microcontrollers", "Sensors", "Prototyping"],
    "Tools & Consumables": ["Soldering", "Measurement"],
}
DEMO_PRODUCT_REFS = [
    "DEMO-ARD-UNO",
    "DEMO-SEN-DHT22",
    "DEMO-ESP32",
    "DEMO-SOL-60W",
    "DEMO-MUL-001",
    "DEMO-JMP-WIRE",
    "DEMO-BRD-830",
    "DEMO-LED-KIT",
    "DEMO-LOWSTOCK",
    "DEMO-OUTSTOCK",
    "DEMO-PRICE-CHECK",
]
DEMO_GUEST_KEYS = ["demo-guest-shared-list"]
DEMO_PRODUCT_CATEGORIES = {
    "Development boards": "لوحات التطوير",
    "Sensors & modules": "الحساسات والوحدات",
    "Tools": "الأدوات",
    "Measurement": "القياس",
    "Prototyping supplies": "مستلزمات النماذج الأولية",
    "Learning kits": "حقائب التعلم",
}
DEMO_PRODUCT_CATEGORY_PARENTS = {
    "Development boards": "Electronics",
    "Sensors & modules": "Electronics",
    "Tools": "Tools & equipment",
    "Measurement": "Tools & equipment",
    "Prototyping supplies": "Learning & prototyping",
    "Learning kits": "Learning & prototyping",
}
DEMO_PRODUCT_PARENT_CATEGORY_NAMES = {
    "Electronics": "الإلكترونيات",
    "Tools & equipment": "الأدوات والمعدات",
    "Learning & prototyping": "التعلم والنماذج الأولية",
}
DEMO_SALE_MARKER = "Demo seed"
DEMO_PROFORMA_MARKER = "Demo seed"

DEMO_FORMATION_CATEGORY_NAMES = ["Electronics", "Programming"]
DEMO_FORMATION_TAG_NAMES = ["Beginner", "Hands-on", "Robotics"]
DEMO_PROGRAM_SLUGS = [
    "electronics-technician-starter",
    "smart-home-installer",
    "robotics-foundations",
]
DEMO_FORMATION_SLUGS = [
    "electronics-basics",
    "arduino-and-sensors",
    "soldering-and-repair",
    "robotics-projects",
]
DEMO_TEACHER_NAMES = ["Yacine Haddad", "Nadia Cherif"]
DEMO_SEASON_NAMES = [
    "Demo · Electronics Basics · Next intake",
    "Demo · Technician Program · Next intake",
    "Demo · Arduino & Sensors · Current class",
    "Demo · Electronics Basics · Completed class",
    "Demo · Soldering & Repair · Draft intake",
    "Demo · Smart Home Installer · Next intake",
    "Demo · Soldering & Repair · Online self-paced",
    "Demo · Electronics Basics · Cancelled intake",
]
DEMO_TASK_NAMES = [
    "Demo · Restock sensors",
    "Demo · Prepare Arduino classroom",
    "Demo · Publish next intake",
    "Demo · Follow up overdue quotation",
    "Demo · Pack shipped order",
    "Demo · Archived workshop setup",
    "Demo · Supplier price review (group)",
    "Demo · Second staff private task",
]
DEMO_REMINDER_NAMES = [
    "Demo · Call pending applicants",
    "Demo · Review supplier prices",
    "Demo · Archived supplier call",
    "Demo · Check returned parcel",
    "Demo · Second staff private reminder",
]


class Command(BaseCommand):
    help = (
        "Create idempotent sample data for every app (articles, stock, store, "
        "formations, management) so the interface can be previewed."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--reset",
            action="store_true",
            help="Delete only this command's demo records, then recreate them.",
        )
        parser.add_argument(
            "--clear",
            action="store_true",
            help="Delete only this command's demo records and stop.",
        )
        parser.add_argument(
            "--password",
            default=None,
            help="Password for the demo accounts (default: DEMO_PASSWORD or demo12345).",
        )

    def handle(self, *args, **options):
        if options["reset"] and options["clear"]:
            raise CommandError("Use either --reset or --clear, not both.")
        self.password = (
            options.get("password")
            or os.environ.get("DEMO_PASSWORD")
            or "demo12345"
        )
        self.created = 0
        self.skipped = 0
        self.guest_wishlist_token = ""

        if options["reset"] or options["clear"]:
            self.stdout.write("Removing existing demo data...")
            with transaction.atomic():
                self._reset_demo_data()

        if options["clear"]:
            self.stdout.write(
                self.style.SUCCESS("Demo data cleared. No records were recreated.")
            )
            return

        with transaction.atomic():
            self._seed()

        self.stdout.write("")
        self.stdout.write(
            self.style.SUCCESS(
                f"Demo data ready: {self.created} records created, "
                f"{self.skipped} existing records reused."
            )
        )
        self.stdout.write(
            f"Demo sign-in for accounts created by this run: "
            f"{DEMO_STAFF} / {self.password} (staff) · "
            f"{DEMO_ADMIN} / {self.password} (superuser). "
            "Existing accounts keep their current password."
        )
        if self.guest_wishlist_token:
            self.stdout.write(
                "Shareable guest wishlist: "
                f"/store/wishlist/{self.guest_wishlist_token}/"
            )
        self.stdout.write("Profile: /account/ — demo_student_1 has learning + shopping; "
                          "demo_customer_1 has shopping only; demo_new starts empty.")
        self.stdout.write(f"Other test accounts: {', '.join(DEMO_USERNAMES)}")
        self.stdout.write("Courses: /courses/program/electronics-technician-starter/, "
                          "/courses/formation/electronics-basics/")
        product = Product.objects.get(reference="DEMO-ARD-UNO")
        self.stdout.write(f"Product: /store/product/{product.pk}/")
        from formations.learning import certificate_data
        from store.invoices import proforma_path, invoice_path
        for certificate in Certificate.objects.filter(enrollment__student__user__username=DEMO_STUDENTS[0]):
            self.stdout.write(f"Certificate: {certificate_data(certificate)['url']}")
        for quote in Proforma.objects.filter(note__in=[
            f"{DEMO_PROFORMA_MARKER} · price-valid", f"{DEMO_PROFORMA_MARKER} · price-invalid",
            f"{DEMO_PROFORMA_MARKER} · approved-discount",
        ]).prefetch_related("items__product"):
            self.stdout.write(f"Quotation ({quote.validity_status}): {proforma_path(quote)}")
        sale = Sale.objects.filter(customer__username=DEMO_STUDENTS[0], internal_note__startswith=DEMO_SALE_MARKER).first()
        if sale:
            self.stdout.write(f"Invoice: {invoice_path(sale)}")
        if self.password == "demo12345":
            self.stdout.write(
                self.style.WARNING(
                    "The demo password is the default one. Pass --password or set "
                    "DEMO_PASSWORD if this database is not a throwaway demo."
                )
            )

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _first_or_create(self, model, lookup, defaults=None):
        obj = model.objects.filter(**lookup).first()
        if obj is not None:
            self.skipped += 1
            return obj, False
        obj = model.objects.create(**lookup, **(defaults or {}))
        self.created += 1
        return obj, True

    def _ensure_user(
        self, username, *, staff=False, superuser=False, email="",
        first_name="", last_name="",
    ):
        User = get_user_model()
        user = User.objects.filter(username=username).first()
        if user is not None:
            self.skipped += 1
            return user
        if superuser:
            user = User.objects.create_superuser(
                username=username,
                email=email,
                password=self.password,
                first_name=first_name,
                last_name=last_name,
            )
        else:
            user = User.objects.create_user(
                username=username,
                email=email,
                password=self.password,
                first_name=first_name,
                last_name=last_name,
            )
            if staff:
                user.is_staff = True
                user.save(update_fields=["is_staff"])
        self.created += 1
        return user

    def _ensure_field(self, obj, **fields):
        """Fill blank fields on existing rows (new features added after seeding)."""
        changed = []
        for name, value in fields.items():
            current = getattr(obj, name)
            if current in ("", None) and value not in ("", None):
                setattr(obj, name, value)
                changed.append(name)
        if changed:
            obj.save(update_fields=changed)

    def _set_field(self, obj, **fields):
        """Normalise a demo-owned record so a re-run restores its intended state."""
        changed = []
        for name, value in fields.items():
            if getattr(obj, name) != value:
                setattr(obj, name, value)
                changed.append(name)
        if changed:
            obj.save(update_fields=changed)

    def _safe_delete(self, queryset, label):
        try:
            deleted, _ = queryset.delete()
        except ProtectedError as exc:
            self.stderr.write(
                f"  kept {label}: still referenced by {len(exc.protected_objects)} "
                "record(s) outside the demo set."
            )
            return
        if deleted:
            self.stdout.write(f"  removed {deleted} {label}")

    # ------------------------------------------------------------------
    # Teardown (only demo-owned records)
    # ------------------------------------------------------------------

    def _reset_demo_data(self):
        # Learning records, deepest first.
        demo_enrollments = Enrollment.objects.filter(
            season__name__in=DEMO_SEASON_NAMES, student__user__username__in=DEMO_LEARNERS,
        )
        self._safe_delete(Certificate.objects.filter(enrollment__in=demo_enrollments), "certificates")
        self._safe_delete(
            Attendance.objects.filter(enrollment__in=demo_enrollments),
            "formation attendance records",
        )
        self._safe_delete(
            ClassSession.objects.filter(season__name__in=DEMO_SEASON_NAMES).exclude(
                attendance_records__enrollment__student__user__username__isnull=False,
            ),
            "class sessions",
        )
        self._safe_delete(
            FormationPayment.objects.filter(enrollment__in=demo_enrollments),
            "formation payments",
        )
        self._safe_delete(
            EnrollmentStatusHistory.objects.filter(enrollment__in=demo_enrollments),
            "enrollment history",
        )
        self._safe_delete(
            WishlistEntry.objects.filter(student__user__username__in=DEMO_LEARNERS),
            "formation wishlist entries",
        )
        self._safe_delete(
            demo_enrollments,
            "enrollments",
        )
        self._safe_delete(
            Season.objects.filter(name__in=DEMO_SEASON_NAMES),
            "seasons",
        )
        self._safe_delete(
            FormationComponent.objects.filter(formation__slug__in=DEMO_FORMATION_SLUGS),
            "formation components",
        )
        self._safe_delete(
            ProgramFormation.objects.filter(
                Q(formation__slug__in=DEMO_FORMATION_SLUGS)
                | Q(program__slug__in=DEMO_PROGRAM_SLUGS)
            ),
            "program/formation links",
        )
        self._safe_delete(
            Formation.objects.filter(slug__in=DEMO_FORMATION_SLUGS),
            "formations",
        )
        self._safe_delete(
            Program.objects.filter(slug__in=DEMO_PROGRAM_SLUGS),
            "programs",
        )
        self._safe_delete(
            Teacher.objects.filter(name__in=DEMO_TEACHER_NAMES),
            "teachers",
        )

        # Store records.
        self._safe_delete(
            StorePayment.objects.filter(sale__internal_note__startswith=DEMO_SALE_MARKER),
            "store payments",
        )
        self._safe_delete(
            Delivery.objects.filter(sale__internal_note__startswith=DEMO_SALE_MARKER),
            "deliveries",
        )
        self._safe_delete(
            SaleItem.objects.filter(sale__internal_note__startswith=DEMO_SALE_MARKER),
            "sale items",
        )
        self._safe_delete(
            Sale.objects.filter(internal_note__startswith=DEMO_SALE_MARKER),
            "sales",
        )
        self._safe_delete(
            ProformaItem.objects.filter(proforma__note__startswith=DEMO_PROFORMA_MARKER),
            "proforma items",
        )
        self._safe_delete(
            Proforma.objects.filter(note__startswith=DEMO_PROFORMA_MARKER),
            "proformas",
        )
        self._safe_delete(
            CartItem.objects.filter(cart__customer__username__in=DEMO_STORE_USERS),
            "cart items",
        )
        self._safe_delete(
            Cart.objects.filter(customer__username__in=DEMO_STORE_USERS),
            "carts",
        )
        self._safe_delete(
            WishlistItem.objects.filter(wishlist__customer__username__in=DEMO_STORE_USERS),
            "store wishlist entries",
        )
        self._safe_delete(
            Wishlist.objects.filter(customer__username__in=DEMO_STORE_USERS),
            "store wishlists",
        )
        self._safe_delete(
            Wishlist.objects.filter(guest_key__in=DEMO_GUEST_KEYS),
            "guest wishlists",
        )
        self._safe_delete(
            CustomerAddress.objects.filter(customer__user__username__in=DEMO_STORE_USERS),
            "customer addresses",
        )
        self._safe_delete(
            CustomerContact.objects.filter(customer__user__username__in=DEMO_STORE_USERS),
            "customer contacts",
        )
        self._safe_delete(
            CustomerProfile.objects.filter(user__username__in=DEMO_STORE_USERS),
            "customer profiles",
        )

        # Warehouse records.
        self._safe_delete(
            ProductPriceHistory.objects.filter(product__reference__in=DEMO_PRODUCT_REFS,
                                               changed_by__username__in=DEMO_USERNAMES),
            "product price history",
        )
        self._safe_delete(
            Stock_Update.objects.filter(product__reference__in=DEMO_PRODUCT_REFS,
                                        user__username__in=DEMO_USERNAMES),
            "stock movements",
        )
        self._safe_delete(
            Product.objects.filter(reference__in=DEMO_PRODUCT_REFS),
            "products",
        )
        # Children first, roots last: ASC puts NULL parent_id at the end.
        for category in ProductCategory.objects.filter(
            name__in=list(DEMO_PRODUCT_CATEGORIES) + list(DEMO_PRODUCT_PARENT_CATEGORY_NAMES)
        ).order_by("parent_id"):
            if category.products.exists() or category.products_as_subcategory.exists():
                self.stderr.write(
                    f"  kept product category {category.name}: still used by "
                    "other products."
                )
                continue
            if category.children.exists():
                self.stderr.write(
                    f"  kept product category {category.name}: still has subcategories."
                )
                continue
            category.delete()
            self.stdout.write(f"  removed product category {category.name}")
        for block_name, subblock_names in DEMO_SUBBLOCKS.items():
            self._safe_delete(
                SubBlock.objects.filter(block__name=block_name, name__in=subblock_names),
                f"subblocks in {block_name}",
            )
        self._safe_delete(
            Block.objects.filter(name__in=DEMO_BLOCK_NAMES),
            "blocks",
        )

        # Editorial records.
        self._safe_delete(
            Article.objects.filter(slug__in=DEMO_ARTICLE_SLUGS),
            "articles",
        )

        # Office records.
        self._safe_delete(
            Reminder.objects.filter(
                name__in=DEMO_REMINDER_NAMES,
                user__username__in=DEMO_USERNAMES,
            ),
            "reminders",
        )
        self._safe_delete(Task.objects.filter(name__in=DEMO_TASK_NAMES), "tasks")
        for group in Group.objects.filter(name__in=DEMO_GROUP_NAMES):
            if group.management_tasks.exists():
                self.stderr.write(
                    f"  kept group {group.name}: still assigned to other tasks."
                )
                continue
            group.delete()
            self.stdout.write(f"  removed group {group.name}")

        # Shared taxonomy is removed only when nothing else uses it.
        for category in FormationCategory.objects.filter(
            name__in=DEMO_FORMATION_CATEGORY_NAMES
        ):
            if not category.formations.exists() and not category.programs.exists():
                category.delete()
        for tag in FormationTag.objects.filter(name__in=DEMO_FORMATION_TAG_NAMES):
            if not tag.formations.exists():
                tag.delete()
        for category in ArticleCategory.objects.filter(
            name__in=DEMO_ARTICLE_CATEGORY_NAMES
        ):
            if not category.articles.exists():
                category.delete()
        for tag in ArticleTag.objects.filter(name__in=DEMO_ARTICLE_TAG_NAMES):
            if not tag.articles.exists():
                tag.delete()

        # Accounts last: content above may still protect them.
        self._safe_delete(
            AccountDetails.objects.filter(user__username__in=DEMO_USERNAMES),
            "shared account details",
        )
        self._safe_delete(
            StudentProfile.objects.filter(user__username__in=DEMO_LEARNERS),
            "student profiles",
        )
        demo_ids = set(str(pk) for pk in get_user_model().objects.filter(username__in=DEMO_USERNAMES).values_list("pk", flat=True))
        for session in Session.objects.all():
            if session.get_decoded().get("_auth_user_id") in demo_ids:
                session.delete()
        self._safe_delete(
            get_user_model().objects.filter(username__in=DEMO_USERNAMES),
            "demo accounts",
        )

    # ------------------------------------------------------------------
    # Seed
    # ------------------------------------------------------------------

    def _seed(self):
        today = timezone.localdate()
        now = timezone.now()

        admin = self._ensure_user(
            DEMO_ADMIN,
            superuser=True,
            email="demo-admin@learnme.local",
            first_name="Demo",
            last_name="Administrator",
        )
        staff = self._ensure_user(
            DEMO_STAFF,
            staff=True,
            email="demo-staff@learnme.local",
            first_name="Demo",
            last_name="Staff",
        )
        other_staff = self._ensure_user(
            DEMO_STAFF_OTHER, staff=True, email="demo-other-staff@learnme.local",
            first_name="Demo", last_name="Shop colleague",
        )
        newcomer = self._ensure_user(
            DEMO_EMPTY, email="demo-new@learnme.local", first_name="New", last_name="Tester",
        )
        self._first_or_create(StudentProfile, {"user": newcomer}, {"phone_number": "+213 555 030 404"})
        self._first_or_create(CustomerProfile, {"user": newcomer}, {"phone": "+213 555 030 404"})
        students = [
            self._ensure_user(
                username,
                email=f"{username}@learnme.local",
                first_name=first_name,
                last_name=last_name,
            )
            for username, first_name, last_name in (
                (DEMO_STUDENTS[0], "Amine", "Boudiaf"),
                (DEMO_STUDENTS[1], "Lina", "Mansouri"),
                (DEMO_STUDENTS[2], "Karim", "Saidi"),
            )
        ]
        customers = [
            self._ensure_user(
                username,
                email=f"{username}@learnme.local",
                first_name=first_name,
                last_name=last_name,
            )
            for username, first_name, last_name in (
                (DEMO_CUSTOMERS[0], "Sami", "Khelifi"),
                (DEMO_CUSTOMERS[1], "Sara", "Bensalem"),
            )
        ]

        teaching_group, _ = self._first_or_create(
            Group, {"name": DEMO_GROUP_NAMES[0]}
        )
        shop_group, _ = self._first_or_create(
            Group, {"name": DEMO_GROUP_NAMES[1]}
        )
        teaching_group.user_set.add(staff)
        shop_group.user_set.add(staff)
        shop_group.user_set.add(other_staff)

        # ---------------- Articles ----------------
        article_categories = {}
        for name, name_ar, description in (
            ("Buying guides", "أدلة الشراء", "Advice for choosing tools and components."),
            ("Workshop notes", "ملاحظات الورشة", "Stories and updates from the workshop."),
        ):
            article_categories[name], _ = self._first_or_create(
                ArticleCategory,
                {"name": name},
                {"name_ar": name_ar, "description": description},
            )
        article_tags = {}
        for name, name_ar in (
            ("Arduino", "أردوينو"),
            ("Soldering", "اللحام"),
            ("Robotics", "الروبوتات"),
            ("Beginner", "مبتدئ"),
            ("Safety", "السلامة"),
        ):
            article_tags[name], _ = self._first_or_create(
                ArticleTag, {"name": name}, {"name_ar": name_ar}
            )

        article_specs = [
            {
                "slug": DEMO_ARTICLE_SLUGS[0],
                "title": "How to choose your first soldering iron",
                "title_ar": "كيف تختار أول مكواة لحام",
                "summary": "Wattage, tips, temperature control and the small extras that make learning to solder much easier.",
                "summary_ar": "القدرة والرؤوس والتحكم في الحرارة والإضافات الصغيرة التي تسهّل تعلم اللحام.",
                "content": (
                    "<p>A soldering iron is the first serious tool most electronics "
                    "students buy. For learning, a 40–60 W iron with adjustable "
                    "temperature and a fine conical tip is a comfortable start.</p>"
                    "<h2>What matters most</h2>"
                    "<ul><li>Adjustable temperature so you do not burn pads.</li>"
                    "<li>Replaceable tips, because the tip wears out first.</li>"
                    "<li>A stand and a damp sponge or brass wool.</li></ul>"
                    "<p>Pair it with lead-free solder and a simple practice board. "
                    "Skill comes from short, repeated sessions, not from an "
                    "expensive station on the first day.</p>"
                ),
                "content_ar": (
                    "<p>مكواة اللحام هي أول أداة جدية يشتريها معظم طلاب الإلكترونيات. "
                    "للتعلم، ابدأ بمكواة بقدرة 40 إلى 60 واط مع تحكم في الحرارة ورأس دقيق.</p>"
                ),
                "categories": ["Buying guides"],
                "tags": ["Soldering", "Beginner"],
                "is_featured": True,
            },
            {
                "slug": DEMO_ARTICLE_SLUGS[1],
                "title": "Five Arduino projects for beginners",
                "title_ar": "خمسة مشاريع أردوينو للمبتدئين",
                "summary": "Small projects that teach inputs, outputs, sensors and timing without a wall of wiring.",
                "summary_ar": "مشاريع صغيرة تعلّم المدخلات والمخرجات والحساسات والتوقيت دون تعقيد الأسلاك.",
                "content": (
                    "<p>The fastest way to understand a microcontroller is to make "
                    "it react to the world. These five projects each introduce one "
                    "new idea.</p>"
                    "<ol><li>Blink an LED and change the rhythm.</li>"
                    "<li>Read a button and debounce it.</li>"
                    "<li>Measure temperature with a DHT22 sensor.</li>"
                    "<li>Drive a small servo with a potentiometer.</li>"
                    "<li>Build a light-activated night lamp.</li></ol>"
                    "<p>Keep the wiring short, label your wires, and change one "
                    "thing at a time. That habit prevents most beginner mistakes.</p>"
                ),
                "content_ar": (
                    "<p>أسرع طريقة لفهم المتحكم الدقيق هي جعله يتفاعل مع العالم. "
                    "كل مشروع من هذه المشاريع يقدّم فكرة جديدة واحدة.</p>"
                ),
                "categories": ["Workshop notes"],
                "tags": ["Arduino", "Robotics", "Beginner"],
            },
            {
                "slug": DEMO_ARTICLE_SLUGS[2],
                "title": "Inside the Learn Me electronics workshop",
                "title_ar": "داخل ورشة Learn Me للإلكترونيات",
                "summary": "A short tour of the benches, the component wall and how students share the space.",
                "summary_ar": "جولة قصيرة في الطاولات وجدار المكونات وكيف يتشارك الطلاب المساحة.",
                "content": (
                    "<p>Our workshop is arranged so a student can move from reading "
                    "a schematic to testing a circuit in a few steps. The component "
                    "wall is grouped by block, and every drawer has a reference "
                    "number that matches the stock screen.</p>"
                    "<p>Soldering benches sit away from the computer desks, and the "
                    "measurement corner keeps multimeters and power supplies within "
                    "reach. At the end of each session, tools return to the same "
                    "place so the next group starts with a clean bench.</p>"
                ),
                "content_ar": (
                    "<p>تم ترتيب ورشتنا بحيث ينتقل الطالب من قراءة المخطط إلى اختبار "
                    "الدائرة في خطوات قليلة.</p>"
                ),
                "categories": ["Workshop notes"],
                "tags": ["Soldering"],
            },
            {
                "slug": DEMO_ARTICLE_SLUGS[3],
                "title": "Preparing for the new school season",
                "title_ar": "الاستعداد لموسم الدراسة الجديد",
                "summary": "A staff-facing draft checklist for opening a new intake.",
                "summary_ar": "قائمة تحقق أولية للطاقم لفتح دفعة جديدة.",
                "content": (
                    "<p>This draft collects the steps the office follows before a "
                    "season opens: confirm the teacher, check the room capacity, "
                    "publish the programme dates, and verify that the required "
                    "components are in stock.</p>"
                ),
                "categories": ["Workshop notes"],
                "tags": ["Beginner"],
                "is_published": False,
            },
            {
                "slug": DEMO_ARTICLE_SLUGS[4],
                "title": "",
                "title_ar": "دليل اللحام للمبتدئين",
                "summary": "",
                "summary_ar": "خطوات آمنة وبسيطة لأول مشروع لحام في ورشة Learn Me.",
                "content": "",
                "content_ar": (
                    "<p>ابدأ بإعداد المكواة والطاولة، ثم تدرب على أسلاك المكونات "
                    "قبل الانتقال إلى اللحام النهائي.</p>"
                    "<p>ارتدِ نظارات الحماية، واستخدم مروحة شفط، ولا تلمس طرف "
                    "المكواة الساخن أبداً.</p>"
                ),
                "language": "ar",
                "categories": ["Buying guides"],
                "tags": ["Soldering", "Safety"],
            },
            {
                "slug": DEMO_ARTICLE_SLUGS[5],
                "title": "Workshop open day (scheduled)",
                "summary": "A future-dated article used to verify that scheduled content stays hidden until its date.",
                "content": "<p>The doors open next month. Bring a project idea and a notebook.</p>",
                "language": "en",
                "categories": ["Workshop notes"],
                "tags": ["Beginner"],
                "published_at": timezone.now() + timedelta(days=30),
            },
        ]
        articles = {}
        for spec in article_specs:
            slug = spec["slug"]
            defaults = {
                "title": spec["title"],
                "title_ar": spec.get("title_ar", ""),
                "summary": spec["summary"],
                "summary_ar": spec.get("summary_ar", ""),
                "content": spec["content"],
                "content_ar": spec.get("content_ar", ""),
                "language": spec.get("language", "both" if spec.get("title_ar") else "en"),
                "author": staff,
                "is_published": spec.get("is_published", True),
                "is_featured": spec.get("is_featured", False),
                "published_at": spec.get("published_at"),
            }
            article, _ = self._first_or_create(
                Article, {"slug": slug}, defaults
            )
            articles[slug] = article
            for category_name in spec["categories"]:
                article.categories.add(article_categories[category_name])
            for tag_name in spec["tags"]:
                article.tags.add(article_tags[tag_name])
        if len(articles) >= 3:
            articles[DEMO_ARTICLE_SLUGS[0]].related_articles.add(
                articles[DEMO_ARTICLE_SLUGS[1]],
                articles[DEMO_ARTICLE_SLUGS[2]],
            )

        # ---------------- Stock ----------------
        blocks = {}
        subblocks = {}
        for block_name, subblock_names in DEMO_SUBBLOCKS.items():
            blocks[block_name], _ = self._first_or_create(
                Block, {"name": block_name}, {"name_ar": block_name}
            )
            for subblock_name in subblock_names:
                key = (block_name, subblock_name)
                subblocks[key], _ = self._first_or_create(
                    SubBlock,
                    {"block": blocks[block_name], "name": subblock_name},
                    {"name_ar": subblock_name},
                )

        product_parent_categories = {}
        for name, name_ar in DEMO_PRODUCT_PARENT_CATEGORY_NAMES.items():
            product_parent_categories[name], _ = self._first_or_create(
                ProductCategory,
                {"name": name, "parent": None},
                {"name_ar": name_ar},
            )

        product_categories = {}
        for name, name_ar in DEMO_PRODUCT_CATEGORIES.items():
            parent_name = DEMO_PRODUCT_CATEGORY_PARENTS.get(name)
            parent = product_parent_categories.get(parent_name)
            product_categories[name], _ = self._first_or_create(
                ProductCategory,
                {"name": name, "parent": parent},
                {"name_ar": name_ar},
            )

        product_specs = [
            ("DEMO-ARD-UNO", "Arduino Uno R3 compatible board", "Microcontrollers", "Development boards", 2500, 1800, 40, "ATmega328P board for learning and prototyping.", "Classic ATmega328P board — ready for your first sensor project.", "لوحة أردوينو كلاسيكية لمشروعك الأول مع الحساسات."),
            ("DEMO-SEN-DHT22", "DHT22 temperature & humidity sensor", "Sensors", "Sensors & modules", 1200, 750, 60, "Digital temperature and humidity sensor with a calibrated output.", "Digital temperature and humidity readings in one small module.", "حساس رقمي لقياس الحرارة والرطوبة في وحدة صغيرة."),
            ("DEMO-ESP32", "ESP32 development board", "Microcontrollers", "Development boards", 3200, 2200, 30, "Wi-Fi and Bluetooth development board for connected projects.", "Wi-Fi + Bluetooth board for connected home and sensor projects.", "لوحة تدعم الواي فاي والبلوتوث لمشاريع المنزل الذكي."),
            ("DEMO-SOL-60W", "60 W adjustable soldering iron", "Soldering", "Tools", 4500, 3200, 25, "Temperature-controlled soldering station for student benches.", "Adjustable 60 W iron with a fine tip for clean student soldering.", "مكواة لحام بقدرة 60 واط مع تحكم في الحرارة."),
            ("DEMO-MUL-001", "Digital multimeter", "Measurement", "Measurement", 3800, 2600, 18, "Compact multimeter for voltage, current and continuity checks.", "A compact meter for voltage, current and continuity checks.", "جهاز قياس مدمج للجهد والتيار واختبار التوصيل."),
            ("DEMO-JMP-WIRE", "Jumper wire set (120 pieces)", "Prototyping", "Prototyping supplies", 900, 500, 80, "Mixed male/male and male/female jumper wires.", "120 assorted jumper wires for quick breadboard wiring.", "120 سلك توصيل بأطوال مختلفة للوحات التجريب."),
            ("DEMO-BRD-830", "830-point breadboard", "Prototyping", "Prototyping supplies", 700, 400, 90, "Solderless breadboard for quick circuit tests.", "830-point solderless board for testing circuits in minutes.", "لوحة تجريب بـ 830 نقطة دون لحام."),
            ("DEMO-LED-KIT", "LED & resistor starter kit", "Prototyping", "Learning kits", 1500, 900, 50, "Assorted LEDs, resistors and a small storage box.", "LEDs and resistors in a box — ideal for the first circuit.", "مجموعة ليدات ومقاومات في علبة مناسبة للدائرة الأولى."),
            ("DEMO-LOWSTOCK", "USB cable pack (5 pcs)", "Prototyping", "Prototyping supplies", 600, 350, 3, "Five short USB cables for boards and power banks.", "Five short USB cables — low stock badge example.", "خمسة كابلات يو إس بي قصيرة — مثال على تنبيه الكمية المنخفضة."),
            ("DEMO-OUTSTOCK", "9 V battery clip", "Prototyping", "Prototyping supplies", 250, 120, 0, "Clip connector for a 9 V battery.", "Clip connector for 9 V batteries — currently sold out.", "موصل بطارية 9 فولت — غير متوفر حالياً."),
            ("DEMO-PRICE-CHECK", "Quotation price-check sensor", "Sensors", "Sensors & modules", 1100, 600, 20, "Set the selling price to 1000 DZD to restore the invalid demo quotation, then back to 1100 to invalidate it.", "Quotation validity example: saved price 1000 DZD, current price 1100 DZD.", "مثال صلاحية عرض السعر: السعر المحفوظ 1000 دج والحالي 1100 دج."),
        ]
        products = {}
        for index, (
            reference, name, subblock_name, category_name, price, purchase_price, quantity,
            description, summary, summary_ar,
        ) in enumerate(product_specs, start=1):
            subblock = next(
                value for (block_name, value_name), value in subblocks.items()
                if value_name == subblock_name
            )
            category = product_categories[category_name]
            parent_category = category.parent or category
            product, created = self._first_or_create(
                Product,
                {"reference": reference},
                {
                    "name": name,
                    "name_ar": "",
                    "subblock": subblock,
                    "category": parent_category,
                    "subcategory": category if category.parent_id else None,
                    "coordinate": index,
                    "summary": summary,
                    "summary_ar": summary_ar,
                    "description": description,
                    "quantity": 0,
                    "price": Decimal(price),
                    "purchase_price": Decimal(purchase_price),
                },
            )
            self._ensure_field(product, summary=summary, summary_ar=summary_ar)
            products[reference] = product
            if (
                product.category_id != parent_category.pk
                or product.subcategory_id != (category.pk if category.parent_id else None)
            ):
                product.category = parent_category
                product.subcategory = category if category.parent_id else None
                product.save(update_fields=["category", "subcategory"])
            if quantity:
                # Keep opening-stock history even when the product already
                # existed (for example after --reset keeps a shared product).
                self._first_or_create(
                    Stock_Update,
                    {
                        "product": product,
                        "action_type": "IN",
                        "note": f"Demo opening stock · {reference}",
                    },
                    {"quantity": quantity, "user": staff},
                )
            # The ledger owns quantity. Re-running must not erase sales or
            # adjustments made while testing.
            product.refresh_from_db()

        # ---------------- Store ----------------
        customer_one, customer_two = customers
        profile_one, _ = self._first_or_create(
            CustomerProfile,
            {"user": customer_one},
            {
                "customer_type": CustomerProfile.CustomerType.INDIVIDUAL,
                "phone": "+213 555 010 101",
            },
        )
        profile_two, _ = self._first_or_create(
            CustomerProfile,
            {"user": customer_two},
            {
                "customer_type": CustomerProfile.CustomerType.COMPANY,
                "company_name": "Atlas Robotics SARL",
                "phone": "+213 555 010 202",
            },
        )
        self._first_or_create(
            CustomerContact,
            {"customer": profile_one, "contact_type": CustomerContact.ContactType.PHONE, "value": "+213 555 010 101"},
            {"label": "Mobile", "is_primary": True},
        )
        self._first_or_create(
            CustomerContact,
            {"customer": profile_two, "contact_type": CustomerContact.ContactType.WHATSAPP, "value": "+213 555 010 202"},
            {"label": "Orders", "is_primary": True},
        )
        address_one, _ = self._first_or_create(
            CustomerAddress,
            {"customer": profile_one, "label": "Home"},
            {
                "recipient_name": customer_one.get_full_name(),
                "phone": "+213 555 010 101",
                "address_line": "12 Rue des Oliviers",
                "city": "Algiers",
                "wilaya": "Alger",
                "postal_code": "16000",
                "is_default": True,
            },
        )
        self._first_or_create(
            CustomerAddress,
            {"customer": profile_two, "label": "Office"},
            {
                "recipient_name": customer_two.get_full_name(),
                "phone": "+213 555 010 202",
                "address_line": "Zone industrielle, Lot 7",
                "city": "Oran",
                "wilaya": "Oran",
                "postal_code": "31000",
                "delivery_notes": "Call the office before arriving.",
                "is_default": True,
            },
        )

        demo_wishlist, _ = self._first_or_create(
            Wishlist,
            {"customer": customer_one, "name": "Demo · Project ideas"},
            {"is_public": True},
        )
        self._first_or_create(
            WishlistItem,
            {"wishlist": demo_wishlist, "product": products["DEMO-ESP32"]},
            {"customer": customer_one, "quantity": 2},
        )
        cart, _ = self._first_or_create(
            Cart,
            {"customer": customer_one, "status": Cart.Status.ACTIVE},
        )
        for reference, quantity in (("DEMO-BRD-830", 2), ("DEMO-LED-KIT", 1)):
            self._first_or_create(
                CartItem,
                {"cart": cart, "product": products[reference]},
                {"quantity": quantity},
            )

        delivered_sale = self._ensure_demo_sale(
            customer_one,
            profile_one,
            staff,
            [
                ("DEMO-ARD-UNO", 1),
                ("DEMO-SEN-DHT22", 2),
            ],
            fulfillment=Sale.FulfillmentMethod.DELIVERY,
            delivery_address=address_one,
            note="Delivered order used to preview invoices and deliveries.",
        )
        in_store_sale = self._ensure_demo_sale(
            customer_two,
            profile_two,
            staff,
            [("DEMO-SOL-60W", 1)],
            fulfillment=Sale.FulfillmentMethod.IN_STORE,
            note="In-store sale used to preview receipts and stock history.",
        )
        self._ensure_demo_proforma(
            customer_two,
            profile_two,
            staff,
            [("DEMO-MUL-001", 2), ("DEMO-JMP-WIRE", 1)],
        )

        # Extra store states: public guest list, private list, payment and
        # delivery statuses, proforma statuses, carts and price history.
        guest_wishlist, _ = self._first_or_create(
            Wishlist,
            {"guest_key": DEMO_GUEST_KEYS[0], "name": "Demo · Shared guest list"},
            {"is_public": True},
        )
        self.guest_wishlist_token = str(guest_wishlist.share_token)
        self._first_or_create(
            WishlistItem,
            {"wishlist": guest_wishlist, "product": products["DEMO-ESP32"]},
            {"quantity": 1},
        )
        self._first_or_create(
            WishlistItem,
            {"wishlist": guest_wishlist, "product": products["DEMO-LED-KIT"]},
            {"quantity": 2},
        )
        private_wishlist, _ = self._first_or_create(
            Wishlist,
            {"customer": customer_two, "name": "Demo · Private picks"},
            {"is_public": False},
        )
        self._first_or_create(
            WishlistItem,
            {"wishlist": private_wishlist, "product": products["DEMO-LED-KIT"]},
            {"customer": customer_two, "quantity": 1},
        )
        self._first_or_create(
            CustomerContact,
            {
                "customer": profile_one,
                "contact_type": CustomerContact.ContactType.INSTAGRAM,
                "value": "@learnme.workshop",
            },
            {"label": "Workshop", "is_primary": False},
        )
        address_two, _ = self._first_or_create(
            CustomerAddress,
            {"customer": profile_one, "label": "Work"},
            {
                "recipient_name": customer_one.get_full_name(),
                "phone": "+213 555 010 101",
                "address_line": "4 Rue des Tallons",
                "city": "Bab Ezzouar",
                "wilaya": "Alger",
                "postal_code": "16311",
                "is_default": False,
            },
        )
        checked_out_cart, _ = self._first_or_create(
            Cart,
            {"customer": customer_two, "status": Cart.Status.CHECKED_OUT},
        )
        self._first_or_create(
            CartItem,
            {"cart": checked_out_cart, "product": products["DEMO-BRD-830"]},
            {"quantity": 1},
        )
        abandoned_cart, _ = self._first_or_create(
            Cart,
            {"customer": customer_two, "status": Cart.Status.ABANDONED},
        )
        self._first_or_create(
            CartItem,
            {"cart": abandoned_cart, "product": products["DEMO-JMP-WIRE"]},
            {"quantity": 3},
        )
        self._first_or_create(
            ProductPriceHistory,
            {
                "product": products["DEMO-ARD-UNO"],
                "old_purchase_price": Decimal("1600"),
                "new_purchase_price": Decimal("1800"),
                "old_selling_price": Decimal("2300"),
                "new_selling_price": Decimal("2500"),
            },
            {"reason": "Demo supplier price update", "changed_by": staff},
        )

        self._ensure_state_sale(
            customer_one, profile_one, staff,
            [("DEMO-ESP32", 1), ("DEMO-JMP-WIRE", 2)],
            key="partial-delivery",
            status=Sale.Status.CONFIRMED,
            payment_status=Sale.PaymentStatus.PARTIAL,
            payment_amount=Decimal("1600"),
            fulfillment=Sale.FulfillmentMethod.DELIVERY,
            delivery_address=address_one,
            delivery_status=Delivery.Status.SHIPPED,
            note="Partially paid order in transit.",
        )
        self._ensure_state_sale(
            customer_two, profile_two, staff,
            [("DEMO-MUL-001", 1)],
            key="unpaid-store",
            status=Sale.Status.CONFIRMED,
            payment_status=Sale.PaymentStatus.UNPAID,
            fulfillment=Sale.FulfillmentMethod.IN_STORE,
            note="Awaiting cash payment at the counter.",
        )
        self._ensure_state_sale(
            customer_two, profile_two, staff,
            [("DEMO-BRD-830", 1)],
            key="cancelled",
            status=Sale.Status.CANCELLED,
            payment_status=Sale.PaymentStatus.UNPAID,
            fulfillment=Sale.FulfillmentMethod.IN_STORE,
            note="Customer changed their mind.",
            deduct_stock=False,
        )
        self._ensure_state_sale(
            customer_one, profile_one, staff,
            [("DEMO-LED-KIT", 2)],
            key="returned",
            status=Sale.Status.RETURNED,
            payment_status=Sale.PaymentStatus.REFUNDED,
            payment_amount=Decimal("3000"),
            fulfillment=Sale.FulfillmentMethod.DELIVERY,
            delivery_address=address_two,
            delivery_status=Delivery.Status.RETURNED,
            note="Returned parcel, refund recorded.",
        )
        for key, status, valid_until, converted in (
            ("draft", Proforma.Status.DRAFT, None, None),
            ("accepted", Proforma.Status.ACCEPTED, timedelta(days=20), None),
            ("expired", Proforma.Status.EXPIRED, timedelta(days=-5), None),
            ("converted", Proforma.Status.CONVERTED, timedelta(days=15), in_store_sale),
        ):
            self._ensure_state_proforma(
                customer_two if key in ("accepted", "converted") else customer_one,
                profile_two if key in ("accepted", "converted") else profile_one,
                staff,
                key=key,
                status=status,
                valid_until=(timezone.localdate() + valid_until) if valid_until else None,
                converted_sale=converted,
                lines=(("DEMO-ARD-UNO", 2) if key == "draft" else
                       ("DEMO-SEN-DHT22", 5) if key == "accepted" else
                       ("DEMO-MUL-001", 1) if key == "expired" else
                       ("DEMO-SOL-60W", 2)),
            )

        # ---------------- Formations ----------------
        formation_categories = {}
        for name, name_ar in (
            ("Electronics", "الإلكترونيات"),
            ("Programming", "البرمجة"),
        ):
            formation_categories[name], _ = self._first_or_create(
                FormationCategory,
                {"name": name},
                {"name_ar": name_ar, "slug": name.lower()},
            )
        formation_tags = {}
        for name, name_ar in (
            ("Beginner", "مبتدئ"),
            ("Hands-on", "تطبيقي"),
            ("Robotics", "الروبوتات"),
        ):
            formation_tags[name], _ = self._first_or_create(
                FormationTag,
                {"name": name},
                {"name_ar": name_ar, "slug": name.lower()},
            )

        teachers = {}
        for name, email, phone in (
            ("Yacine Haddad", "yacine.haddad@learnme.local", "+213 555 020 101"),
            ("Nadia Cherif", "nadia.cherif@learnme.local", "+213 555 020 202"),
        ):
            teachers[name], _ = self._first_or_create(
                Teacher,
                {"name": name},
                {"email": email, "phone": phone, "is_active": True},
            )

        programs = {}
        program_specs = [
            {
                "slug": "electronics-technician-starter",
                "title": "Electronics Technician Starter",
                "title_ar": "بداية تقني الإلكترونيات",
                "summary": "A guided path from safe tool use to building and testing a complete small project.",
                "summary_ar": "مسار موجّه يبدأ من السلامة والأدوات وينتهي بمشروع صغير كامل.",
                "description": "Three courses in order: safety and measurement, Arduino and sensors, then soldering and repair.",
                "price": 60000,
                "entrance_fee": 8000,
                "categories": ["Electronics", "Programming"],
                "is_published": True,
            },
            {
                "slug": "smart-home-installer",
                "title": "Smart Home Installer",
                "title_ar": "تركيب المنزل الذكي",
                "summary": "Practical training for installing connected switches, sensors and a simple home hub.",
                "summary_ar": "تدريب تطبيقي على تركيب المفاتيح والحساسات ومركز منزل ذكي بسيط.",
                "description": "Learn how connected devices work together and install a small home automation demo.",
                "price": 45000,
                "entrance_fee": 6000,
                "categories": ["Programming"],
                "is_published": True,
            },
            {
                "slug": "robotics-foundations",
                "title": "Robotics Foundations",
                "title_ar": "أساسيات الروبوتات",
                "summary": "An upcoming path combining mechanics, sensors and basic programming.",
                "summary_ar": "مسار قادم يجمع الميكانيكا والحساسات والبرمجة الأساسية.",
                "description": "Draft programme used to test how unpublished items stay hidden from visitors.",
                "price": 52000,
                "entrance_fee": 7000,
                "categories": ["Electronics", "Programming"],
                "is_published": False,
            },
        ]
        for spec in program_specs:
            slug = spec["slug"]
            program, _ = self._first_or_create(
                Program,
                {"slug": slug},
                {
                    "title": spec["title"],
                    "title_ar": spec["title_ar"],
                    "summary": spec["summary"],
                    "summary_ar": spec["summary_ar"],
                    "description": spec["description"],
                    "price": Decimal(spec["price"]),
                    "entrance_fee": Decimal(spec["entrance_fee"]),
                    "is_published": spec["is_published"],
                },
            )
            self._ensure_field(
                program,
                summary=spec["summary"],
                summary_ar=spec["summary_ar"],
                description=spec["description"],
            )
            for category_name in spec["categories"]:
                program.categories.add(formation_categories[category_name])
            programs[slug] = program

        formations = {}
        extra_specs = [
            (
                "electronics-basics",
                "Electronics Basics",
                "أساسيات الإلكترونيات",
                "Start with safety, measurement and the core components, then build your first working circuit.",
                "Electronics",
                "BEGINNER",
                40,
                8,
                18000,
                3000,
                "Yacine Haddad",
                ["Beginner", "Hands-on"],
                "ONSITE",
                True,
                "",
                "ابدأ بالسلامة والقياس والمكونات الأساسية، ثم ابنِ أول دائرة عملية.",
            ),
            (
                "arduino-and-sensors",
                "Arduino & Sensors",
                "أردوينو والحساسات",
                "Read real-world signals, control outputs and finish with a small sensor-driven project.",
                "Programming",
                "INTERMEDIATE",
                48,
                10,
                24000,
                4000,
                "Nadia Cherif",
                ["Hands-on", "Robotics"],
                "HYBRID",
                True,
                "https://www.youtube.com/watch?v=TwD-G6vbPKU",
                "اقرأ الإشارات من العالم الحقيقي وتحكم بالمخرجات في مشروع حساسات صغير.",
            ),
            (
                "soldering-and-repair",
                "Soldering & Repair",
                "اللحام والإصلاح",
                "Learn clean soldering, desoldering and safe repair habits on practice boards and real devices.",
                "Electronics",
                "ALL_LEVELS",
                24,
                6,
                15000,
                2500,
                "Yacine Haddad",
                ["Beginner", "Hands-on"],
                "ONLINE",
                True,
                "",
                "تعلّم اللحام النظيف وفك اللحام وعادات الإصلاح الآمنة.",
            ),
            (
                "robotics-projects",
                "Robotics Projects",
                "مشاريع الروبوتات",
                "A draft online course for building a small robot; kept unpublished for staff testing.",
                "Programming",
                "INTERMEDIATE",
                36,
                9,
                20000,
                3000,
                "Nadia Cherif",
                ["Robotics", "Hands-on"],
                "ONLINE",
                False,
                "",
                "مسودة دورة أونلاين لبناء روبوت صغير.",
            ),
        ]
        for (
            slug, title, title_ar, short_description, category_name, level,
            duration_hours, duration_weeks, price, entrance_fee, teacher_name, tag_names,
            delivery_mode, published, video_url, description_ar,
        ) in extra_specs:
            formation, _ = self._first_or_create(
                Formation,
                {"slug": slug},
                {
                    "title": title,
                    "title_ar": title_ar,
                    "short_description": short_description,
                    "short_description_ar": description_ar,
                    "description": (
                        f"{short_description}\n\n"
                        "The course combines short demonstrations with supervised "
                        "practice. Students work at their own bench and leave with a "
                        "completed project and a component list for the next step."
                    ),
                    "description_ar": description_ar,
                    "video_url": video_url,
                    "teacher": teachers[teacher_name],
                    "level": level,
                    "delivery_mode": delivery_mode,
                    "duration_hours": duration_hours,
                    "duration_weeks": duration_weeks,
                    "price": Decimal(price),
                    "entrance_fee": Decimal(entrance_fee),
                    "is_published": published,
                },
            )
            self._ensure_field(
                formation,
                short_description_ar=description_ar,
                video_url=video_url,
            )
            # Plain text renders correctly in the public course page; earlier
            # demo rows used raw HTML that appeared as literal tags.
            self._set_field(
                formation,
                description=(
                    f"{short_description}\n\n"
                    "The course combines short demonstrations with supervised "
                    "practice. Students work at their own bench and leave with a "
                    "completed project and a component list for the next step."
                ),
                description_ar=description_ar,
            )
            self._set_field(formation, delivery_mode=delivery_mode)
            formations[slug] = formation
            formation.categories.add(formation_categories[category_name])
            for tag_name in tag_names:
                formation.tags.add(formation_tags[tag_name])

        program_formations = {
            "electronics-technician-starter": [
                "electronics-basics",
                "arduino-and-sensors",
                "soldering-and-repair",
            ],
            "smart-home-installer": ["arduino-and-sensors"],
            "robotics-foundations": ["robotics-projects"],
        }
        for program_slug, formation_slugs in program_formations.items():
            for position, formation_slug in enumerate(formation_slugs, start=1):
                self._first_or_create(
                    ProgramFormation,
                    {
                        "program": programs[program_slug],
                        "formation": formations[formation_slug],
                    },
                    {"position": position},
                )

        component_specs = [
            ("electronics-basics", "DEMO-BRD-830", 1, False, "Breadboard for class exercises."),
            ("electronics-basics", "DEMO-LED-KIT", 1, False, "LEDs and resistors for the first circuit."),
            ("electronics-basics", "DEMO-MUL-001", 1, True, "The workshop can lend a multimeter."),
            ("arduino-and-sensors", "DEMO-ARD-UNO", 1, False, "Main board for the course."),
            ("arduino-and-sensors", "DEMO-SEN-DHT22", 1, False, "Sensor used in the final project."),
            ("arduino-and-sensors", "DEMO-JMP-WIRE", 1, False, "Wiring set."),
            ("soldering-and-repair", "DEMO-SOL-60W", 1, False, "Soldering station."),
            ("soldering-and-repair", "DEMO-LED-KIT", 1, True, "Optional practice components."),
            ("robotics-projects", "DEMO-ARD-UNO", 1, False, "Controller for the draft robot kit."),
        ]
        for formation_slug, reference, quantity, is_optional, note in component_specs:
            self._first_or_create(
                FormationComponent,
                {"formation": formations[formation_slug], "product": products[reference]},
                {"quantity": quantity, "is_optional": is_optional, "note": note},
            )

        # Student profiles and wishlists.
        student_profiles = []
        phone_numbers = ["+213 555 030 101", "+213 555 030 202", "+213 555 030 303"]
        for index, user in enumerate(students):
            profile, _ = self._first_or_create(
                StudentProfile,
                {"user": user},
                {"phone_number": phone_numbers[index]},
            )
            student_profiles.append(profile)
        self._first_or_create(
            WishlistEntry,
            {"student": student_profiles[0], "formation": formations["electronics-basics"]},
        )
        # Interest examples on both courses and programmes (same private list).
        self._first_or_create(
            WishlistEntry,
            {"student": student_profiles[1], "formation": formations["arduino-and-sensors"]},
        )
        self._first_or_create(
            WishlistEntry,
            {"student": student_profiles[2], "formation": formations["soldering-and-repair"]},
        )
        self._first_or_create(
            WishlistEntry,
            {"student": student_profiles[0], "program": programs["electronics-technician-starter"]},
        )
        self._first_or_create(
            WishlistEntry,
            {"student": student_profiles[1], "program": programs["smart-home-installer"]},
        )

        # Shared account details (guardian/address fields used by signup).
        account_user_map = {
            DEMO_ADMIN: admin,
            DEMO_STAFF: staff,
            DEMO_STUDENTS[0]: students[0],
            DEMO_STUDENTS[1]: students[1],
            DEMO_STUDENTS[2]: students[2],
            DEMO_CUSTOMERS[0]: customer_one,
            DEMO_CUSTOMERS[1]: customer_two,
            DEMO_STAFF_OTHER: other_staff,
            DEMO_EMPTY: newcomer,
        }
        account_detail_specs = {
            DEMO_ADMIN: {"address_line": "1 Admin Lane", "city": "Algiers", "wilaya": "Alger"},
            DEMO_STAFF: {"address_line": "2 Staff Street", "city": "Algiers", "wilaya": "Alger"},
            DEMO_STAFF_OTHER: {"address_line": "3 Shop Street", "city": "Algiers", "wilaya": "Alger"},
            DEMO_EMPTY: {"address_line": "4 New Tester Street", "city": "Algiers", "wilaya": "Alger"},
            DEMO_STUDENTS[0]: {
                "is_minor": True,
                "guardian_phone": "+213 555 040 101",
                "address_line": "8 Rue des Écoles",
                "city": "Algiers",
                "wilaya": "Alger",
                "postal_code": "16000",
            },
            DEMO_STUDENTS[1]: {"address_line": "14 Rue des Palmiers", "city": "Oran", "wilaya": "Oran", "postal_code": "31000"},
            DEMO_STUDENTS[2]: {"address_line": "3 Avenue de la Liberté", "city": "Constantine", "wilaya": "Constantine"},
            DEMO_CUSTOMERS[0]: {"address_line": "12 Rue des Oliviers", "city": "Algiers", "wilaya": "Alger", "postal_code": "16000"},
            DEMO_CUSTOMERS[1]: {"address_line": "Zone industrielle, Lot 7", "city": "Oran", "wilaya": "Oran", "postal_code": "31000"},
        }
        for username, user in account_user_map.items():
            self._first_or_create(
                AccountDetails,
                {"user": user},
                account_detail_specs[username],
            )

        # Seasons cover OPEN, STARTED, COMPLETED, DRAFT and CANCELLED, with
        # one full online intake and one price override to test edge cases.
        season_specs = [
            (0, {"formation": formations["electronics-basics"], "starts_on": today + timedelta(days=14), "ends_on": today + timedelta(days=70), "capacity": 12, "status": Season.Status.OPEN, "name_ar": "أساسيات الإلكترونيات · الدفعة القادمة"}),
            (1, {"program": programs["electronics-technician-starter"], "starts_on": today + timedelta(days=28), "ends_on": today + timedelta(days=140), "capacity": 10, "status": Season.Status.OPEN, "name_ar": "مسار تقني الإلكترونيات · الدفعة القادمة"}),
            (2, {"formation": formations["arduino-and-sensors"], "starts_on": today - timedelta(days=28), "ends_on": today + timedelta(days=28), "capacity": 10, "status": Season.Status.STARTED, "force_started": True, "started_at": now - timedelta(days=28), "started_by": staff, "name_ar": "أردوينو والحساسات · دورة جارية"}),
            (3, {"formation": formations["electronics-basics"], "starts_on": today - timedelta(days=70), "ends_on": today - timedelta(days=14), "capacity": 10, "status": Season.Status.COMPLETED, "name_ar": "أساسيات الإلكترونيات · دورة منتهية"}),
            (4, {"formation": formations["soldering-and-repair"], "starts_on": today + timedelta(days=60), "ends_on": today + timedelta(days=100), "capacity": 8, "status": Season.Status.DRAFT, "name_ar": "اللحام والإصلاح · مسودة"}),
            (5, {"program": programs["smart-home-installer"], "starts_on": today + timedelta(days=21), "ends_on": today + timedelta(days=120), "capacity": 10, "status": Season.Status.OPEN, "name_ar": "تركيب المنزل الذكي · الدفعة القادمة"}),
            (6, {"formation": formations["soldering-and-repair"], "starts_on": today + timedelta(days=7), "ends_on": today + timedelta(days=60), "capacity": 1, "status": Season.Status.OPEN, "price_override": Decimal("9000"), "name_ar": "اللحام · دفعة أونلاين ممتلئة"}),
            (7, {"formation": formations["electronics-basics"], "starts_on": today - timedelta(days=40), "ends_on": today - timedelta(days=10), "capacity": 10, "status": Season.Status.CANCELLED, "name_ar": "أساسيات الإلكترونيات · دفعة ملغاة"}),
        ]
        seasons = {}
        for index, defaults in season_specs:
            season, _ = self._first_or_create(
                Season,
                {"name": DEMO_SEASON_NAMES[index]},
                dict(defaults, created_by=staff),
            )
            self._set_field(
                season,
                status=defaults["status"],
                capacity=max(defaults["capacity"], season.confirmed_count),
                price_override=defaults.get("price_override"),
            )
            seasons[index] = season

        groups = {}
        for index, season in seasons.items():
            group_status = (
                SeasonGroup.Status.COMPLETED if season.status == Season.Status.COMPLETED
                else SeasonGroup.Status.CANCELLED if season.status == Season.Status.CANCELLED
                else SeasonGroup.Status.ACTIVE if season.status == Season.Status.STARTED
                else SeasonGroup.Status.OPEN
            )
            specs = [("Main group", "المجموعة الرئيسية", season.capacity)]
            if index in (0, 2):
                specs = [("Morning", "الصباحية", 2 if index == 0 else 5),
                         ("Evening", "المسائية", 10 if index == 0 else 5)]
            for name, name_ar, capacity in specs:
                group, _ = self._first_or_create(
                    SeasonGroup, {"season": season, "name": name},
                    {"name_ar": name_ar, "capacity": capacity, "status": group_status},
                )
                if group.enrolled_count > group.capacity:
                    self._set_field(group, capacity=group.enrolled_count)
                groups[(index, name)] = group

        # Enrollment status matrix: all eleven workflow states, three payment
        # states and programme applications that include every course.
        enrollment_specs = [
            (2, 0, Enrollment.Status.APPLIED, Decimal("0.00"), FormationPayment.Method.CASH),
            (0, 0, Enrollment.Status.CONTACTED, Decimal("0.00"), FormationPayment.Method.CASH),
            (1, 0, Enrollment.Status.PAYMENT_PENDING, Decimal("0.00"), FormationPayment.Method.CASH),
            (0, 1, Enrollment.Status.SELECTED, Decimal("1000.00"), FormationPayment.Method.CASH),
            (1, 1, Enrollment.Status.ENTRANCE_PAID, None, FormationPayment.Method.BANK_TRANSFER),
            (0, 2, Enrollment.Status.IN_PROGRESS, None, FormationPayment.Method.CASH),
            (1, 2, Enrollment.Status.CONFIRMED, None, FormationPayment.Method.CARD),
            (2, 2, Enrollment.Status.LEFT, None, FormationPayment.Method.CASH),
            (0, 3, Enrollment.Status.COMPLETED, None, FormationPayment.Method.BANK_TRANSFER),
            (1, 3, Enrollment.Status.COMPLETED, None, FormationPayment.Method.CASH),
            (2, 4, Enrollment.Status.APPLIED, Decimal("0.00"), FormationPayment.Method.CASH),
            (2, 5, Enrollment.Status.APPLIED, Decimal("0.00"), FormationPayment.Method.CASH),
            (1, 5, Enrollment.Status.SELECTED, Decimal("0.00"), FormationPayment.Method.CASH),
            (0, 6, Enrollment.Status.ENTRANCE_PAID, None, FormationPayment.Method.CASH),
            (2, 7, Enrollment.Status.WITHDRAWN, Decimal("0.00"), FormationPayment.Method.CASH),
            (1, 7, Enrollment.Status.REJECTED, Decimal("0.00"), FormationPayment.Method.CASH),
        ]
        enrollments_by_key = {}
        for student_index, season_index, status, paid, method in enrollment_specs:
            student = student_profiles[student_index]
            season = seasons[season_index]
            enrollment, _ = self._first_or_create(
                Enrollment,
                {"student": student, "season": season},
                {
                    "status": status,
                    "price_at_enrollment": season.effective_price,
                    "entrance_fee_at_enrollment": season.effective_entrance_fee,
                    "internal_notes": "Created by the demo data command.",
                },
            )
            self._set_field(
                enrollment,
                status=status,
                price_at_enrollment=season.effective_price,
                entrance_fee_at_enrollment=season.effective_entrance_fee,
            )
            group_name = ("Morning" if student_index == 0 or (season_index == 0 and student_index == 1)
                          else "Evening") if season_index in (0, 2) else "Main group"
            # One application intentionally waits for staff group assignment.
            self._set_field(enrollment, group=None if (student_index, season_index) == (2, 5)
                            else groups[(season_index, group_name)])
            enrollments_by_key[(student_index, season_index)] = enrollment
            if season.program_id:
                included = list(season.program.formations.all())
            else:
                included = [season.formation]
            enrollment.courses.set(included)

            amount = season.effective_entrance_fee if paid is None else paid
            if amount > 0:
                kind = (
                    FormationPayment.Kind.FULL
                    if amount >= season.effective_price
                    else FormationPayment.Kind.ENTRANCE_FEE
                )
                self._first_or_create(
                    FormationPayment,
                    {"enrollment": enrollment, "amount": amount, "kind": kind},
                    {
                        "method": method,
                        "received_by": staff,
                        "note": f"Demo payment · {status}",
                        "reference": f"DEMO-FP-{enrollment.id}",
                    },
                )
            self._first_or_create(
                EnrollmentStatusHistory,
                {"enrollment": enrollment, "old_status": "", "new_status": status},
                {"changed_by": staff, "note": "Initial demo status."},
            )
            if status in (Enrollment.Status.CONFIRMED, Enrollment.Status.COMPLETED) and enrollment.balance_due:
                self._first_or_create(
                    FormationPayment, {"enrollment": enrollment, "note": "Demo remaining balance"},
                    {"amount": enrollment.balance_due, "kind": FormationPayment.Kind.BALANCE,
                     "method": method, "received_by": staff, "reference": f"DEMO-FP-{enrollment.id}-FINAL"},
                )

        # A partial-payment example: entrance fee plus a balance payment.
        partial_enrollment = enrollments_by_key[(0, 2)]
        self._first_or_create(
            FormationPayment,
            {
                "enrollment": partial_enrollment,
                "amount": Decimal("2000"),
                "kind": FormationPayment.Kind.BALANCE,
            },
            {
                "method": FormationPayment.Method.OTHER,
                "received_by": staff,
                "note": "Demo part payment after the entrance fee.",
                "reference": f"DEMO-FP-{partial_enrollment.id}-BAL",
            },
        )

        # Class sessions: past and future, completed and planned, across the
        # in-progress and completed seasons (teacher hours report has data).
        session_specs = [
            (2, 1, today - timedelta(days=21), "Safety, tools and the first measurement", True, "3.00", "Nadia Cherif"),
            (2, 2, today - timedelta(days=14), "Digital inputs, buttons and debouncing", True, "3.00", "Nadia Cherif"),
            (2, 3, today + timedelta(days=7), "Sensors and the final project brief", False, None, "Nadia Cherif"),
            (2, 4, today + timedelta(days=14), "Final project workshop", False, None, "Nadia Cherif"),
            (3, 1, today - timedelta(days=60), "Component identification and safety", True, "4.00", "Yacine Haddad"),
            (3, 2, today - timedelta(days=30), "Measurement practice and first circuit", True, "3.00", "Yacine Haddad"),
            (4, 1, today + timedelta(days=70), "Planned soldering refinement class", False, None, "Yacine Haddad"),
        ]
        sessions_by_key = {}
        for season_index, number, date, topic, completed, hours, teacher_name in session_specs:
            # Older demo runs/migrations put these shared lectures in the
            # default group. Reuse them rather than duplicating class hours.
            if not ClassSession.objects.filter(season=seasons[season_index], group=None, session_number=number).exists():
                legacy = ClassSession.objects.filter(
                    season=seasons[season_index], session_number=number, notes="Demo class session.",
                ).first()
                if legacy:
                    self._set_field(legacy, group=None)
            session, _ = self._first_or_create(
                ClassSession,
                {"season": seasons[season_index], "group": None, "session_number": number},
                {
                    "teacher": teachers[teacher_name],
                    "hours": Decimal(hours) if hours else None,
                    "is_completed": completed,
                    "date": date,
                    "starts_at": dt_time(9, 0),
                    "ends_at": dt_time(12, 0),
                    "topic": topic,
                    "notes": "Demo class session.",
                },
            )
            sessions_by_key[(season_index, number)] = session

        attendance_specs = [
            (2, 1, 0, Attendance.Status.PRESENT),
            (2, 1, 1, Attendance.Status.PRESENT),
            (2, 1, 2, Attendance.Status.LATE),
            (2, 2, 0, Attendance.Status.PRESENT),
            (2, 2, 1, Attendance.Status.PRESENT),
            (2, 2, 2, Attendance.Status.ABSENT),
            (3, 1, 0, Attendance.Status.PRESENT),
            (3, 1, 1, Attendance.Status.EXCUSED),
            (3, 2, 0, Attendance.Status.ABSENT),
            (3, 2, 1, Attendance.Status.PRESENT),
        ]
        for season_index, number, student_index, status in attendance_specs:
            self._first_or_create(
                Attendance,
                {
                    "session": sessions_by_key[(season_index, number)],
                    "enrollment": enrollments_by_key[(student_index, season_index)],
                },
                {"status": status, "marked_by": staff, "note": "Demo attendance record."},
            )

        # Parallel groups share the lectures above, but have separate practical
        # classes, next lessons and attendance rosters.
        for group_name, student_index, teacher_name, hour in [
            ("Morning", 0, "Nadia Cherif", 9), ("Evening", 1, "Yacine Haddad", 17),
        ]:
            for number, offset, topic, completed in [
                (1, -7, f"{group_name} · Sensor calibration", True),
                (2, 1, f"{group_name} · Next practical class", False),
            ]:
                session, _ = self._first_or_create(
                    ClassSession, {"season": seasons[2], "group": groups[(2, group_name)], "session_number": number},
                    {"date": today + timedelta(days=offset), "starts_at": dt_time(hour),
                     "ends_at": dt_time(hour + 2), "topic": topic, "teacher": teachers[teacher_name],
                     "hours": Decimal("2") if completed else None, "is_completed": completed,
                     "notes": "Demo group practical class."},
                )
                if completed:
                    self._first_or_create(
                        Attendance, {"session": session, "enrollment": enrollments_by_key[(student_index, 2)]},
                        {"status": Attendance.Status.PRESENT, "marked_by": staff, "note": "Demo group attendance."},
                    )

        from formations.learning import issue_certificate
        for key in ((0, 3), (1, 3)):
            enrollment = enrollments_by_key[key]
            if not Certificate.objects.filter(enrollment=enrollment).exists():
                issue_certificate(enrollment, staff)
                self.created += 1
            else:
                self.skipped += 1

        # A combined account makes every profile section testable in one login.
        combined_profile, _ = self._first_or_create(
            CustomerProfile, {"user": students[0]}, {"phone": student_profiles[0].phone_number},
        )
        for name, public, lines in [
            ("Demo · My learning kit", True, [("DEMO-ARD-UNO", 1), ("DEMO-SEN-DHT22", 2)]),
            ("Demo · Private project", False, [("DEMO-OUTSTOCK", 1), ("DEMO-LOWSTOCK", 2)]),
            ("Demo · Empty project list", False, []),
        ]:
            wishlist, _ = self._first_or_create(Wishlist, {"customer": students[0], "name": name}, {"is_public": public})
            for reference, quantity in lines:
                self._first_or_create(WishlistItem, {"wishlist": wishlist, "product": products[reference]},
                                      {"quantity": quantity})
        cart, _ = self._first_or_create(Cart, {"customer": students[0], "status": Cart.Status.ACTIVE})
        self._first_or_create(CartItem, {"cart": cart, "product": products["DEMO-BRD-830"]}, {"quantity": 2})
        self._ensure_state_sale(
            students[0], combined_profile, staff, [("DEMO-ARD-UNO", 1), ("DEMO-BRD-830", 2)],
            key="profile-paid-pickup", status=Sale.Status.COMPLETED, payment_status=Sale.PaymentStatus.PAID,
            payment_amount=Decimal("3900"), fulfillment=Sale.FulfillmentMethod.IN_STORE, days_ago=14,
        )
        self._ensure_state_sale(
            students[0], combined_profile, staff, [("DEMO-SEN-DHT22", 2)],
            key="profile-unpaid-pickup", status=Sale.Status.CONFIRMED, payment_status=Sale.PaymentStatus.UNPAID,
            fulfillment=Sale.FulfillmentMethod.IN_STORE, days_ago=2,
        )
        for index, delivery_status in enumerate([
            Delivery.Status.PENDING, Delivery.Status.READY, Delivery.Status.IN_TRANSIT,
            Delivery.Status.FAILED, Delivery.Status.CANCELLED,
        ]):
            self._ensure_state_sale(
                customer_one, profile_one, staff, [("DEMO-JMP-WIRE", 1)],
                key=f"delivery-{delivery_status.lower()}",
                status=Sale.Status.CANCELLED if delivery_status == Delivery.Status.CANCELLED else Sale.Status.CONFIRMED,
                payment_status=Sale.PaymentStatus.UNPAID, fulfillment=Sale.FulfillmentMethod.DELIVERY,
                delivery_address=address_one, delivery_status=delivery_status,
                deduct_stock=delivery_status != Delivery.Status.CANCELLED, days_ago=index + 1,
                shipping_fee=Decimal("500"),
            )
        self._ensure_price_quote(
            customer_one, staff, "price-valid",
            [("DEMO-ARD-UNO", 1, None, None), ("DEMO-BRD-830", 2, None, None)],
        )
        self._ensure_price_quote(
            customer_one, staff, "price-invalid",
            [("DEMO-PRICE-CHECK", 1, Decimal("1000"), None), ("DEMO-BRD-830", 2, None, None)],
        )
        self._ensure_price_quote(
            students[0], staff, "approved-discount",
            [("DEMO-ARD-UNO", 1, None, Decimal("2200")), ("DEMO-BRD-830", 1, None, None)],
        )
        self._first_or_create(
            ProductPriceHistory,
            {"product": products["DEMO-PRICE-CHECK"], "reason": "Demo quotation price change"},
            {"old_purchase_price": Decimal("600"), "new_purchase_price": Decimal("600"),
             "old_selling_price": Decimal("1000"), "new_selling_price": Decimal("1100"), "changed_by": staff},
        )
        self._first_or_create(
            Stock_Update, {"product": products["DEMO-LOWSTOCK"], "action_type": "ADJUSTMENT",
                           "note": "Demo stocktake · low stock"},
            {"quantity": 3, "user": staff},
        )

        # ---------------- Management ----------------
        self._first_or_create(
            Task,
            {"name": DEMO_TASK_NAMES[0]},
            {
                "description": "Check the low-stock sensor drawer and create a purchase list.",
                "start_date": now,
                "end_date": now + timedelta(days=3),
                "assigned_to": staff,
                "created_by": staff,
            },
        )
        self._first_or_create(
            Task,
            {"name": DEMO_TASK_NAMES[1]},
            {
                "description": "Set up breadboards and test the Arduino kits before the next class.",
                "start_date": now,
                "end_date": now + timedelta(days=7),
                "assigned_group": teaching_group,
                "created_by": staff,
            },
        )
        self._first_or_create(
            Task,
            {"name": DEMO_TASK_NAMES[2]},
            {
                "description": "Publish the next intake dates and confirm the entrance fee.",
                "start_date": now - timedelta(days=5),
                "end_date": now - timedelta(days=1),
                "assigned_to": staff,
                "created_by": staff,
                "is_completed": True,
                "completed_at": now - timedelta(days=1),
                "completed_by": admin,
            },
        )
        self._first_or_create(
            Reminder,
            {"name": DEMO_REMINDER_NAMES[0], "user": staff},
            {
                "description": "Contact the applicants who have not paid the entrance fee.",
                "due_date": now + timedelta(days=2),
            },
        )
        self._first_or_create(
            Reminder,
            {"name": DEMO_REMINDER_NAMES[1], "user": staff},
            {
                "description": "Compare supplier prices for Arduino boards and sensors.",
                "due_date": now + timedelta(days=5),
            },
        )
        # Extra office states: overdue, group-owned, completed and archived.
        self._first_or_create(
            Task,
            {"name": DEMO_TASK_NAMES[3]},
            {
                "description": "The quotation has been waiting for an answer since last week.",
                "start_date": now - timedelta(days=9),
                "end_date": now - timedelta(days=2),
                "assigned_to": staff,
                "created_by": staff,
            },
        )
        self._first_or_create(
            Task,
            {"name": DEMO_TASK_NAMES[4]},
            {
                "description": "Pack the partially paid order and call the courier.",
                "start_date": now,
                "end_date": now + timedelta(days=2),
                "assigned_group": shop_group,
                "created_by": staff,
            },
        )
        self._first_or_create(
            Task,
            {"name": DEMO_TASK_NAMES[5]},
            {
                "description": "Old setup task kept to show completed rows in the archive.",
                "start_date": now - timedelta(days=20),
                "end_date": now - timedelta(days=15),
                "assigned_to": staff,
                "created_by": staff,
                "is_completed": True,
                "completed_at": now - timedelta(days=15),
                "completed_by": admin,
            },
        )
        self._first_or_create(
            Task,
            {"name": DEMO_TASK_NAMES[6]},
            {
                "description": "Group-owned review of supplier price lists.",
                "start_date": now + timedelta(days=1),
                "end_date": now + timedelta(days=6),
                "assigned_group": shop_group,
                "created_by": admin,
            },
        )
        for name, user, description, due, completed in (
            (
                DEMO_REMINDER_NAMES[2], admin, "Old supplier call kept as a completed example.",
                now - timedelta(days=12), True,
            ),
            (
                DEMO_REMINDER_NAMES[3], staff, "Check the returned parcel before restocking.",
                now - timedelta(days=1), False,
            ),
        ):
            self._first_or_create(
                Reminder,
                {"name": name, "user": user},
                {
                    "description": description,
                    "due_date": due,
                    "is_completed": completed,
                    "completed_at": (now - timedelta(days=11)) if completed else None,
                },
            )
        if len(DEMO_ARTICLE_SLUGS) > 4:
            articles[DEMO_ARTICLE_SLUGS[4]].related_articles.add(
                articles[DEMO_ARTICLE_SLUGS[0]]
            )
        self._first_or_create(
            Task, {"name": DEMO_TASK_NAMES[7]},
            {"description": "Only the assigned colleague and administrators should see this task.",
             "start_date": now, "end_date": now + timedelta(days=3),
             "assigned_to": other_staff, "created_by": admin},
        )
        self._first_or_create(
            Reminder, {"name": DEMO_REMINDER_NAMES[4], "user": other_staff},
            {"description": "Private reminder for the second staff account.", "due_date": now + timedelta(days=1)},
        )

    # ------------------------------------------------------------------
    # Store helpers
    # ------------------------------------------------------------------

    def _ensure_state_sale(
        self, customer, profile, actor, lines, *, key, status, payment_status,
        fulfillment, payment_amount=None, delivery_address=None,
        delivery_status=None, note="", deduct_stock=True,
        days_ago=0, shipping_fee=Decimal("0.00"),
    ):
        marker = f"{DEMO_SALE_MARKER} · {key}"
        subtotal = Decimal("0.00")
        prepared = []
        for reference, quantity in lines:
            product = Product.objects.get(reference=reference)
            subtotal += product.price * quantity
            prepared.append((product, quantity))
        sale, created = self._first_or_create(
            Sale,
            {"internal_note": marker},
            {
                "customer": customer,
                **self._customer_snapshot(customer, profile),
                "created_by": actor,
                "fulfillment_method": fulfillment,
                "status": status,
                "payment_status": payment_status,
                "currency": "DZD",
                "subtotal": subtotal,
                "shipping_fee": shipping_fee,
                "total": subtotal + shipping_fee,
                "customer_note": note,
                "completed_at": timezone.now() if status == Sale.Status.COMPLETED else None,
                "cancelled_at": timezone.now() if status == Sale.Status.CANCELLED else None,
                "returned_at": timezone.now() if status == Sale.Status.RETURNED else None,
            },
        )
        if created and days_ago:
            Sale.objects.filter(pk=sale.pk).update(created_at=timezone.now() - timedelta(days=days_ago))
        for product, quantity in prepared:
            self._first_or_create(
                SaleItem,
                {"sale": sale, "product": product},
                {
                    "product_name": product.name,
                    "product_reference": product.reference,
                    "quantity": quantity,
                    "purchase_price": product.purchase_price,
                    "selling_price": product.price,
                    "final_unit_price": product.price,
                },
            )
            if deduct_stock:
                self._first_or_create(
                    Stock_Update,
                    {
                        "product": product,
                        "action_type": "OUT",
                        "note": f"{marker} · {product.reference}",
                    },
                    {"quantity": quantity, "user": actor},
                )
                if status == Sale.Status.RETURNED:
                    self._first_or_create(
                        Stock_Update, {"product": product, "action_type": "IN", "note": f"{marker} · return · {product.reference}"},
                        {"quantity": quantity, "user": actor},
                    )
        if payment_amount:
            self._first_or_create(
                StorePayment,
                {"sale": sale, "amount": payment_amount, "note": f"{marker} · cash"},
                {"received_by": actor},
            )
        if delivery_status:
            address = delivery_address
            delivery, _ = self._first_or_create(
                Delivery,
                {"sale": sale},
                {
                    "provider": Delivery.Provider.IN_HOUSE,
                    "status": delivery_status,
                    "recipient_name": address.recipient_name if address else sale.customer_name,
                    "phone": address.phone if address else sale.customer_phone,
                    "address_line": address.address_line if address else "Counter pickup",
                    "city": address.city if address else "Algiers",
                    "wilaya": address.wilaya if address else "Alger",
                    "postal_code": address.postal_code if address else "",
                    "tracking_number": f"DEMO-{key.upper()}",
                    "estimated_delivery_date": timezone.localdate() + timedelta(days=3),
                    "shipped_at": (timezone.now() - timedelta(days=1)) if delivery_status in (
                        Delivery.Status.SHIPPED, Delivery.Status.IN_TRANSIT, Delivery.Status.DELIVERED,
                        Delivery.Status.RETURNED, Delivery.Status.FAILED,
                    ) else None,
                    "delivered_at": (timezone.now() - timedelta(days=1)) if delivery_status == Delivery.Status.DELIVERED else None,
                    "returned_at": (timezone.now() - timedelta(days=1)) if delivery_status == Delivery.Status.RETURNED else None,
                },
            )
            self._set_field(delivery, status=delivery_status)
        return sale

    def _ensure_price_quote(self, customer, actor, key, lines):
        prepared = []
        for reference, quantity, snapshot, final in lines:
            product = Product.objects.get(reference=reference)
            snapshot = product.price if snapshot is None else snapshot
            prepared.append((product, quantity, snapshot, snapshot if final is None else final))
        subtotal = sum(price * quantity for _, quantity, price, _ in prepared)
        total = sum(final * quantity for _, quantity, _, final in prepared)
        quote, _ = self._first_or_create(
            Proforma, {"note": f"{DEMO_PROFORMA_MARKER} · {key}"},
            {"customer": customer, "created_by": actor, "subtotal": subtotal,
             "total": total, "discount_total": subtotal - total},
        )
        for product, quantity, price, final in prepared:
            self._first_or_create(
                ProformaItem, {"proforma": quote, "product": product},
                {"product_name": product.name, "product_reference": product.reference,
                 "quantity": quantity, "unit_price": price, "final_unit_price": final},
            )
        return quote

    def _ensure_state_proforma(
        self, customer, profile, actor, *, key, status, valid_until,
        converted_sale, lines,
    ):
        marker = f"{DEMO_PROFORMA_MARKER} · {key}"
        reference, quantity = lines
        product = Product.objects.get(reference=reference)
        subtotal = product.price * quantity
        proforma, _ = self._first_or_create(
            Proforma,
            {"note": marker},
            {
                "customer": customer,
                "created_by": actor,
                "status": status,
                "currency": "DZD",
                "subtotal": subtotal,
                "total": subtotal,
                "valid_until": valid_until,
            },
        )
        self._first_or_create(
            ProformaItem,
            {"proforma": proforma, "product": product},
            {
                "product_name": product.name,
                "product_reference": product.reference,
                "quantity": quantity,
                "unit_price": product.price,
                "final_unit_price": product.price,
            },
        )
        if converted_sale is not None:
            self._set_field(proforma, converted_sale=converted_sale)
        return proforma

    def _customer_snapshot(self, user, profile):
        if profile.customer_type == CustomerProfile.CustomerType.COMPANY:
            name = profile.company_name
        else:
            name = user.get_full_name() or user.get_username()
        return {
            "customer_name": name,
            "customer_email": user.email,
            "customer_phone": profile.phone,
            "customer_company_name": (
                profile.company_name
                if profile.customer_type == CustomerProfile.CustomerType.COMPANY
                else ""
            ),
        }

    def _ensure_demo_sale(
        self, customer, profile, actor, lines, *, fulfillment, delivery_address=None,
        note="",
    ):
        existing = Sale.objects.filter(
            customer=customer,
            internal_note=f"{DEMO_SALE_MARKER} · {note}",
        ).first()
        if existing is not None:
            self.skipped += 1
            return existing

        subtotal = Decimal("0.00")
        prepared = []
        for reference, quantity in lines:
            product = Product.objects.get(reference=reference)
            unit_price = product.price
            subtotal += unit_price * quantity
            prepared.append((product, quantity, unit_price))

        sale = Sale.objects.create(
            customer=customer,
            **self._customer_snapshot(customer, profile),
            created_by=actor,
            fulfillment_method=fulfillment,
            status=Sale.Status.COMPLETED,
            payment_status=Sale.PaymentStatus.PAID,
            currency="DZD",
            subtotal=subtotal,
            discount_total=Decimal("0.00"),
            shipping_fee=Decimal("0.00"),
            total=subtotal,
            customer_note=note,
            internal_note=f"{DEMO_SALE_MARKER} · {note}",
            completed_at=timezone.now(),
        )
        self.created += 1
        for product, quantity, unit_price in prepared:
            SaleItem.objects.create(
                sale=sale,
                product=product,
                product_name=product.name,
                product_reference=product.reference,
                quantity=quantity,
                purchase_price=product.purchase_price,
                selling_price=unit_price,
                final_unit_price=unit_price,
            )
            Stock_Update.objects.create(
                product=product,
                action_type="OUT",
                quantity=quantity,
                note=f"Store sale {sale.reference}",
                user=actor,
            )
            self.created += 2
        StorePayment.objects.create(
            sale=sale,
            amount=subtotal,
            note="Demo cash payment",
            received_by=actor,
        )
        self.created += 1
        if fulfillment == Sale.FulfillmentMethod.DELIVERY:
            Delivery.objects.create(
                sale=sale,
                provider=Delivery.Provider.IN_HOUSE,
                status=Delivery.Status.DELIVERED,
                recipient_name=delivery_address.recipient_name,
                phone=delivery_address.phone,
                address_line=delivery_address.address_line,
                city=delivery_address.city,
                wilaya=delivery_address.wilaya,
                postal_code=delivery_address.postal_code,
                delivery_notes=delivery_address.delivery_notes,
                tracking_number="DEMO-TRACK-001",
                estimated_delivery_date=(timezone.localdate() - timedelta(days=2)),
                shipped_at=timezone.now() - timedelta(days=3),
                delivered_at=timezone.now() - timedelta(days=1),
            )
            self.created += 1
        return sale

    def _ensure_demo_proforma(self, customer, profile, actor, lines):
        existing = Proforma.objects.filter(
            customer=customer,
            note=f"{DEMO_PROFORMA_MARKER} · Quotation for a school lab order.",
        ).first()
        if existing is not None:
            self.skipped += 1
            return existing

        subtotal = Decimal("0.00")
        prepared = []
        for reference, quantity in lines:
            product = Product.objects.get(reference=reference)
            subtotal += product.price * quantity
            prepared.append((product, quantity, product.price))

        proforma = Proforma.objects.create(
            customer=customer,
            created_by=actor,
            status=Proforma.Status.ISSUED,
            currency="DZD",
            subtotal=subtotal,
            discount_total=Decimal("0.00"),
            total=subtotal,
            valid_until=timezone.localdate() + timedelta(days=30),
            note=f"{DEMO_PROFORMA_MARKER} · Quotation for a school lab order.",
        )
        self.created += 1
        for product, quantity, unit_price in prepared:
            ProformaItem.objects.create(
                proforma=proforma,
                product=product,
                product_name=product.name,
                product_reference=product.reference,
                quantity=quantity,
                unit_price=unit_price,
                final_unit_price=unit_price,
            )
            self.created += 1
        return proforma
