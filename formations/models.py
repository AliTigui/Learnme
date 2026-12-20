from decimal import Decimal
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator, MaxValueValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone


class Category(models.Model):
    name = models.CharField(max_length=100, unique=True)
    name_ar = models.CharField(max_length=100, blank=True, verbose_name="Arabic name")
    slug = models.SlugField(max_length=120, unique=True)
    description = models.TextField(blank=True)
    description_ar = models.TextField(blank=True, verbose_name="Arabic description")

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "categories"

    def __str__(self):
        return self.name


class Tag(models.Model):
    name = models.CharField(max_length=60, unique=True)
    name_ar = models.CharField(max_length=60, blank=True, verbose_name="Arabic name")
    slug = models.SlugField(max_length=80, unique=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class Program(models.Model):
    title = models.CharField(max_length=200)
    title_ar = models.CharField(max_length=200, blank=True, verbose_name="Arabic title")
    slug = models.SlugField(max_length=220, unique=True)
    summary = models.CharField(max_length=300, blank=True)
    summary_ar = models.CharField(max_length=300, blank=True, verbose_name="Arabic summary")
    categories = models.ManyToManyField(Category, related_name="programs", blank=True)
    description = models.TextField(blank=True)
    description_ar = models.TextField(blank=True, verbose_name="Arabic description")
    image = models.ImageField(upload_to="formation_programs/", blank=True, null=True)
    price = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    entrance_fee = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
        help_text="Amount a student pays to hold the place. The rest of the price can be paid later.",
    )
    is_published = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title"]

    def clean(self):
        super().clean()
        if self.entrance_fee is not None and self.price is not None and self.entrance_fee > self.price:
            raise ValidationError({"entrance_fee": "Entrance fee cannot be higher than the price."})

    def __str__(self):
        return self.title


class Teacher(models.Model):
    name = models.CharField(max_length=180)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=30, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return self.name


class Formation(models.Model):
    teacher = models.ForeignKey(
        Teacher, null=True, blank=True, on_delete=models.PROTECT, related_name="formations",
    )
    class Level(models.TextChoices):
        BEGINNER = "BEGINNER", "Beginner"
        INTERMEDIATE = "INTERMEDIATE", "Intermediate"
        ADVANCED = "ADVANCED", "Advanced"
        ALL_LEVELS = "ALL_LEVELS", "All levels"

    class DeliveryMode(models.TextChoices):
        ONSITE = "ONSITE", "On-site"
        ONLINE = "ONLINE", "Online"
        HYBRID = "HYBRID", "Hybrid"

    title = models.CharField(max_length=200)
    title_ar = models.CharField(max_length=200, blank=True, verbose_name="Arabic title")
    slug = models.SlugField(max_length=220, unique=True)
    short_description = models.CharField(max_length=300, blank=True)
    short_description_ar = models.CharField(max_length=300, blank=True, verbose_name="Arabic short description")
    description = models.TextField()
    description_ar = models.TextField(blank=True, verbose_name="Arabic description")
    image = models.ImageField(upload_to="formations/", blank=True, null=True)
    # Store an embeddable or public video URL (YouTube, Vimeo, etc.), not a large video file.
    video_url = models.URLField(blank=True)
    categories = models.ManyToManyField(Category, related_name="formations", blank=True)
    tags = models.ManyToManyField(Tag, related_name="formations", blank=True)
    programs = models.ManyToManyField(
        Program,
        through="ProgramFormation",
        related_name="formations",
        blank=True,
    )
    required_products = models.ManyToManyField(
        "stock.Product",
        related_name="formations_required",
        blank=True,
        help_text="Components/products needed for this course's practical work (shown to students and used when preparing for a season/class).",
    )
    level = models.CharField(max_length=20, choices=Level.choices, default=Level.BEGINNER)
    delivery_mode = models.CharField(max_length=10, choices=DeliveryMode.choices, default=DeliveryMode.ONSITE)
    duration_hours = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    duration_weeks = models.PositiveSmallIntegerField(
        blank=True,
        null=True,
        validators=[MinValueValidator(1)],
        help_text="Optional estimated number of weeks.",
    )
    price = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    entrance_fee = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
        help_text="Amount a student pays to hold the place. The rest of the price can be paid later.",
    )
    is_published = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["title"]
        verbose_name = "Course"
        verbose_name_plural = "Courses"
        indexes = [
            models.Index(fields=["is_published", "level"], name="formation_pub_level_idx"),
        ]

    def clean(self):
        super().clean()
        if self.entrance_fee is not None and self.price is not None and self.entrance_fee > self.price:
            raise ValidationError({"entrance_fee": "Entrance fee cannot be higher than the course price."})

    def __str__(self):
        return self.title


class FormationComponent(models.Model):
    """A store product that students need for a course (kit / material list)."""

    formation = models.ForeignKey(Formation, on_delete=models.CASCADE, related_name="components")
    product = models.ForeignKey(
        "stock.Product",
        on_delete=models.PROTECT,
        related_name="formation_components",
    )
    quantity = models.PositiveSmallIntegerField(
        default=1,
        validators=[MinValueValidator(1)],
        help_text="Units needed per student.",
    )
    is_optional = models.BooleanField(
        default=False,
        help_text="Optional equipment the school can supply or the student can bring.",
    )
    note = models.CharField(max_length=255, blank=True)
    note_ar = models.CharField(max_length=255, blank=True, verbose_name="Arabic note")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        verbose_name = "formation component"
        verbose_name_plural = "formation components"
        constraints = [
            models.UniqueConstraint(fields=["formation", "product"], name="unique_formation_component"),
        ]

    def __str__(self):
        return f"{self.formation}: {self.quantity} x {self.product}"


class ProgramFormation(models.Model):
    program = models.ForeignKey(Program, on_delete=models.CASCADE, related_name="formation_links")
    formation = models.ForeignKey(Formation, on_delete=models.PROTECT, related_name="program_links")
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(fields=["program", "formation"], name="unique_formation_in_program"),
        ]

    def __str__(self):
        return f"{self.program}: {self.formation}"


class StudentProfile(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="student_profile",
    )
    phone_number = models.CharField(max_length=30, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["user__last_name", "user__first_name", "user__username"]

    def __str__(self):
        return self.user.get_full_name() or self.user.get_username()


class WishlistEntry(models.Model):
    student = models.ForeignKey(StudentProfile, on_delete=models.CASCADE, related_name="wishlist_entries")
    formation = models.ForeignKey(Formation, on_delete=models.CASCADE, related_name="wishlisted_by", null=True, blank=True)
    program = models.ForeignKey(Program, on_delete=models.CASCADE, related_name="interested_students", null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["student", "formation"], name="unique_student_formation_wishlist"),
            models.UniqueConstraint(fields=["student", "program"], name="unique_student_program_interest"),
            models.CheckConstraint(
                condition=(Q(formation__isnull=False, program__isnull=True) | Q(formation__isnull=True, program__isnull=False)),
                name="interest_exactly_one_target",
            ),
        ]

    def __str__(self):
        return f"{self.student} – {self.formation or self.program}"


class Season(models.Model):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        OPEN = "OPEN", "Open for applications"
        STARTED = "STARTED", "Started"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"

    name = models.CharField(max_length=180)
    name_ar = models.CharField(max_length=180, blank=True, verbose_name="Arabic name")
    formation = models.ForeignKey(
        Formation,
        on_delete=models.PROTECT,
        related_name="seasons",
        blank=True,
        null=True,
    )
    program = models.ForeignKey(
        Program,
        on_delete=models.PROTECT,
        related_name="seasons",
        blank=True,
        null=True,
    )
    starts_on = models.DateField()
    ends_on = models.DateField()
    capacity = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    planned_hours = models.DecimalField(
        max_digits=6,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
        help_text="Planned teaching hours for this season. Can be increased as classes are added.",
    )
    # Optional override. If empty, the formation/program price is used.
    price_override = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        blank=True,
        null=True,
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.DRAFT)
    force_started = models.BooleanField(default=False, editable=False)
    started_at = models.DateTimeField(blank=True, null=True, editable=False)
    started_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        blank=True,
        null=True,
        related_name="started_formation_seasons",
        editable=False,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_formation_seasons",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["starts_on", "name"]
        constraints = [
            models.CheckConstraint(
                condition=(
                    (Q(formation__isnull=False) & Q(program__isnull=True))
                    | (Q(formation__isnull=True) & Q(program__isnull=False))
                ),
                name="season_exactly_one_formation_or_program",
            ),
        ]
        indexes = [models.Index(fields=["status", "starts_on"], name="season_status_start_idx")]

    def clean(self):
        super().clean()
        if bool(self.formation_id) == bool(self.program_id):
            raise ValidationError("Choose exactly one target: a formation or a program.")
        if self.starts_on and self.ends_on and self.ends_on < self.starts_on:
            raise ValidationError({"ends_on": "End date cannot be before start date."})

    @property
    def target_title(self):
        return self.formation.title if self.formation_id else self.program.title if self.program_id else "—"

    @property
    def target_title_ar(self):
        if self.formation_id:
            return self.formation.title_ar or self.formation.title
        if self.program_id:
            return self.program.title_ar or self.program.title
        return "—"

    @property
    def effective_price(self):
        if self.price_override is not None:
            return self.price_override
        if self.formation_id:
            return self.formation.price
        if self.program_id:
            return self.program.price
        return Decimal("0.00")

    @property
    def effective_entrance_fee(self):
        if self.formation_id:
            fee = self.formation.entrance_fee
        elif self.program_id:
            fee = self.program.entrance_fee
        else:
            fee = Decimal("0.00")
        return min(fee or Decimal("0.00"), self.effective_price)

    @property
    def confirmed_count(self):
        return self.enrollments.filter(
            status__in=[
                Enrollment.Status.ENTRANCE_PAID,
                Enrollment.Status.CONFIRMED,
                Enrollment.Status.IN_PROGRESS,
                Enrollment.Status.COMPLETED,
            ]
        ).count()

    @property
    def remaining_places(self):
        return max(self.capacity - self.confirmed_count, 0)

    @property
    def is_under_capacity(self):
        return self.confirmed_count < self.capacity

    def __str__(self):
        return f"{self.name} ({self.starts_on})"


class SeasonGroup(models.Model):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        ACTIVE = "ACTIVE", "Active"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"

    season = models.ForeignKey(Season, on_delete=models.CASCADE, related_name="groups")
    name = models.CharField(max_length=120)
    name_ar = models.CharField(max_length=120, blank=True)
    capacity = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.OPEN)
    teacher = models.ForeignKey(
        Teacher, null=True, blank=True, on_delete=models.PROTECT, related_name="responsible_groups",
        help_text="Responsible teacher for this group.",
    )
    study_weekday = models.PositiveSmallIntegerField(null=True, blank=True, validators=[MaxValueValidator(6)])
    study_starts_at = models.TimeField(null=True, blank=True)
    study_ends_at = models.TimeField(null=True, blank=True)

    class Meta:
        ordering = ["season__starts_on", "name", "id"]
        constraints = [models.UniqueConstraint(fields=["season", "name"], name="unique_group_name_per_season")]

    @property
    def enrolled_count(self):
        return self.enrollments.exclude(status__in=["REJECTED", "WITHDRAWN", "LEFT"]).count()

    @property
    def remaining_places(self):
        return max(self.capacity - self.enrolled_count, 0)

    def __str__(self):
        return f"{self.season.name} / {self.name}"


class Enrollment(models.Model):
    class Status(models.TextChoices):
        APPLIED = "APPLIED", "Application received"
        CONTACTED = "CONTACTED", "Contacted"
        SELECTED = "SELECTED", "Selected"
        PAYMENT_PENDING = "PAYMENT_PENDING", "Payment pending"
        ENTRANCE_PAID = "ENTRANCE_PAID", "Entrance fee paid"
        CONFIRMED = "CONFIRMED", "Confirmed / paid"
        IN_PROGRESS = "IN_PROGRESS", "In progress"
        COMPLETED = "COMPLETED", "Completed"
        REJECTED = "REJECTED", "Rejected"
        WITHDRAWN = "WITHDRAWN", "Withdrawn"
        LEFT = "LEFT", "Left before completion"

    student = models.ForeignKey(StudentProfile, on_delete=models.PROTECT, related_name="enrollments")
    season = models.ForeignKey(Season, on_delete=models.PROTECT, related_name="enrollments")
    group = models.ForeignKey(SeasonGroup, on_delete=models.PROTECT, null=True, blank=True, related_name="enrollments")
    courses = models.ManyToManyField(Formation, related_name="applications", blank=True,
                                    help_text="Courses included when this application was submitted.")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.APPLIED)
    price_at_enrollment = models.DecimalField(max_digits=10, decimal_places=2, validators=[MinValueValidator(Decimal("0.00"))])
    entrance_fee_at_enrollment = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    applied_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    internal_notes = models.TextField(blank=True, help_text="Staff-only notes; not exposed to students.")

    class Meta:
        ordering = ["-applied_at"]
        constraints = [
            models.UniqueConstraint(fields=["student", "season"], name="unique_student_enrollment_per_season"),
        ]
        indexes = [
            models.Index(fields=["season", "status"], name="enroll_season_status_idx"),
            models.Index(fields=["student", "status"], name="enroll_student_status_idx"),
        ]

    @property
    def amount_paid(self):
        return self.payments.aggregate(total=models.Sum("amount"))["total"] or Decimal("0.00")

    @property
    def balance_due(self):
        return max(self.price_at_enrollment - self.amount_paid, Decimal("0.00"))

    @property
    def is_fully_paid(self):
        return self.amount_paid >= self.price_at_enrollment

    @property
    def entrance_fee_due(self):
        return max(self.entrance_fee_at_enrollment - self.amount_paid, Decimal("0.00"))

    @property
    def payment_status(self):
        if self.is_fully_paid:
            return "PAID_IN_FULL"
        if self.entrance_fee_at_enrollment > 0 and self.amount_paid >= self.entrance_fee_at_enrollment:
            return "ENTRANCE_PAID"
        if self.amount_paid > 0:
            return "PARTIAL"
        return "UNPAID"

    def __str__(self):
        return f"{self.student} – {self.season}"

    def clean(self):
        super().clean()
        if self.group_id and self.group.season_id != self.season_id:
            raise ValidationError({"group": "The group must belong to this season."})


class Certificate(models.Model):
    token = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    enrollment = models.OneToOneField(Enrollment, on_delete=models.PROTECT, related_name="certificate")
    student_name = models.CharField(max_length=200)
    course_title = models.CharField(max_length=200)
    season_name = models.CharField(max_length=180)
    group_name = models.CharField(max_length=120, blank=True)
    starts_on = models.DateField()
    ends_on = models.DateField()
    issued_at = models.DateTimeField(default=timezone.now)
    issued_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)

    def __str__(self):
        return f"{self.student_name} — {self.course_title}"


class EnrollmentStatusHistory(models.Model):
    enrollment = models.ForeignKey(Enrollment, on_delete=models.CASCADE, related_name="status_history")
    old_status = models.CharField(max_length=20, choices=Enrollment.Status.choices, blank=True)
    new_status = models.CharField(max_length=20, choices=Enrollment.Status.choices)
    note = models.TextField(blank=True)
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="formation_status_changes")
    changed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-changed_at"]
        verbose_name_plural = "enrollment status histories"

    def __str__(self):
        return f"{self.enrollment_id}: {self.old_status or 'NEW'} → {self.new_status}"


class Payment(models.Model):
    class Method(models.TextChoices):
        CASH = "CASH", "Cash"
        BANK_TRANSFER = "BANK_TRANSFER", "Bank transfer"
        CARD = "CARD", "Card"
        OTHER = "OTHER", "Other"

    class Kind(models.TextChoices):
        ENTRANCE_FEE = "ENTRANCE_FEE", "Entrance fee"
        FULL = "FULL", "Total payment"
        BALANCE = "BALANCE", "Balance"
        PAYMENT = "PAYMENT", "Payment"

    enrollment = models.ForeignKey(Enrollment, on_delete=models.PROTECT, related_name="payments")
    amount = models.DecimalField(max_digits=10, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.PAYMENT)
    method = models.CharField(max_length=20, choices=Method.choices, default=Method.CASH)
    reference = models.CharField(max_length=120, blank=True)
    note = models.TextField(blank=True)
    received_at = models.DateTimeField(default=timezone.now)
    received_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="received_formation_payments")

    class Meta:
        ordering = ["-received_at"]

    def __str__(self):
        return f"{self.enrollment} – {self.amount}"


class ClassSession(models.Model):
    teacher = models.ForeignKey(
        Teacher, null=True, blank=True, on_delete=models.PROTECT, related_name="sessions",
    )
    substitute_teacher = models.ForeignKey(
        Teacher, null=True, blank=True, on_delete=models.PROTECT, related_name="substitute_sessions",
        help_text="Set when another teacher covered this class.",
    )
    hours = models.DecimalField(
        max_digits=4, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal("0.01")), MaxValueValidator(Decimal("24"))],
    )
    is_completed = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="updated_teaching_sessions",
    )
    season = models.ForeignKey(Season, on_delete=models.CASCADE, related_name="class_sessions")
    group = models.ForeignKey(SeasonGroup, on_delete=models.PROTECT, null=True, blank=True, related_name="class_sessions")
    session_number = models.PositiveSmallIntegerField()
    date = models.DateField()
    starts_at = models.TimeField(blank=True, null=True)
    ends_at = models.TimeField(blank=True, null=True)
    topic = models.CharField(max_length=200, blank=True)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["date", "session_number"]
        constraints = [
            models.UniqueConstraint(fields=["group", "session_number"], condition=Q(group__isnull=False), name="unique_session_number_per_group"),
            models.UniqueConstraint(fields=["season", "session_number"], condition=Q(group__isnull=True), name="unique_shared_session_number"),
        ]

    def clean(self):
        super().clean()
        if self.group_id and self.group.season_id != self.season_id:
            raise ValidationError({"group": "The group must belong to this season."})
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValidationError({"ends_at": "End time must be later than start time."})
        if self.is_completed and (not self.teacher_id or not self.hours):
            raise ValidationError("A completed class requires a teacher and teaching hours.")
        if self.is_completed and self.date and self.date > timezone.localdate():
            raise ValidationError({"date": "A future class cannot be marked completed."})
        if self.season_id and self.date and not (self.season.starts_on <= self.date <= self.season.ends_on):
            raise ValidationError({"date": "Session date must be within the season dates."})

    def __str__(self):
        return f"{self.season.name} – Session {self.session_number}"


class Attendance(models.Model):
    class Status(models.TextChoices):
        PRESENT = "PRESENT", "Present"
        ABSENT = "ABSENT", "Absent"
        LATE = "LATE", "Late"
        EXCUSED = "EXCUSED", "Excused absence"

    session = models.ForeignKey(ClassSession, on_delete=models.CASCADE, related_name="attendance_records")
    enrollment = models.ForeignKey(Enrollment, on_delete=models.CASCADE, related_name="attendance_records")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PRESENT)
    note = models.CharField(max_length=300, blank=True)
    marked_at = models.DateTimeField(auto_now=True)
    marked_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="marked_formation_attendance")

    class Meta:
        ordering = ["enrollment__student__user__last_name", "enrollment__student__user__first_name"]
        constraints = [
            models.UniqueConstraint(fields=["session", "enrollment"], name="unique_attendance_per_session_enrollment"),
        ]

    def clean(self):
        super().clean()
        if self.session_id and self.enrollment_id and self.session.season_id != self.enrollment.season_id:
            raise ValidationError("The session and enrollment must belong to the same season.")
        if self.session_id and self.enrollment_id and self.session.group_id and self.session.group_id != self.enrollment.group_id:
            raise ValidationError("The student does not belong to this class group.")

    def __str__(self):
        return f"{self.enrollment} – {self.session}: {self.get_status_display()}"
