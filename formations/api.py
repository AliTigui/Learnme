from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q, Sum, Count
from django.db.models.deletion import ProtectedError
from django.utils.dateparse import parse_date
from django.shortcuts import get_object_or_404
from django.utils import timezone

from rest_framework import filters, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticated, SAFE_METHODS
from rest_framework.response import Response
from rest_framework.views import APIView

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
    Season,
    SeasonGroup,
    StudentProfile,
    Tag,
    Teacher,
    WishlistEntry,
)
from .serializers import (
    AttendanceSerializer,
    CategorySerializer,
    ClassSessionSerializer,
    EnrollmentSerializer,
    EnrollmentStatusChangeSerializer,
    EnrollmentStatusHistorySerializer,
    FormationSerializer,
    FormationDetailSerializer,
    FormationComponentSerializer,
    PaymentSerializer,
    ProgramSerializer,
    ProgramCardSerializer,
    ProgramDetailSerializer,
    public_seasons,
    SeasonSerializer,
    SeasonGroupSerializer,
    StudentCreateSerializer,
    StudentProfileSerializer,
    StudentProfileUpdateSerializer,
    StudentRegistrationSerializer,
    TagSerializer,
    TeacherSerializer,
    WishlistEntrySerializer,
)

User = get_user_model()
from .learning import enrollment_sessions, issue_certificate, learning_progress, certificate_data, generate_group_schedule


class IsWorker(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


class IsWorkerOrReadOnly(BasePermission):
    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        user = request.user
        return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


class IsStudentAccount(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user and request.user.is_authenticated
            and not request.user.is_staff
            and not request.user.is_superuser
            and hasattr(request.user, "student_profile")
        )

class TeacherViewSet(viewsets.ModelViewSet):
    queryset = Teacher.objects.all()
    serializer_class = TeacherSerializer
    permission_classes = [IsWorker]
    filter_backends = [filters.SearchFilter]
    search_fields = ["name", "email", "phone"]

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            raise ValidationError("This teacher has formations or classes. Archive the teacher instead.")

    @action(detail=False, methods=["get"], url_path="hours")
    def hours(self, request):
        sessions = ClassSession.objects.select_related("teacher", "season__formation", "season__program")
        teacher_id = request.query_params.get("teacher")
        if teacher_id:
            if not teacher_id.isascii() or not teacher_id.isdigit() or len(teacher_id) > 18:
                raise ValidationError({"teacher": "Choose a valid teacher."})
            sessions = sessions.filter(teacher_id=teacher_id)
        dates = {}
        for key in ("from", "to"):
            value = request.query_params.get(key)
            if value:
                try:
                    dates[key] = parse_date(value)
                except ValueError:
                    dates[key] = None
                if dates[key] is None:
                    raise ValidationError({key: "Use a valid YYYY-MM-DD date."})
        if dates.get("from") and dates.get("to") and dates["from"] > dates["to"]:
            raise ValidationError("The end date must be on or after the start date.")
        if dates.get("from"):
            sessions = sessions.filter(date__gte=dates["from"])
        if dates.get("to"):
            sessions = sessions.filter(date__lte=dates["to"])
        completed = sessions.filter(is_completed=True, teacher__isnull=False)
        totals = list(completed.values("teacher", "teacher__name").annotate(
            total_hours=Sum("hours"), class_count=Count("id"),
        ).order_by("teacher__name", "teacher"))
        total = completed.aggregate(hours=Sum("hours"))["hours"] or 0
        page = self.paginate_queryset(sessions.order_by("-date", "-id"))
        data = ClassSessionSerializer(page if page is not None else sessions, many=True).data
        response = self.get_paginated_response(data) if page is not None else Response({"results": data})
        response.data.update({"totals": totals, "total_hours": str(total), "completed_classes": completed.count()})
        return response


class CategoryViewSet(viewsets.ModelViewSet):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer
    permission_classes = [IsWorkerOrReadOnly]
    lookup_field = "slug"
    search_fields = ["name", "description"]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]


class TagViewSet(viewsets.ModelViewSet):
    queryset = Tag.objects.all()
    serializer_class = TagSerializer
    permission_classes = [IsWorkerOrReadOnly]
    lookup_field = "slug"
    search_fields = ["name"]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]


class FormationViewSet(viewsets.ModelViewSet):
    serializer_class = FormationSerializer
    lookup_field = "slug"
    permission_classes = [IsWorkerOrReadOnly]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["title", "short_description", "description", "categories__name", "tags__name"]
    ordering_fields = ["title", "price", "duration_hours", "created_at"]
    ordering = ["title"]

    def get_serializer_class(self):
        return FormationDetailSerializer if self.action == "retrieve" else FormationSerializer

    def get_queryset(self):
        queryset = Formation.objects.prefetch_related(
            "categories", "tags", "programs", "components__product"
        ).select_related("teacher")
        user = self.request.user
        if not (user.is_authenticated and (user.is_staff or user.is_superuser)):
            queryset = queryset.filter(is_published=True)

        category = self.request.query_params.get("category")
        tag = self.request.query_params.get("tag")
        level = self.request.query_params.get("level")
        program = self.request.query_params.get("program")

        if category:
            if category.isdigit():
                queryset = queryset.filter(Q(categories__id=int(category)) | Q(categories__slug=category))
            else:
                queryset = queryset.filter(categories__slug=category)
        if tag:
            if tag.isdigit():
                queryset = queryset.filter(Q(tags__id=int(tag)) | Q(tags__slug=tag))
            else:
                queryset = queryset.filter(tags__slug=tag)
        if level:
            queryset = queryset.filter(level=level)
        if program:
            queryset = queryset.filter(programs__id=program)
        return queryset.distinct()

    @action(detail=True, methods=["get"], url_path="components")
    def components(self, request, slug=None):
        """Return the store kit linked to this formation."""
        formation = self.get_object()
        rows = formation.components.select_related("product").all()
        return Response(FormationComponentSerializer(rows, many=True).data)


class ProgramViewSet(viewsets.ModelViewSet):
    serializer_class = ProgramSerializer
    lookup_field = "slug"
    permission_classes = [IsWorkerOrReadOnly]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["title", "title_ar", "summary", "summary_ar", "description", "formations__title", "categories__name"]
    ordering_fields = ["title", "price", "created_at"]
    ordering = ["title"]

    def get_serializer_class(self):
        if self.action == "retrieve":
            return ProgramDetailSerializer
        if self.action == "list" and not (self.request.user.is_staff or self.request.user.is_superuser):
            return ProgramCardSerializer
        return ProgramSerializer

    def get_queryset(self):
        queryset = Program.objects.prefetch_related("formation_links__formation", "categories")
        user = self.request.user
        if not (user.is_authenticated and (user.is_staff or user.is_superuser)):
            queryset = queryset.filter(is_published=True)
        category = self.request.query_params.get("category")
        if category:
            if category.isdigit():
                queryset = queryset.filter(Q(categories__id=int(category)) | Q(categories__slug=category))
            else:
                queryset = queryset.filter(categories__slug=category)
        return queryset.distinct()


class StudentRegistrationView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = StudentRegistrationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        profile = serializer.save()
        return Response(StudentProfileSerializer(profile).data, status=status.HTTP_201_CREATED)


class StudentMeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        profile = get_object_or_404(StudentProfile.objects.select_related("user"), user=request.user)
        return Response(StudentProfileSerializer(profile).data)


class StudentViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    permission_classes = [IsWorker]
    queryset = StudentProfile.objects.select_related("user").prefetch_related("wishlist_entries__formation", "wishlist_entries__program").all()

    def get_serializer_class(self):
        if self.action == "create":
            return StudentCreateSerializer
        if self.action in ("update", "partial_update"):
            return StudentProfileUpdateSerializer
        return StudentProfileSerializer


class WishlistViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = WishlistEntrySerializer
    permission_classes = [IsStudentAccount]

    def get_queryset(self):
        return WishlistEntry.objects.filter(
            student=self.request.user.student_profile
        ).select_related("formation", "program")

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        entry, created = WishlistEntry.objects.get_or_create(
            student=request.user.student_profile,
            formation=serializer.validated_data.get("formation"),
            program=serializer.validated_data.get("program"),
        )
        return Response(self.get_serializer(entry).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)




class SeasonGroupViewSet(viewsets.ModelViewSet):
    serializer_class = SeasonGroupSerializer
    permission_classes = [IsWorkerOrReadOnly]

    def get_queryset(self):
        queryset = SeasonGroup.objects.select_related("season")
        if not (self.request.user.is_authenticated and (self.request.user.is_staff or self.request.user.is_superuser)):
            queryset = queryset.filter(season__in=public_seasons(Season.objects.all()), status__in=["OPEN", "ACTIVE"])
        if self.request.query_params.get("season"):
            queryset = queryset.filter(season_id=self.request.query_params["season"])
        return queryset

    def _expand_season_capacity(self, season):
        total = season.groups.exclude(status="CANCELLED").aggregate(total=Sum("capacity"))["total"] or 0
        if total > 32767:
            raise ValidationError({"capacity": "Total group capacity cannot exceed 32767."})
        if total > season.capacity:
            season.capacity = total
            season.save(update_fields=["capacity", "updated_at"])

    @transaction.atomic
    def perform_create(self, serializer):
        season = Season.objects.select_for_update().get(pk=serializer.validated_data["season"].pk)
        serializer.save()
        self._expand_season_capacity(season)

    @transaction.atomic
    def perform_update(self, serializer):
        season = Season.objects.select_for_update().get(pk=serializer.instance.season_id)
        # Assignments lock the same season; recheck occupancy after acquiring it.
        serializer.validate(serializer.validated_data)
        serializer.save()
        self._expand_season_capacity(season)

    def perform_destroy(self, instance):
        if instance.enrollments.exists() or instance.class_sessions.exists():
            raise ValidationError("A group with students or classes cannot be deleted.")
        if instance.season.groups.exclude(pk=instance.pk).count() == 0:
            raise ValidationError("A season must have at least one group.")
        instance.delete()

    @action(detail=True, methods=["post"], url_path="generate-schedule", permission_classes=[IsWorker])
    @transaction.atomic
    def generate_schedule(self, request, pk=None):
        group = SeasonGroup.objects.select_for_update().select_related("season").get(pk=self.get_object().pk)
        created = generate_group_schedule(
            group,
            weekday=request.data.get("weekday"),
            starts_at=request.data.get("starts_at"),
            ends_at=request.data.get("ends_at"),
            replace_future=str(request.data.get("replace_future", "false")).lower() in ("1", "true", "yes"),
        )
        return Response({"created_sessions": created, "group": SeasonGroupSerializer(group).data})


class SeasonViewSet(viewsets.ModelViewSet):
    serializer_class = SeasonSerializer
    permission_classes = [IsWorkerOrReadOnly]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name", "formation__title", "program__title"]
    ordering_fields = ["starts_on", "ends_on", "capacity", "created_at"]
    ordering = ["starts_on"]

    def get_queryset(self):
        queryset = Season.objects.select_related("formation", "program", "created_by", "started_by")
        user = self.request.user
        if not (user.is_authenticated and (user.is_staff or user.is_superuser)):
            queryset = public_seasons(queryset)
        status_filter = self.request.query_params.get("status")
        if status_filter:
            queryset = queryset.filter(status=status_filter.upper())
        formation_id = self.request.query_params.get("formation")
        program_id = self.request.query_params.get("program")
        if formation_id:
            queryset = queryset.filter(formation_id=formation_id)
        if program_id:
            queryset = queryset.filter(program_id=program_id)
        return queryset

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    @action(detail=True, methods=["post"], permission_classes=[IsWorker])
    def start(self, request, pk=None):
        force = str(request.data.get("force", "false")).lower() in ("1", "true", "yes")
        with transaction.atomic():
            season = Season.objects.select_for_update().get(pk=self.get_object().pk)
            if season.status != Season.Status.OPEN:
                raise ValidationError("Only an open season can be started.")
            confirmed = season.confirmed_count
            if confirmed == 0:
                raise ValidationError("At least one confirmed student is required to start a season.")
            if confirmed < season.capacity and not force:
                raise ValidationError({
                    "detail": "The season has not reached capacity. Send force=true to start it anyway.",
                    "confirmed_students": confirmed,
                    "capacity": season.capacity,
                    "remaining_places": season.capacity - confirmed,
                })
            season.status = Season.Status.STARTED
            season.force_started = confirmed < season.capacity
            season.started_at = timezone.now()
            season.started_by = request.user
            season.save(update_fields=["status", "force_started", "started_at", "started_by", "updated_at"])
            season.groups.filter(status="OPEN").update(status="ACTIVE")

            # Starting the season moves all paid/confirmed students into the class.
            confirmed_enrollments = list(
                season.enrollments.filter(status__in=[Enrollment.Status.CONFIRMED, Enrollment.Status.ENTRANCE_PAID])
            )
            for enrollment in confirmed_enrollments:
                old_status = enrollment.status
                enrollment.status = Enrollment.Status.IN_PROGRESS
                enrollment.save(update_fields=["status", "updated_at"])
                note = "Season started."
                if old_status == Enrollment.Status.ENTRANCE_PAID:
                    note = "Season started. Entrance fee is paid and the remaining balance is still due."
                EnrollmentStatusHistory.objects.create(
                    enrollment=enrollment,
                    old_status=old_status,
                    new_status=Enrollment.Status.IN_PROGRESS,
                    note=note,
                    changed_by=request.user,
                )
        return Response(self.get_serializer(season).data)

    @action(detail=True, methods=["get"], permission_classes=[IsWorker])
    def roster(self, request, pk=None):
        season = self.get_object()
        enrollments = season.enrollments.select_related("student__user").all()
        serializer = EnrollmentSerializer(enrollments, many=True, context=self.get_serializer_context())
        return Response(serializer.data)

    @action(detail=True, methods=["get"], permission_classes=[IsWorker], url_path="components")
    def components(self, request, pk=None):
        """Aggregate the store kit needed to prepare this season or class."""
        season = self.get_object()
        required = {}
        if season.formation_id:
            rows = season.formation.components.select_related("product").all()
        elif season.program_id:
            rows = FormationComponent.objects.filter(
                formation__program_links__program=season.program
            ).select_related("product")
        else:
            rows = FormationComponent.objects.none()

        for row in rows:
            key = row.product_id
            if key not in required:
                required[key] = {
                    "product_id": row.product_id,
                    "product_name": row.product.name,
                    "product_name_ar": row.product.name_ar,
                    "product_reference": row.product.reference,
                    "product_image": row.product.image.url if row.product.image else None,
                    "product_price": str(row.product.price),
                    "quantity_per_student": 0,
                    "is_optional": row.is_optional,
                    "note": row.note,
                    "note_ar": row.note_ar,
                    "available_quantity": row.product.quantity,
                }
            required[key]["quantity_per_student"] += row.quantity
            # A component is optional only when every linked row is optional.
            required[key]["is_optional"] = required[key]["is_optional"] and row.is_optional

        students = max(season.confirmed_count, 1)
        result = []
        for row in required.values():
            required_total = row["quantity_per_student"] * students
            row["confirmed_students"] = season.confirmed_count
            row["required_total"] = required_total
            row["is_available"] = row["available_quantity"] >= required_total
            result.append(row)
        result.sort(key=lambda item: (item["is_optional"], item["product_name"].lower()))
        return Response({
            "season": season.id,
            "season_name": season.name,
            "season_name_ar": season.name_ar,
            "target_title": season.target_title,
            "target_title_ar": season.target_title_ar,
            "confirmed_students": season.confirmed_count,
            "components": result,
        })


class EnrollmentViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = EnrollmentSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        queryset = Enrollment.objects.select_related("student__user", "season", "season__formation", "season__program", "group", "certificate").prefetch_related("payments", "courses")
        if self.request.user.is_staff or self.request.user.is_superuser:
            return queryset
        profile = get_object_or_404(StudentProfile, user=self.request.user)
        return queryset.filter(student=profile)

    def perform_create(self, serializer):
        if self.request.user.is_staff or self.request.user.is_superuser:
            student = serializer.validated_data.get("student")
            if student is None:
                raise ValidationError({"student_id": "A student must be selected by staff."})
        else:
            student = get_object_or_404(StudentProfile, user=self.request.user)
        season = serializer.validated_data["season"]
        with transaction.atomic():
            season = Season.objects.select_for_update().get(pk=season.pk)
            if Enrollment.objects.filter(student=student, season=season).exists():
                raise ValidationError({"season": "You have already applied to this season."})
            serializer.validate_season(season)
            group = serializer.validated_data.get("group")
            if group is None:
                groups = list(season.groups.filter(status__in=["OPEN", "ACTIVE"]))
                if len(groups) == 1:
                    group = groups[0]
            if group:
                group.refresh_from_db()
                if group.season_id != season.pk or group.status not in ["OPEN", "ACTIVE"] or group.remaining_places <= 0:
                    raise ValidationError({"group": "This group is not accepting students."})
            enrollment = serializer.save(
                student=student,
                group=group,
                price_at_enrollment=season.effective_price,
                entrance_fee_at_enrollment=season.effective_entrance_fee,
            )
            # One program application covers its complete course list and program fee.
            enrollment.courses.set(
                season.program.formations.all() if season.program_id else [season.formation]
            )
            EnrollmentStatusHistory.objects.create(
                enrollment=enrollment,
                old_status="",
                new_status=Enrollment.Status.APPLIED,
                note="Application created.",
                changed_by=self.request.user,
            )

    @action(detail=True, methods=["post"], url_path="change-status", permission_classes=[IsWorker])
    @transaction.atomic
    def change_status(self, request, pk=None):
        enrollment = self.get_object()
        Season.objects.select_for_update().get(pk=enrollment.season_id)
        enrollment = Enrollment.objects.select_for_update().get(pk=enrollment.pk)
        data = EnrollmentStatusChangeSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        new_status = data.validated_data["status"]
        note = data.validated_data.get("note", "")
        old_status = enrollment.status
        if new_status == old_status:
            if new_status == Enrollment.Status.COMPLETED:
                issue_certificate(enrollment, request.user)
            return Response(self.get_serializer(enrollment).data)

        transitions = {
            Enrollment.Status.APPLIED: {Enrollment.Status.CONTACTED, Enrollment.Status.SELECTED, Enrollment.Status.REJECTED, Enrollment.Status.WITHDRAWN},
            Enrollment.Status.CONTACTED: {Enrollment.Status.SELECTED, Enrollment.Status.REJECTED, Enrollment.Status.WITHDRAWN},
            Enrollment.Status.SELECTED: {Enrollment.Status.PAYMENT_PENDING, Enrollment.Status.REJECTED, Enrollment.Status.WITHDRAWN},
            Enrollment.Status.PAYMENT_PENDING: {Enrollment.Status.ENTRANCE_PAID, Enrollment.Status.CONFIRMED, Enrollment.Status.REJECTED, Enrollment.Status.WITHDRAWN},
            Enrollment.Status.ENTRANCE_PAID: {Enrollment.Status.CONFIRMED, Enrollment.Status.WITHDRAWN, Enrollment.Status.LEFT},
            Enrollment.Status.CONFIRMED: {Enrollment.Status.IN_PROGRESS, Enrollment.Status.LEFT, Enrollment.Status.COMPLETED},
            Enrollment.Status.IN_PROGRESS: {Enrollment.Status.LEFT, Enrollment.Status.COMPLETED},
            Enrollment.Status.LEFT: {Enrollment.Status.IN_PROGRESS},
        }
        if new_status not in transitions.get(old_status, set()):
            raise ValidationError(f"Cannot change status from {old_status} to {new_status}.")
        if new_status == Enrollment.Status.CONFIRMED and not enrollment.is_fully_paid:
            raise ValidationError("The enrollment cannot be confirmed until the full price has been paid.")
        if new_status == Enrollment.Status.ENTRANCE_PAID:
            if enrollment.entrance_fee_at_enrollment <= 0:
                raise ValidationError("This formation or program has no entrance fee.")
            if enrollment.amount_paid < enrollment.entrance_fee_at_enrollment:
                raise ValidationError("The entrance fee has not been paid yet.")
            if enrollment.is_fully_paid:
                raise ValidationError("The full price is already paid. Confirm the enrollment instead.")
        if new_status == Enrollment.Status.COMPLETED:
            if enrollment.season.groups.exists() and not enrollment.group_id:
                raise ValidationError("Assign the student to a group before completing their enrollment.")
            sessions = enrollment_sessions(enrollment)
            if not sessions.exists() or sessions.filter(is_completed=False).exists():
                raise ValidationError("Complete all scheduled classes for this student before issuing their certificate.")
        if old_status in ["REJECTED", "WITHDRAWN", "LEFT"] and enrollment.group_id:
            if enrollment.group.remaining_places <= 0 or enrollment.group.status not in ["OPEN", "ACTIVE"]:
                raise ValidationError("The student's group is no longer accepting students.")
        with transaction.atomic():
            enrollment.status = new_status
            enrollment.save(update_fields=["status", "updated_at"])
            EnrollmentStatusHistory.objects.create(
                enrollment=enrollment, old_status=old_status, new_status=new_status,
                note=note, changed_by=request.user,
            )
            if new_status == Enrollment.Status.COMPLETED:
                issue_certificate(enrollment, request.user)
        return Response(self.get_serializer(enrollment).data)

    @action(detail=True, methods=["get"])
    def learning(self, request, pk=None):
        return Response(learning_progress(self.get_object()))

    @action(detail=True, methods=["post"], url_path="assign-group", permission_classes=[IsWorker])
    @transaction.atomic
    def assign_group(self, request, pk=None):
        enrollment = self.get_object()
        Season.objects.select_for_update().get(pk=enrollment.season_id)
        enrollment = Enrollment.objects.select_for_update().get(pk=enrollment.pk)
        try:
            group_id = int(request.data.get("group"))
        except (ValueError, TypeError):
            raise ValidationError({"group": "Choose a valid group."})
        group = get_object_or_404(SeasonGroup, pk=group_id, season=enrollment.season)
        if enrollment.group_id == group.pk:
            return Response(self.get_serializer(enrollment).data)
        if enrollment.status == Enrollment.Status.COMPLETED or enrollment.attendance_records.filter(session__group__isnull=False).exists():
            raise ValidationError("A student with group attendance or a completed enrollment cannot change groups.")
        if group.status not in ["OPEN", "ACTIVE"] or group.remaining_places <= 0:
            raise ValidationError("This group is not accepting students.")
        enrollment.group = group
        enrollment.save(update_fields=["group", "updated_at"])
        return Response(self.get_serializer(enrollment).data)

    @action(detail=True, methods=["post"], url_path="issue-certificate", permission_classes=[IsWorker])
    @transaction.atomic
    def issue_certificate(self, request, pk=None):
        enrollment = Enrollment.objects.select_for_update().get(pk=self.get_object().pk)
        return Response(certificate_data(issue_certificate(enrollment, request.user)))

    @action(detail=True, methods=["get"], permission_classes=[IsWorker])
    def history(self, request, pk=None):
        enrollment = self.get_object()
        records = enrollment.status_history.select_related("changed_by")
        return Response(EnrollmentStatusHistorySerializer(records, many=True).data)


class PaymentViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = PaymentSerializer
    queryset = Payment.objects.select_related("enrollment__student__user", "enrollment__season", "received_by")

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsWorker()]
        return [IsAuthenticated()]

    def get_queryset(self):
        queryset = super().get_queryset()
        if not (self.request.user.is_staff or self.request.user.is_superuser):
            profile = get_object_or_404(StudentProfile, user=self.request.user)
            queryset = queryset.filter(enrollment__student=profile)
        return queryset

    def perform_create(self, serializer):
        enrollment = serializer.validated_data["enrollment"]
        payable = (
            Enrollment.Status.SELECTED,
            Enrollment.Status.PAYMENT_PENDING,
            Enrollment.Status.ENTRANCE_PAID,
            Enrollment.Status.CONFIRMED,
            Enrollment.Status.IN_PROGRESS,
        )
        if enrollment.status not in payable:
            raise ValidationError("Payments can only be recorded for selected students awaiting payment or confirmed students.")
        kind = serializer.validated_data.get("kind", Payment.Kind.PAYMENT)
        if kind == Payment.Kind.ENTRANCE_FEE and enrollment.entrance_fee_due <= 0:
            raise ValidationError({"kind": "The entrance fee is already covered. Record the remaining balance or the total payment."})
        if kind == Payment.Kind.BALANCE and enrollment.entrance_fee_due > 0:
            raise ValidationError({"kind": "Record the entrance fee before the remaining balance."})
        with transaction.atomic():
            serializer.save(received_by=self.request.user)
            enrollment.refresh_from_db()
            old_status = enrollment.status
            new_status = None
            note = ""
            if enrollment.is_fully_paid and old_status in (
                Enrollment.Status.SELECTED, Enrollment.Status.PAYMENT_PENDING, Enrollment.Status.ENTRANCE_PAID,
            ):
                new_status = Enrollment.Status.CONFIRMED
                note = "Total payment received."
            elif (
                enrollment.payment_status == "ENTRANCE_PAID"
                and old_status in (Enrollment.Status.SELECTED, Enrollment.Status.PAYMENT_PENDING)
            ):
                new_status = Enrollment.Status.ENTRANCE_PAID
                note = "Entrance fee received. The remaining balance can be paid later."
            if new_status:
                enrollment.status = new_status
                enrollment.save(update_fields=["status", "updated_at"])
                EnrollmentStatusHistory.objects.create(
                    enrollment=enrollment, old_status=old_status,
                    new_status=new_status, note=note, changed_by=self.request.user,
                )


class ClassSessionViewSet(viewsets.ModelViewSet):
    serializer_class = ClassSessionSerializer
    queryset = ClassSession.objects.select_related("season__formation", "season__program", "teacher").all()
    permission_classes = [IsWorker]
    filter_backends = [filters.OrderingFilter]
    ordering_fields = ["date", "session_number"]
    ordering = ["date", "session_number"]

    def perform_create(self, serializer):
        serializer.save(updated_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(updated_by=self.request.user)

    def get_queryset(self):
        queryset = super().get_queryset()
        season_id = self.request.query_params.get("season")
        if season_id:
            queryset = queryset.filter(season_id=season_id)
        if self.request.query_params.get("group"):
            queryset = queryset.filter(group_id=self.request.query_params["group"])
        return queryset


class AttendanceViewSet(viewsets.ModelViewSet):
    serializer_class = AttendanceSerializer
    permission_classes = [IsWorker]
    queryset = Attendance.objects.select_related(
        "session", "enrollment__student__user"
    ).prefetch_related("enrollment__payments")

    def get_queryset(self):
        queryset = super().get_queryset()
        session_id = self.request.query_params.get("session")
        enrollment_id = self.request.query_params.get("enrollment")
        season_id = self.request.query_params.get("season")
        if session_id:
            queryset = queryset.filter(session_id=session_id)
        if enrollment_id:
            queryset = queryset.filter(enrollment_id=enrollment_id)
        if season_id:
            queryset = queryset.filter(session__season_id=season_id)
        return queryset

    def perform_create(self, serializer):
        serializer.save(marked_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(marked_by=self.request.user)

    @action(detail=False, methods=["get"], permission_classes=[IsWorker], url_path="roster")
    def roster(self, request):
        """Return all enrolled students for a session, with existing attendance and payment summary."""
        session_id = request.query_params.get("session")
        if not session_id:
            raise ValidationError("session query parameter is required.")
        session = get_object_or_404(ClassSession, pk=session_id)
        # Students who are confirmed/in-progress for this season
        enrolled = Enrollment.objects.filter(
            season=session.season,
            status__in=["ENTRANCE_PAID", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "LEFT"]
        ).select_related("student__user").prefetch_related("payments")
        if session.group_id:
            enrolled = enrolled.filter(group_id=session.group_id)
        # Existing attendance records for this session
        existing = {a.enrollment_id: a for a in Attendance.objects.filter(session=session)}
        result = []
        for enrollment in enrolled:
            att = existing.get(enrollment.id)
            result.append({
                "enrollment_id": enrollment.id,
                "student_name": enrollment.student.user.get_full_name() or enrollment.student.user.username,
                "enrollment_status": enrollment.status,
                "amount_paid": str(enrollment.amount_paid),
                "balance_due": str(enrollment.balance_due),
                "payment_status": enrollment.payment_status,
                "price_at_enrollment": str(enrollment.price_at_enrollment),
                "entrance_fee_at_enrollment": str(enrollment.entrance_fee_at_enrollment),
                "attendance_id": att.id if att else None,
                "attendance_status": att.status if att else None,
                "attendance_note": att.note if att else "",
            })
        return Response(result)
