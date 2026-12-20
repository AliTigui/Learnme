from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db.models import Q
from django.db.models.deletion import ProtectedError
from django.utils import timezone

from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

from rest_framework.views import APIView

from .models import Task, Reminder

from .serializers import (
    TaskSerializer,
    ReminderSerializer,
    GroupSerializer,
    WorkerSerializer,
)


User = get_user_model()


# -------------------------
# PERMISSIONS
# -------------------------

class IsWorker(BasePermission):

    def has_permission(self, request, view):

        return bool(
            request.user
            and request.user.is_authenticated
            and (request.user.is_staff or request.user.is_superuser)
        )


class IsSuperUser(BasePermission):

    def has_permission(self, request, view):

        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_superuser
        )


# -------------------------
# TASK VIEWSET
# -------------------------

class TaskViewSet(viewsets.ModelViewSet):

    serializer_class = TaskSerializer

    def get_permissions(self):

        # Only superusers can create, edit or delete tasks.
        if self.action in (
            "create",
            "update",
            "partial_update",
            "destroy",
        ):
            return [IsSuperUser()]

        # Staff can list, retrieve and complete visible tasks.
        return [IsWorker()]

    def get_queryset(self):

        user = self.request.user

        queryset = Task.objects.select_related(
            "assigned_to",
            "assigned_group",
            "created_by",
            "completed_by",
        )

        # Superusers can access all tasks.
        if not user.is_superuser:

            # Staff can only see tasks assigned to them
            # or to one of their groups.
            queryset = queryset.filter(
                Q(assigned_to=user) |
                Q(assigned_group__in=user.groups.all())
            ).distinct()

        # Default: show unfinished tasks.
        status_filter = self.request.query_params.get(
            "status",
            "pending"
        )

        if status_filter == "pending":
            queryset = queryset.filter(is_completed=False)

        elif status_filter == "done":
            queryset = queryset.filter(is_completed=True)

        elif status_filter != "all":
            raise ValidationError({
                "status": "Use pending, done or all."
            })

        # Optional group filter.
        group_id = self.request.query_params.get("group")

        if group_id:

            try:
                group_id = int(group_id)
            except ValueError:
                raise ValidationError({
                    "group": "Invalid group ID."
                })

            # Staff cannot filter by a group they do not belong to.
            if (
                not user.is_superuser
                and not user.groups.filter(pk=group_id).exists()
            ):
                return queryset.none()

            queryset = queryset.filter(
                assigned_group_id=group_id
            )

        return queryset

    def perform_create(self, serializer):

        serializer.save(created_by=self.request.user)

    # -------------------------
    # MARK TASK AS DONE
    # -------------------------

    @action(
        detail=True,
        methods=["post"],
        url_path="mark-done"
    )
    def mark_done(self, request, pk=None):

        task = self.get_object()

        if task.is_completed:
            return Response({
                "detail": "This task is already completed."
            })

        task.is_completed = True
        task.completed_at = timezone.now()
        task.completed_by = request.user

        task.save(update_fields=[
            "is_completed",
            "completed_at",
            "completed_by",
        ])

        return Response(self.get_serializer(task).data)


# -------------------------
# REMINDER VIEWSET
# -------------------------

class ReminderViewSet(viewsets.ModelViewSet):

    serializer_class = ReminderSerializer

    permission_classes = [IsWorker]

    def get_queryset(self):

        user = self.request.user

        queryset = Reminder.objects.select_related("user")

        # Superusers can manage all reminders.
        if not user.is_superuser:

            # Staff can only access their own reminders.
            queryset = queryset.filter(user=user)

        # Default: show unfinished reminders.
        status_filter = self.request.query_params.get(
            "status",
            "pending"
        )

        if status_filter == "pending":
            queryset = queryset.filter(is_completed=False)

        elif status_filter == "done":
            queryset = queryset.filter(is_completed=True)

        elif status_filter != "all":
            raise ValidationError({
                "status": "Use pending, done or all."
            })

        return queryset

    def perform_create(self, serializer):

        # Staff always create reminders for themselves.
        if not self.request.user.is_superuser:

            serializer.save(user=self.request.user)

        else:

            # Superusers can create reminders for other staff.
            user = serializer.validated_data.get(
                "user",
                self.request.user
            )

            serializer.save(user=user)


# -------------------------
# GROUP VIEWSET
# -------------------------

class GroupViewSet(viewsets.ModelViewSet):

    serializer_class = GroupSerializer

    permission_classes = [IsWorker]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsSuperUser()]
        return [IsWorker()]

    def perform_destroy(self, instance):
        try:
            instance.delete()
        except ProtectedError:
            raise ValidationError("Reassign this group's tasks before deleting it.")

    def get_queryset(self):

        user = self.request.user

        # Superusers can retrieve all groups.
        if user.is_superuser:
            return Group.objects.all().order_by("name")

        # Staff can only retrieve their own groups.
        return user.groups.all().order_by("name")


# -------------------------
# WORKER VIEWSET
# -------------------------

class WorkerViewSet(viewsets.ModelViewSet):

    serializer_class = WorkerSerializer

    permission_classes = [IsSuperUser]

    def get_queryset(self):
        qs = User.objects.filter(is_staff=True).select_related("worker_profile").prefetch_related("worker_payments_received").order_by("username")
        status = self.request.query_params.get("status")
        role = self.request.query_params.get("role")
        q = self.request.query_params.get("search")
        if status == "active":
            qs = qs.filter(is_active=True)
        elif status == "inactive":
            qs = qs.filter(is_active=False)
        if role:
            qs = qs.filter(worker_profile__role__icontains=role)
        if q:
            qs = qs.filter(Q(username__icontains=q) | Q(first_name__icontains=q) | Q(last_name__icontains=q) | Q(email__icontains=q) | Q(worker_profile__role__icontains=q) | Q(worker_profile__phone_number__icontains=q))
        return qs

    @action(detail=True, methods=["post"], url_path="payments")
    def add_payment(self, request, pk=None):
        worker = self.get_object()
        from .serializers import WorkerPaymentSerializer
        from .models import WorkerPayment
        amount = request.data.get("amount")
        note = request.data.get("note", "")
        paid_on = request.data.get("paid_on") or timezone.localdate()
        if not amount:
            return Response({"amount": "Amount is required."}, status=400)
        payment = WorkerPayment.objects.create(worker=worker, amount=amount, note=note, paid_on=paid_on, created_by=request.user)
        return Response(WorkerPaymentSerializer(payment).data, status=201)

    @action(detail=True, methods=["get"], url_path="payments")
    def list_payments(self, request, pk=None):
        worker = self.get_object()
        from .serializers import WorkerPaymentSerializer
        qs = worker.worker_payments_received.all()
        return Response(WorkerPaymentSerializer(qs, many=True).data)



class CurrentUserView(APIView):
    permission_classes = [IsWorker]

    def get(self, request):
        user = request.user

        return Response({
            "id": user.pk,
            "username": user.get_username(),
            "display_name": user.get_full_name() or user.get_username(),
            "is_staff": user.is_staff,
            "is_superuser": user.is_superuser,
        })
