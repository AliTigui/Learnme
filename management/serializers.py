from django.contrib.auth import get_user_model

from rest_framework import serializers

from .models import Task, Reminder, WorkerProfile, WorkerPayment
from django.contrib.auth.models import Group


User = get_user_model()


# -------------------------
# TASK SERIALIZER
# -------------------------

class TaskSerializer(serializers.ModelSerializer):

    assigned_to_name = serializers.SerializerMethodField()

    assigned_group_name = serializers.CharField(
        source="assigned_group.name",
        read_only=True
    )

    created_by_name = serializers.CharField(
        source="created_by.username",
        read_only=True
    )

    completed_by_name = serializers.SerializerMethodField()

    class Meta:
        model = Task

        fields = [
            "id",
            "name",
            "description",
            "start_date",
            "end_date",
            "assigned_to",
            "assigned_to_name",
            "assigned_group",
            "assigned_group_name",
            "is_completed",
            "completed_at",
            "completed_by_name",
            "created_by_name",
            "created_at",
        ]

        read_only_fields = [
            "id",
            "is_completed",
            "completed_at",
            "created_at",
        ]

    def get_assigned_to_name(self, obj):

        if obj.assigned_to:
            return obj.assigned_to.get_full_name() or obj.assigned_to.username

        return None

    def get_completed_by_name(self, obj):

        if obj.completed_by:
            return (
                obj.completed_by.get_full_name()
                or obj.completed_by.username
            )

        return None

    def validate(self, attrs):

        assigned_to = attrs.get(
            "assigned_to",
            self.instance.assigned_to if self.instance else None
        )

        assigned_group = attrs.get(
            "assigned_group",
            self.instance.assigned_group if self.instance else None
        )

        # Exactly one assignment target is required.
        if bool(assigned_to) == bool(assigned_group):
            raise serializers.ValidationError(
                "Assign the task to either one user or one group, not both."
            )

        start_date = attrs.get(
            "start_date",
            self.instance.start_date if self.instance else None
        )

        end_date = attrs.get(
            "end_date",
            self.instance.end_date if self.instance else None
        )

        if start_date and end_date and end_date < start_date:
            raise serializers.ValidationError({
                "end_date": "The end date cannot be earlier than the start date."
            })

        return attrs


# -------------------------
# REMINDER SERIALIZER
# -------------------------

class ReminderSerializer(serializers.ModelSerializer):

    user_name = serializers.CharField(
        source="user.username",
        read_only=True
    )

    user = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_staff=True),
        required=False
    )

    class Meta:
        model = Reminder

        fields = [
            "id",
            "name",
            "description",
            "user",
            "user_name",
            "created_at",
            "due_date",
            "is_completed",
            "completed_at",
        ]

        read_only_fields = [
            "id",
            "created_at",
            "completed_at",
            "user_name",
        ]

    def get_fields(self):

        fields = super().get_fields()

        request = self.context.get("request")

        # Staff cannot assign reminders to other users.
        if request and not request.user.is_superuser:
            fields["user"].read_only = True

        return fields


# -------------------------
# GROUP SERIALIZER
# -------------------------

class GroupSerializer(serializers.ModelSerializer):
    member_ids = serializers.PrimaryKeyRelatedField(
        source="user_set", many=True, required=False,
        queryset=User.objects.filter(is_staff=True),
    )

    class Meta:
        model = Group
        fields = [
            "id",
            "name",
            "member_ids",
        ]


# -------------------------
# WORKER SERIALIZER
# -------------------------

class WorkerPaymentSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.username", read_only=True, default="")

    class Meta:
        model = WorkerPayment
        fields = ["id", "worker", "amount", "paid_on", "note", "created_by_name", "created_at"]
        read_only_fields = ["id", "worker", "created_by_name", "created_at"]


class WorkerSerializer(serializers.ModelSerializer):
    display_name = serializers.SerializerMethodField()
    phone_number = serializers.SerializerMethodField()
    role = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    notes = serializers.SerializerMethodField()
    total_paid = serializers.SerializerMethodField()
    payments = serializers.SerializerMethodField()

    password = serializers.CharField(write_only=True, required=False, allow_blank=False)
    first_name = serializers.CharField(required=False, allow_blank=True)
    last_name = serializers.CharField(required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    is_superuser = serializers.BooleanField(required=False)
    role_input = serializers.CharField(write_only=True, required=False, allow_blank=True)
    phone_number_input = serializers.CharField(write_only=True, required=False, allow_blank=True)
    status_input = serializers.CharField(write_only=True, required=False, allow_blank=True)
    notes_input = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = User
        fields = [
            "id", "username", "display_name", "first_name", "last_name", "email",
            "is_staff", "is_superuser", "is_active",
            "phone_number", "role", "status", "notes", "total_paid", "payments",
            "password", "role_input", "phone_number_input", "status_input", "notes_input",
        ]
        read_only_fields = ["id", "display_name", "phone_number", "role", "status", "notes", "total_paid", "payments", "is_staff"]

    def get_display_name(self, obj):
        return obj.get_full_name() or obj.username

    def _profile(self, obj):
        profile, _ = WorkerProfile.objects.get_or_create(user=obj)
        return profile

    def get_phone_number(self, obj):
        return getattr(getattr(obj, "worker_profile", None), "phone_number", "")

    def get_role(self, obj):
        return getattr(getattr(obj, "worker_profile", None), "role", "")

    def get_status(self, obj):
        p = getattr(obj, "worker_profile", None)
        if p:
            return p.status
        return "ACTIVE" if obj.is_active else "INACTIVE"

    def get_notes(self, obj):
        return getattr(getattr(obj, "worker_profile", None), "notes", "")

    def get_total_paid(self, obj):
        from django.db.models import Sum
        total = obj.worker_payments_received.aggregate(total=Sum("amount"))["total"]
        return str(total or "0.00")

    def get_payments(self, obj):
        qs = obj.worker_payments_received.all()[:20]
        return WorkerPaymentSerializer(qs, many=True).data

    def create(self, validated_data):
        password = validated_data.pop("password")
        role = validated_data.pop("role_input", "")
        phone = validated_data.pop("phone_number_input", "")
        status = validated_data.pop("status_input", "ACTIVE") or "ACTIVE"
        notes = validated_data.pop("notes_input", "")
        validated_data["is_staff"] = True
        validated_data.setdefault("is_active", status == "ACTIVE")
        user = User(**validated_data)
        user.set_password(password)
        user.save()
        WorkerProfile.objects.create(user=user, role=role, phone_number=phone, status=status, notes=notes)
        return user

    def update(self, instance, validated_data):
        password = validated_data.pop("password", None)
        role = validated_data.pop("role_input", None)
        phone = validated_data.pop("phone_number_input", None)
        status = validated_data.pop("status_input", None)
        notes = validated_data.pop("notes_input", None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        if status is not None:
            instance.is_active = status == "ACTIVE"
        if password:
            instance.set_password(password)
        instance.save()
        profile, _ = WorkerProfile.objects.get_or_create(user=instance)
        if role is not None: profile.role = role
        if phone is not None: profile.phone_number = phone
        if status is not None: profile.status = status
        if notes is not None: profile.notes = notes
        if any(v is not None for v in [role, phone, status, notes]):
            profile.save()
        return instance
