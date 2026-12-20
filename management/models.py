from django.conf import settings
from django.contrib.auth.models import Group
from django.core.exceptions import ValidationError
from django.db import models
from django.utils import timezone


class Task(models.Model):

    name = models.CharField(max_length=200)

    description = models.TextField(blank=True)

    start_date = models.DateTimeField()

    end_date = models.DateTimeField()

    # A task is assigned to either one user or one group.
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="management_tasks",
        null=True,
        blank=True
    )

    assigned_group = models.ForeignKey(
        Group,
        on_delete=models.PROTECT,
        related_name="management_tasks",
        null=True,
        blank=True
    )

    is_completed = models.BooleanField(default=False)

    completed_at = models.DateTimeField(
        null=True,
        blank=True
    )

    completed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="management_tasks_completed",
        null=True,
        blank=True
    )

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="management_tasks_created"
    )

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["is_completed", "start_date"]

        constraints = [
            models.CheckConstraint(
                condition=(
                    (
                        models.Q(assigned_to__isnull=False) &
                        models.Q(assigned_group__isnull=True)
                    ) |
                    (
                        models.Q(assigned_to__isnull=True) &
                        models.Q(assigned_group__isnull=False)
                    )
                ),
                name="management_task_exactly_one_target"
            )
        ]

        indexes = [
            models.Index(
                fields=["assigned_to", "is_completed"],
                name="mgmt_task_user_done_idx"
            ),
            models.Index(
                fields=["assigned_group", "is_completed"],
                name="mgmt_task_group_done_idx"
            )
        ]

    def clean(self):
        super().clean()

        errors = {}

        # Exactly one assignment target is required.
        if bool(self.assigned_to_id) == bool(self.assigned_group_id):
            errors["assigned_to"] = (
                "Assign the task to either one user or one group, not both."
            )

        if (
            self.start_date and
            self.end_date and
            self.end_date < self.start_date
        ):
            errors["end_date"] = (
                "The end date cannot be earlier than the start date."
            )

        if errors:
            raise ValidationError(errors)

    def __str__(self):
        return self.name


class Reminder(models.Model):

    name = models.CharField(max_length=200)

    description = models.TextField(blank=True)

    # The user who owns this reminder.
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="management_reminders"
    )

    created_at = models.DateTimeField(auto_now_add=True)

    # Optional deadline.
    due_date = models.DateTimeField(
        null=True,
        blank=True
    )

    is_completed = models.BooleanField(default=False)

    completed_at = models.DateTimeField(
        null=True,
        blank=True
    )

    class Meta:
        ordering = ["is_completed", "due_date", "-created_at"]

        indexes = [
            models.Index(
                fields=["user", "is_completed"],
                name="mgmt_reminder_user_done"
            )
        ]

    def save(self, *args, **kwargs):

        if self.is_completed:
            if self.completed_at is None:
                self.completed_at = timezone.now()
        else:
            self.completed_at = None

        # Keep completed_at synchronized even when update_fields is used.
        if kwargs.get("update_fields") is not None:
            kwargs["update_fields"] = (
                set(kwargs["update_fields"]) | {"completed_at"}
            )

        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} - {self.user}"

class WorkerProfile(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        INACTIVE = "INACTIVE", "Inactive"
        SUSPENDED = "SUSPENDED", "Suspended"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="worker_profile",
    )
    phone_number = models.CharField(max_length=40, blank=True)
    role = models.CharField(max_length=120, blank=True, help_text="Role in the company (free text).")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["user__username"]

    def __str__(self):
        return f"{self.user} ({self.role or 'Worker'})"


class WorkerPayment(models.Model):
    worker = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="worker_payments_received",
    )
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    paid_on = models.DateField(default=timezone.localdate)
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="worker_payments_created",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-paid_on", "-id"]

    def __str__(self):
        return f"{self.worker} {self.amount}"
