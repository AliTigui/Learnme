from django.contrib import admin

from .models import (
    Attendance,
    Category,
    ClassSession,
    Enrollment,
    EnrollmentStatusHistory,
    Formation,
    FormationComponent,
    Payment,
    Program,
    ProgramFormation,
    Season,
    SeasonGroup,
    Certificate,
    StudentProfile,
    Tag,
    WishlistEntry,
)


@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "name_ar", "slug")
    search_fields = ("name", "name_ar", "description", "description_ar")
    prepopulated_fields = {"slug": ("name",)}
    ordering = ("name",)


@admin.register(Tag)
class TagAdmin(admin.ModelAdmin):
    list_display = ("name", "name_ar", "slug")
    search_fields = ("name", "name_ar")
    prepopulated_fields = {"slug": ("name",)}
    ordering = ("name",)


class ProgramFormationInline(admin.TabularInline):
    model = ProgramFormation
    extra = 1
    autocomplete_fields = ("formation",)
    ordering = ("position",)


@admin.register(Program)
class ProgramAdmin(admin.ModelAdmin):
    list_display = ("title", "title_ar", "price", "entrance_fee", "is_published", "updated_at")
    list_filter = ("is_published", "categories")
    search_fields = ("title", "title_ar", "summary", "summary_ar", "description", "description_ar")
    filter_horizontal = ("categories",)
    prepopulated_fields = {"slug": ("title",)}
    inlines = (ProgramFormationInline,)
    readonly_fields = ("created_at", "updated_at")


class FormationComponentInline(admin.TabularInline):
    model = FormationComponent
    extra = 1
    autocomplete_fields = ("product",)
    fields = ("product", "quantity", "is_optional", "note", "note_ar")
    ordering = ("id",)


@admin.register(Formation)
class FormationAdmin(admin.ModelAdmin):
    list_display = ("title", "title_ar", "level", "duration_hours", "duration_weeks", "price", "entrance_fee", "is_published")
    list_filter = ("level", "is_published", "categories", "tags")
    search_fields = (
        "title", "title_ar", "short_description", "short_description_ar",
        "description", "description_ar",
    )
    prepopulated_fields = {"slug": ("title",)}
    filter_horizontal = ("categories", "tags")
    readonly_fields = ("created_at", "updated_at")
    inlines = (FormationComponentInline,)


@admin.register(StudentProfile)
class StudentProfileAdmin(admin.ModelAdmin):
    list_display = ("full_name", "username", "email", "phone_number", "created_at")
    search_fields = ("user__username", "user__first_name", "user__last_name", "user__email", "phone_number")
    readonly_fields = ("created_at", "updated_at")

    @admin.display(description="Student")
    def full_name(self, obj):
        return obj.user.get_full_name() or obj.user.username

    @admin.display(description="Username")
    def username(self, obj):
        return obj.user.username

    @admin.display(description="Email")
    def email(self, obj):
        return obj.user.email


class EnrollmentInline(admin.TabularInline):
    model = Enrollment
    extra = 0
    autocomplete_fields = ("student",)
    fields = ("student", "status", "price_at_enrollment", "applied_at")
    readonly_fields = ("student", "status", "price_at_enrollment", "applied_at")
    show_change_link = True

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(Season)
class SeasonAdmin(admin.ModelAdmin):
    list_display = (
        "name", "name_ar", "target", "starts_on", "ends_on", "capacity", "confirmed_count",
        "status", "force_started",
    )
    list_filter = ("status", "starts_on", "formation", "program")
    search_fields = (
        "name", "name_ar", "formation__title", "formation__title_ar",
        "program__title", "program__title_ar",
    )
    autocomplete_fields = ("formation", "program")
    readonly_fields = ("force_started", "started_at", "started_by", "created_by", "created_at", "updated_at")
    inlines = (EnrollmentInline,)
    date_hierarchy = "starts_on"

    @admin.display(description="Course / Program")
    def target(self, obj):
        return obj.target_title

    @admin.display(description="Confirmed")
    def confirmed_count(self, obj):
        return obj.confirmed_count

    def save_model(self, request, obj, form, change):
        if not change:
            obj.created_by = request.user
        super().save_model(request, obj, form, change)


class PaymentInline(admin.TabularInline):
    model = Payment
    extra = 0
    can_delete = False
    readonly_fields = ("amount", "kind", "method", "reference", "note", "received_at", "received_by")

    def has_add_permission(self, request, obj=None):
        return False


class EnrollmentStatusHistoryInline(admin.TabularInline):
    model = EnrollmentStatusHistory
    extra = 0
    can_delete = False
    readonly_fields = ("old_status", "new_status", "note", "changed_by", "changed_at")

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(Enrollment)
class EnrollmentAdmin(admin.ModelAdmin):
    list_display = ("student_name", "season", "status", "price_at_enrollment", "paid_total", "applied_at")
    list_filter = ("status", "season", "applied_at")
    search_fields = ("student__user__username", "student__user__first_name", "student__user__last_name", "student__user__email", "season__name")
    autocomplete_fields = ("student", "season")
    readonly_fields = (
        "student", "season", "status", "price_at_enrollment", "entrance_fee_at_enrollment", "applied_at",
        "updated_at", "paid_total", "balance_due", "courses",
    )
    inlines = (PaymentInline, EnrollmentStatusHistoryInline)

    def has_add_permission(self, request):
        # Enrollments are created through the API so capacity and history checks run.
        return False

    @admin.display(description="Student")
    def student_name(self, obj):
        return obj.student.user.get_full_name() or obj.student.user.username

    @admin.display(description="Paid")
    def paid_total(self, obj):
        return obj.amount_paid

    @admin.display(description="Balance")
    def balance_due(self, obj):
        return obj.balance_due


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ("enrollment", "amount", "kind", "method", "received_at", "received_by")
    list_filter = ("kind", "method", "received_at")
    search_fields = ("enrollment__student__user__username", "enrollment__student__user__email", "reference")
    autocomplete_fields = ("enrollment", "received_by")
    readonly_fields = ("amount", "kind", "method", "reference", "note", "received_at", "received_by")

    def has_add_permission(self, request):
        # Payments are recorded through the API so totals and status history stay synchronized.
        return False

    def has_change_permission(self, request, obj=None):
        if obj is not None:
            return False
        return super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(ClassSession)
class ClassSessionAdmin(admin.ModelAdmin):
    list_display = ("season", "group", "session_number", "date", "starts_at", "ends_at", "topic")
    list_filter = ("season", "group", "date")
    search_fields = ("season__name", "topic", "notes")
    autocomplete_fields = ("season",)


@admin.register(SeasonGroup)
class SeasonGroupAdmin(admin.ModelAdmin):
    list_display = ("name", "season", "capacity", "status")
    list_filter = ("season", "status")
    search_fields = ("name", "season__name")


@admin.register(Certificate)
class CertificateAdmin(admin.ModelAdmin):
    list_display = ("student_name", "course_title", "season_name", "issued_at")
    search_fields = ("student_name", "course_title")
    readonly_fields = ("token", "enrollment", "student_name", "course_title", "season_name", "group_name", "starts_on", "ends_on", "issued_at", "issued_by")

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Attendance)
class AttendanceAdmin(admin.ModelAdmin):
    list_display = ("student_name", "session", "status", "marked_at", "marked_by")
    list_filter = ("status", "session__season", "session__date")
    search_fields = ("enrollment__student__user__username", "enrollment__student__user__first_name", "enrollment__student__user__last_name")
    autocomplete_fields = ("session", "enrollment", "marked_by")
    readonly_fields = ("marked_at",)

    @admin.display(description="Student")
    def student_name(self, obj):
        user = obj.enrollment.student.user
        return user.get_full_name() or user.username


@admin.register(WishlistEntry)
class WishlistEntryAdmin(admin.ModelAdmin):
    list_display = ("student", "formation", "created_at")
    search_fields = ("student__user__username", "student__user__email", "formation__title")
    list_filter = ("created_at",)
    autocomplete_fields = ("student", "formation")


@admin.register(EnrollmentStatusHistory)
class EnrollmentStatusHistoryAdmin(admin.ModelAdmin):
    list_display = ("enrollment", "old_status", "new_status", "changed_by", "changed_at")
    list_filter = ("old_status", "new_status", "changed_at")
    search_fields = ("enrollment__student__user__username", "note")
    readonly_fields = ("enrollment", "old_status", "new_status", "note", "changed_by", "changed_at")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
