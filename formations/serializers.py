import json
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.text import slugify
from rest_framework import serializers

from stock.models import Product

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
    StudentProfile,
    Tag,
    Teacher,
    WishlistEntry,
)

User = get_user_model()

class TeacherSerializer(serializers.ModelSerializer):
    class Meta:
        model = Teacher
        fields = ["id", "name", "email", "phone", "is_active"]


class TaxonomySerializer(serializers.ModelSerializer):
    def validate(self, attrs):
        if not self.instance and not attrs.get("slug"):
            field = self.Meta.model._meta.get_field("slug")
            base = slugify(attrs.get("name", ""))[:field.max_length - 10] or "topic"
            slug = base
            while self.Meta.model.objects.filter(slug=slug).exists():
                slug = f"{base}-{uuid4().hex[:8]}"
            attrs["slug"] = slug
        return attrs


class CategorySerializer(TaxonomySerializer):
    class Meta:
        model = Category
        fields = ["id", "name", "name_ar", "slug", "description", "description_ar"]
        extra_kwargs = {"slug": {"required": False}}


class TagSerializer(TaxonomySerializer):
    class Meta:
        model = Tag
        fields = ["id", "name", "name_ar", "slug"]
        extra_kwargs = {"slug": {"required": False}}


class FormationComponentSerializer(serializers.ModelSerializer):
    product_id = serializers.PrimaryKeyRelatedField(
        source="product", queryset=Product.objects.all(), write_only=True
    )
    product_name = serializers.CharField(source="product.name", read_only=True)
    product_name_ar = serializers.CharField(source="product.name_ar", read_only=True)
    product_reference = serializers.CharField(source="product.reference", read_only=True)
    product_image = serializers.ImageField(source="product.image", read_only=True)
    product_price = serializers.DecimalField(
        source="product.price", max_digits=10, decimal_places=2, read_only=True
    )
    available_quantity = serializers.IntegerField(source="product.quantity", read_only=True)

    class Meta:
        model = FormationComponent
        fields = [
            "id", "product_id", "product", "product_name", "product_name_ar", "product_reference", "product_image",
            "product_price", "available_quantity", "quantity", "is_optional", "note", "note_ar", "created_at",
        ]
        read_only_fields = [
            "id", "product", "product_name", "product_name_ar", "product_reference", "product_image",
            "product_price", "available_quantity", "created_at",
        ]
        extra_kwargs = {"product": {"read_only": True}}


class ComponentItemsField(serializers.Field):
    """Accept component rows from multipart forms (JSON string) or JSON requests (list)."""

    def to_internal_value(self, data):
        if isinstance(data, str):
            if not data.strip():
                return []
            try:
                data = json.loads(data)
            except json.JSONDecodeError as exc:
                raise serializers.ValidationError("Send the component list as valid JSON.") from exc
        if not isinstance(data, list):
            raise serializers.ValidationError("Expected a list of component rows.")
        return data

    def to_representation(self, value):
        return value


def _replace_formation_components(formation, rows):
    """Replace a formation's kit with the supplied rows, validating products and quantities."""
    if rows is None:
        return
    prepared = []
    seen = set()
    for index, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise serializers.ValidationError({"component_items": f"Row {index} must be an object."})
        product_id = row.get("product_id", row.get("product"))
        try:
            product_id = int(product_id)
            quantity = int(row.get("quantity", 1))
        except (TypeError, ValueError) as exc:
            raise serializers.ValidationError(
                {"component_items": f"Row {index} needs a valid product and quantity."}
            ) from exc
        if quantity < 1:
            raise serializers.ValidationError(
                {"component_items": f"Row {index} quantity must be at least 1."}
            )
        if product_id in seen:
            raise serializers.ValidationError(
                {"component_items": f"Product {product_id} is listed more than once."}
            )
        product = Product.objects.filter(pk=product_id).first()
        if product is None:
            raise serializers.ValidationError(
                {"component_items": f"Product {product_id} does not exist in the store."}
            )
        seen.add(product_id)
        prepared.append(FormationComponent(
            formation=formation,
            product=product,
            quantity=quantity,
            is_optional=bool(row.get("is_optional", False)),
            note=str(row.get("note", ""))[:255],
            note_ar=str(row.get("note_ar", ""))[:255],
        ))
    FormationComponent.objects.filter(formation=formation).delete()
    FormationComponent.objects.bulk_create(prepared)



class RelatedListField(serializers.ListField):
    """Accept normal ID lists or JSON arrays in image-upload forms, including []."""

    def get_value(self, dictionary):
        value = dictionary.get(self.field_name)
        if isinstance(value, str) and value.startswith("["):
            try:
                return json.loads(value)
            except json.JSONDecodeError:
                raise serializers.ValidationError("Enter a valid list of IDs.")
        return super().get_value(dictionary)


class FormationSerializer(serializers.ModelSerializer):
    components = FormationComponentSerializer(many=True, read_only=True)
    component_items = ComponentItemsField(write_only=True, required=False)
    teacher_name = serializers.CharField(source="teacher.name", read_only=True, default="")
    categories = CategorySerializer(many=True, read_only=True)
    category_ids = RelatedListField(
        source="_categories", child=serializers.PrimaryKeyRelatedField(queryset=Category.objects.all()), write_only=True, required=False
    )
    tags = TagSerializer(many=True, read_only=True)
    tag_ids = RelatedListField(
        source="_tags", child=serializers.PrimaryKeyRelatedField(queryset=Tag.objects.all()), write_only=True, required=False
    )
    programs = serializers.SerializerMethodField()
    required_products = serializers.SerializerMethodField()
    required_product_ids = serializers.PrimaryKeyRelatedField(
        many=True, queryset=Product.objects.all(), write_only=True, required=False, source="_required_products"
    )

    class Meta:
        model = Formation
        fields = [
            "teacher", "teacher_name",
            "components", "component_items",
            "id", "title", "title_ar", "slug", "short_description", "short_description_ar",
            "description", "description_ar", "image", "video_url",
            "categories", "category_ids", "tags", "tag_ids", "programs", "required_products", "required_product_ids",
            "level", "delivery_mode", "duration_hours", "duration_weeks", "price", "entrance_fee", "is_published", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at", "programs", "required_products"]

    def validate(self, attrs):
        price = attrs.get("price", getattr(self.instance, "price", None))
        fee = attrs.get("entrance_fee", getattr(self.instance, "entrance_fee", 0))
        if price is not None and fee is not None and fee > price:
            raise serializers.ValidationError({"entrance_fee": "Entrance fee cannot be higher than the formation price."})
        return attrs

    def get_programs(self, obj):
        programs = obj.programs.all()
        request = self.context.get("request")
        if not request or not (request.user.is_staff or request.user.is_superuser):
            programs = [program for program in programs if program.is_published]
        return [
            {"id": p.id, "title": p.title, "title_ar": p.title_ar, "slug": p.slug}
            for p in programs
        ]

    def get_required_products(self, obj):
        return [
            {
                "id": p.id, "name": p.name, "name_ar": p.name_ar, "reference": p.reference,
                "price": str(p.price), "quantity": p.quantity,
            }
            for p in obj.required_products.select_related("subblock", "subblock__block").all()
        ]

    def create(self, validated_data):
        components = validated_data.pop("component_items", None)
        categories = validated_data.pop("_categories", [])
        tags = validated_data.pop("_tags", [])
        required_products = validated_data.pop("_required_products", [])
        with transaction.atomic():
            formation = Formation.objects.create(**validated_data)
            formation.categories.set(categories)
            formation.tags.set(tags)
            formation.required_products.set(required_products)
            _replace_formation_components(formation, components)
        return formation

    def update(self, instance, validated_data):
        components = validated_data.pop("component_items", None)
        categories = validated_data.pop("_categories", None)
        tags = validated_data.pop("_tags", None)
        required_products = validated_data.pop("_required_products", None)
        with transaction.atomic():
            for attr, value in validated_data.items():
                setattr(instance, attr, value)
            instance.save()
            if categories is not None:
                instance.categories.set(categories)
            if tags is not None:
                instance.tags.set(tags)
            if required_products is not None:
                instance.required_products.set(required_products)
            _replace_formation_components(instance, components)
        return instance

class ProgramFormationSummarySerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source="formation.id", read_only=True)
    title = serializers.CharField(source="formation.title", read_only=True)
    title_ar = serializers.CharField(source="formation.title_ar", read_only=True)
    slug = serializers.CharField(source="formation.slug", read_only=True)
    duration_hours = serializers.IntegerField(source="formation.duration_hours", read_only=True)
    position = serializers.IntegerField(read_only=True)

    class Meta:
        model = ProgramFormation
        fields = ["id", "title", "title_ar", "slug", "duration_hours", "position"]


class ProgramSerializer(serializers.ModelSerializer):
    formations = serializers.SerializerMethodField()
    categories = CategorySerializer(many=True, read_only=True)
    category_ids = RelatedListField(
        source="categories", child=serializers.PrimaryKeyRelatedField(queryset=Category.objects.all()),
        write_only=True, required=False
    )
    formation_ids = RelatedListField(
        child=serializers.PrimaryKeyRelatedField(queryset=Formation.objects.all()), write_only=True, required=False
    )

    class Meta:
        model = Program
        fields = [
            "id", "title", "title_ar", "slug", "summary", "summary_ar", "categories", "category_ids",
            "description", "description_ar", "image", "price",
            "entrance_fee", "is_published", "formations", "formation_ids", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at", "formations"]

    def get_formations(self, obj):
        links = obj.formation_links.all()
        request = self.context.get("request")
        if not request or not (request.user.is_staff or request.user.is_superuser):
            links = [link for link in links if link.formation.is_published]
        return ProgramFormationSummarySerializer(links, many=True).data

    def validate_formation_ids(self, formations):
        if len({formation.pk for formation in formations}) != len(formations):
            raise serializers.ValidationError("Each course can only be included once.")
        return formations

    def validate(self, attrs):
        price = attrs.get("price", getattr(self.instance, "price", None))
        fee = attrs.get("entrance_fee", getattr(self.instance, "entrance_fee", 0))
        if price is not None and fee is not None and fee > price:
            raise serializers.ValidationError({"entrance_fee": "Entrance fee cannot be higher than the program price."})
        return attrs

    def _replace_formations(self, program, formations):
        ProgramFormation.objects.filter(program=program).delete()
        ProgramFormation.objects.bulk_create([
            ProgramFormation(program=program, formation=formation, position=index)
            for index, formation in enumerate(formations, start=1)
        ])

    def create(self, validated_data):
        formations = validated_data.pop("formation_ids", [])
        categories = validated_data.pop("categories", [])
        with transaction.atomic():
            program = Program.objects.create(**validated_data)
            self._replace_formations(program, formations)
            program.categories.set(categories)
        return program

    def update(self, instance, validated_data):
        formations = validated_data.pop("formation_ids", None)
        categories = validated_data.pop("categories", None)
        with transaction.atomic():
            for attr, value in validated_data.items():
                setattr(instance, attr, value)
            instance.save()
            if formations is not None:
                self._replace_formations(instance, formations)
            if categories is not None:
                instance.categories.set(categories)
        return instance


class StudentRegistrationSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    phone_number = serializers.CharField(max_length=30)
    password = serializers.CharField(write_only=True, validators=[validate_password], style={"input_type": "password"})

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("This username is already in use.")
        return value

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value

    def validate_phone_number(self, value):
        if StudentProfile.objects.filter(phone_number=value).exists():
            raise serializers.ValidationError("This phone number is already registered.")
        return value

    @transaction.atomic
    def create(self, validated_data):
        password = validated_data.pop("password")
        user = User.objects.create_user(password=password, is_staff=False, is_superuser=False, **validated_data_without_phone(validated_data))
        profile = StudentProfile.objects.create(user=user, phone_number=validated_data["phone_number"])
        return profile


def validated_data_without_phone(data):
    return {key: value for key, value in data.items() if key != "phone_number"}


class StudentCreateSerializer(StudentRegistrationSerializer):
    """Same account fields, used by staff when registering a student manually."""


class StudentProfileSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    first_name = serializers.CharField(source="user.first_name", read_only=True)
    last_name = serializers.CharField(source="user.last_name", read_only=True)
    full_name = serializers.SerializerMethodField()
    interests = serializers.SerializerMethodField()

    class Meta:
        model = StudentProfile
        fields = ["id", "username", "email", "first_name", "last_name", "full_name", "phone_number", "created_at", "interests"]
        read_only_fields = fields

    def get_full_name(self, obj):
        return obj.user.get_full_name() or obj.user.username

    def get_interests(self, obj):
        rows = obj.wishlist_entries.select_related("formation", "program").all()
        return [{
            "id": row.id,
            "formation": row.formation_id,
            "formation_title": row.formation.title if row.formation_id else "",
            "formation_title_ar": row.formation.title_ar if row.formation_id else "",
            "formation_slug": row.formation.slug if row.formation_id else "",
            "program": row.program_id,
            "program_title": row.program.title if row.program_id else "",
            "program_title_ar": row.program.title_ar if row.program_id else "",
            "program_slug": row.program.slug if row.program_id else "",
        } for row in rows]


class StudentProfileUpdateSerializer(serializers.ModelSerializer):
    first_name = serializers.CharField(source="user.first_name", required=False, allow_blank=True)
    last_name = serializers.CharField(source="user.last_name", required=False, allow_blank=True)
    email = serializers.EmailField(source="user.email", required=False)

    class Meta:
        model = StudentProfile
        fields = ["phone_number", "first_name", "last_name", "email"]

    @transaction.atomic
    def update(self, instance, validated_data):
        user_data = validated_data.pop("user", {})
        for key, value in user_data.items():
            setattr(instance.user, key, value)
        if user_data:
            instance.user.save()
        return super().update(instance, validated_data)


class WishlistEntrySerializer(serializers.ModelSerializer):
    formation_title = serializers.CharField(source="formation.title", read_only=True)
    formation_title_ar = serializers.CharField(source="formation.title_ar", read_only=True)
    formation_slug = serializers.CharField(source="formation.slug", read_only=True)
    program_title = serializers.CharField(source="program.title", read_only=True)
    program_title_ar = serializers.CharField(source="program.title_ar", read_only=True)
    program_slug = serializers.CharField(source="program.slug", read_only=True)

    class Meta:
        model = WishlistEntry
        fields = ["id", "formation", "formation_title", "formation_title_ar", "formation_slug",
                  "program", "program_title", "program_title_ar", "program_slug", "created_at"]
        read_only_fields = ["id", "created_at", "formation_title", "formation_title_ar", "formation_slug"]

    def validate(self, attrs):
        formation, program = attrs.get("formation"), attrs.get("program")
        if bool(formation) == bool(program):
            raise serializers.ValidationError("Choose one course or program.")
        if not (formation or program).is_published:
            raise serializers.ValidationError("This course or program is not available.")
        return attrs


class SeasonGroupSerializer(serializers.ModelSerializer):
    enrolled_count = serializers.IntegerField(read_only=True)
    remaining_places = serializers.IntegerField(read_only=True)
    teacher_name = serializers.CharField(source="teacher.name", read_only=True, default="")

    class Meta:
        model = SeasonGroup
        fields = [
            "id", "season", "name", "name_ar", "capacity", "status",
            "teacher", "teacher_name",
            "study_weekday", "study_starts_at", "study_ends_at",
            "enrolled_count", "remaining_places",
        ]

    def validate(self, attrs):
        if self.instance:
            if attrs.get("season", self.instance.season) != self.instance.season:
                raise serializers.ValidationError({"season": "A group cannot move to another season."})
            if attrs.get("capacity", self.instance.capacity) < self.instance.enrolled_count:
                raise serializers.ValidationError({"capacity": "Capacity cannot be below the current number of students."})
            if attrs.get("status") == "COMPLETED" and self.instance.class_sessions.filter(is_completed=False).exists():
                raise serializers.ValidationError({"status": "Complete the group's classes first."})
        weekday = attrs.get("study_weekday", self.instance.study_weekday if self.instance else None)
        starts = attrs.get("study_starts_at", self.instance.study_starts_at if self.instance else None)
        ends = attrs.get("study_ends_at", self.instance.study_ends_at if self.instance else None)
        any_set = any(v is not None and v != "" for v in (weekday, starts, ends))
        all_set = all(v is not None and v != "" for v in (weekday, starts, ends))
        if any_set and not all_set:
            raise serializers.ValidationError("Set study day, start time, and end time together.")
        if starts and ends and ends <= starts:
            raise serializers.ValidationError({"study_ends_at": "End time must be later than start time."})
        return attrs


class SeasonSerializer(serializers.ModelSerializer):
    initial_group_name = serializers.CharField(max_length=120, write_only=True, required=False)
    initial_group_name_ar = serializers.CharField(max_length=120, write_only=True, required=False, allow_blank=True)
    schedule_weekday = serializers.IntegerField(write_only=True, required=False, min_value=0, max_value=6)
    schedule_starts_at = serializers.TimeField(write_only=True, required=False)
    schedule_ends_at = serializers.TimeField(write_only=True, required=False)
    groups = SeasonGroupSerializer(many=True, read_only=True)
    target_title = serializers.CharField(read_only=True)
    target_title_ar = serializers.CharField(read_only=True)
    effective_price = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    effective_entrance_fee = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    confirmed_count = serializers.IntegerField(read_only=True)
    remaining_places = serializers.IntegerField(read_only=True)
    is_under_capacity = serializers.BooleanField(read_only=True)
    started_by_name = serializers.CharField(source="started_by.username", read_only=True)

    class Meta:
        model = Season
        fields = [
            "id", "name", "name_ar", "formation", "program", "target_title", "target_title_ar", "starts_on", "ends_on",
            "capacity", "planned_hours", "price_override", "effective_price", "effective_entrance_fee", "status", "confirmed_count",
            "remaining_places", "is_under_capacity", "force_started", "started_at", "started_by_name",
            "created_at", "updated_at", "groups", "initial_group_name", "initial_group_name_ar",
            "schedule_weekday", "schedule_starts_at", "schedule_ends_at",
        ]
        read_only_fields = [
            "id", "force_started", "started_at", "started_by_name", "created_at", "updated_at",
            "confirmed_count", "remaining_places", "is_under_capacity", "effective_price", "effective_entrance_fee",
            "target_title", "target_title_ar",
        ]

    def validate(self, attrs):
        formation = attrs.get("formation", getattr(self.instance, "formation", None))
        program = attrs.get("program", getattr(self.instance, "program", None))
        if bool(formation) == bool(program):
            raise serializers.ValidationError("Choose exactly one: formation or program.")
        starts_on = attrs.get("starts_on", getattr(self.instance, "starts_on", None))
        ends_on = attrs.get("ends_on", getattr(self.instance, "ends_on", None))
        if starts_on and ends_on and ends_on < starts_on:
            raise serializers.ValidationError({"ends_on": "End date cannot be before start date."})
        if self.instance:
            if "initial_group_name" in attrs or "initial_group_name_ar" in attrs:
                raise serializers.ValidationError("Edit existing groups in Season groups.")
            if any(k in attrs for k in ("schedule_weekday", "schedule_starts_at", "schedule_ends_at")):
                raise serializers.ValidationError("Use the group schedule action to generate or update class sessions.")
            if attrs.get("capacity", self.instance.capacity) < self.instance.confirmed_count:
                raise serializers.ValidationError({"capacity": "Capacity cannot be below the current number of confirmed students."})
            if self.instance.class_sessions.filter(Q(date__lt=starts_on) | Q(date__gt=ends_on)).exists():
                raise serializers.ValidationError("The season dates must include every scheduled class.")
            if (formation != self.instance.formation or program != self.instance.program) and self.instance.enrollments.exists():
                raise serializers.ValidationError("A season with applications cannot change its course or program.")
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        name = validated_data.pop("initial_group_name", "Group 1")
        name_ar = validated_data.pop("initial_group_name_ar", "")
        schedule_weekday = validated_data.pop("schedule_weekday", None)
        schedule_starts_at = validated_data.pop("schedule_starts_at", None)
        schedule_ends_at = validated_data.pop("schedule_ends_at", None)
        season = super().create(validated_data)
        group = SeasonGroup.objects.create(
            season=season, name=name, name_ar=name_ar, capacity=season.capacity,
            study_weekday=schedule_weekday, study_starts_at=schedule_starts_at, study_ends_at=schedule_ends_at,
        )
        if schedule_weekday is not None or schedule_starts_at is not None or schedule_ends_at is not None:
            from .learning import generate_group_schedule
            generate_group_schedule(group, weekday=schedule_weekday, starts_at=schedule_starts_at, ends_at=schedule_ends_at)
        return season


def public_seasons(queryset):
    return queryset.filter(
        status__in=[Season.Status.OPEN, Season.Status.STARTED],
        ends_on__gte=timezone.localdate(),
    ).filter(
        Q(formation__is_published=True) | Q(program__is_published=True)
    ).select_related("formation", "program", "started_by")


class FormationDetailSerializer(FormationSerializer):
    seasons = serializers.SerializerMethodField()

    class Meta(FormationSerializer.Meta):
        fields = FormationSerializer.Meta.fields + ["seasons"]

    def get_seasons(self, obj):
        return SeasonSerializer(public_seasons(obj.seasons.all()), many=True).data


class ProgramDetailSerializer(ProgramSerializer):
    seasons = serializers.SerializerMethodField()

    class Meta(ProgramSerializer.Meta):
        fields = ProgramSerializer.Meta.fields + ["seasons"]

    def get_seasons(self, obj):
        return SeasonSerializer(public_seasons(obj.seasons.all()), many=True).data


class ProgramCardSerializer(ProgramSerializer):
    class Meta(ProgramSerializer.Meta):
        fields = [field for field in ProgramSerializer.Meta.fields if field not in ("description", "description_ar")]


class EnrollmentSerializer(serializers.ModelSerializer):
    group_name = serializers.CharField(source="group.name", read_only=True, default="")
    season_starts_on = serializers.DateField(source="season.starts_on", read_only=True)
    season_ends_on = serializers.DateField(source="season.ends_on", read_only=True)
    certificate = serializers.SerializerMethodField()

    def get_certificate(self, obj):
        from .learning import certificate_data
        certificate = getattr(obj, "certificate", None)
        return certificate_data(certificate) if certificate else None
    courses = serializers.SerializerMethodField()

    def get_courses(self, obj):
        return [{"id": course.id, "title": course.title, "title_ar": course.title_ar, "slug": course.slug}
                for course in obj.courses.all()]
    student_name = serializers.SerializerMethodField()
    student_id = serializers.PrimaryKeyRelatedField(
        source="student", queryset=StudentProfile.objects.select_related("user"), required=False
    )
    season_name = serializers.CharField(source="season.name", read_only=True)
    season_name_ar = serializers.CharField(source="season.name_ar", read_only=True)
    season_status = serializers.CharField(source="season.status", read_only=True)
    formation_id = serializers.IntegerField(source="season.formation_id", read_only=True, allow_null=True)
    program_id = serializers.IntegerField(source="season.program_id", read_only=True, allow_null=True)
    target_title = serializers.CharField(source="season.target_title", read_only=True)
    target_title_ar = serializers.CharField(source="season.target_title_ar", read_only=True)
    amount_paid = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    balance_due = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    is_fully_paid = serializers.BooleanField(read_only=True)
    entrance_fee_at_enrollment = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    entrance_fee_due = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    payment_status = serializers.CharField(read_only=True)
    internal_notes = serializers.CharField(required=False, allow_blank=True)

    class Meta:
        model = Enrollment
        fields = [
            "id", "student_id", "student_name", "season", "season_name", "season_name_ar", "season_status",
            "formation_id", "program_id", "target_title", "target_title_ar", "status", "courses",
            "price_at_enrollment", "entrance_fee_at_enrollment", "entrance_fee_due", "payment_status",
            "amount_paid", "balance_due", "is_fully_paid", "applied_at",
            "updated_at", "internal_notes", "group", "group_name", "season_starts_on", "season_ends_on", "certificate",
        ]
        read_only_fields = [
            "id", "status", "price_at_enrollment", "entrance_fee_at_enrollment", "entrance_fee_due",
            "payment_status", "applied_at", "updated_at", "amount_paid", "balance_due", "is_fully_paid",
        ]

    def get_student_name(self, obj):
        return obj.student.user.get_full_name() or obj.student.user.username

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get("request")
        if request and not (request.user.is_staff or request.user.is_superuser):
            fields["student_id"].read_only = True
            # Internal staff notes must not be returned to student accounts.
            fields.pop("internal_notes", None)
        return fields

    def validate_season(self, season):
        if season.status != Season.Status.OPEN or season.ends_on < timezone.localdate():
            raise serializers.ValidationError("Applications are not open for this season.")
        request = self.context.get("request")
        if request and not (request.user.is_staff or request.user.is_superuser):
            target = season.formation if season.formation_id else season.program
            if not target.is_published:
                raise serializers.ValidationError("This course or program is not available.")
            if season.program_id and (
                not season.program.formations.exists() or season.program.formations.filter(is_published=False).exists()
            ):
                raise serializers.ValidationError("The program courses are not yet available for applications.")
        active_statuses = [
            Enrollment.Status.APPLIED, Enrollment.Status.CONTACTED, Enrollment.Status.SELECTED,
            Enrollment.Status.PAYMENT_PENDING, Enrollment.Status.ENTRANCE_PAID, Enrollment.Status.CONFIRMED, Enrollment.Status.IN_PROGRESS,
        ]
        existing_count = season.enrollments.filter(status__in=active_statuses).count()
        if existing_count >= season.capacity and not self.instance:
            raise serializers.ValidationError("This season has reached its application capacity.")
        return season

    def validate(self, attrs):
        group = attrs.get("group")
        if group:
            if group.season_id != attrs["season"].pk:
                raise serializers.ValidationError({"group": "The group must belong to this season."})
            if group.status not in ["OPEN", "ACTIVE"] or group.remaining_places <= 0:
                raise serializers.ValidationError({"group": "This group is not accepting students."})
        return attrs


class EnrollmentStatusChangeSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=Enrollment.Status.choices)
    note = serializers.CharField(required=False, allow_blank=True)


class PaymentSerializer(serializers.ModelSerializer):
    enrollment_id = serializers.PrimaryKeyRelatedField(source="enrollment", queryset=Enrollment.objects.all(), write_only=True)
    enrollment_summary = serializers.SerializerMethodField()
    received_by_name = serializers.CharField(source="received_by.username", read_only=True)
    proforma_url = serializers.SerializerMethodField()
    proforma_pdf_url = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = [
            "id", "enrollment_id", "enrollment_summary", "amount", "kind", "method", "reference", "note",
            "received_at", "received_by_name", "proforma_url", "proforma_pdf_url",
        ]
        read_only_fields = ["id", "enrollment_summary", "received_at", "received_by_name", "proforma_url", "proforma_pdf_url"]

    def validate(self, attrs):
        enrollment = attrs.get("enrollment")
        amount = attrs.get("amount")
        if enrollment and amount is not None and amount > enrollment.balance_due:
            raise serializers.ValidationError({
                "amount": f"Payment exceeds the remaining balance ({enrollment.balance_due})."
            })
        return attrs

    def get_enrollment_summary(self, obj):
        return {
            "id": obj.enrollment_id,
            "student": obj.enrollment.student.user.get_full_name() or obj.enrollment.student.user.username,
            "season": obj.enrollment.season.name,
            "season_ar": obj.enrollment.season.name_ar,
            "target": obj.enrollment.season.target_title,
            "target_ar": obj.enrollment.season.target_title_ar,
            "kind": obj.kind,
        }

    def get_proforma_url(self, obj):
        return f"/courses/payments/{obj.id}/proforma/"

    def get_proforma_pdf_url(self, obj):
        return f"/courses/payments/{obj.id}/proforma/pdf/"


class ClassSessionSerializer(serializers.ModelSerializer):
    group_name = serializers.CharField(source="group.name", read_only=True, default="All groups")
    teacher_name = serializers.CharField(source="teacher.name", read_only=True, default="")
    substitute_teacher_name = serializers.CharField(source="substitute_teacher.name", read_only=True, default="")
    target_title = serializers.CharField(source="season.target_title", read_only=True)
    season_name = serializers.CharField(source="season.name", read_only=True)
    season_name_ar = serializers.CharField(source="season.name_ar", read_only=True)

    class Meta:
        model = ClassSession
        fields = ["id", "season", "group", "group_name", "season_name", "season_name_ar", "session_number", "date", "starts_at", "ends_at", "topic", "notes", "created_at", "teacher", "teacher_name", "substitute_teacher", "substitute_teacher_name", "hours", "is_completed", "target_title", "updated_at", "updated_by"]
        read_only_fields = ["id", "created_at", "season_name", "season_name_ar", "updated_at", "updated_by", "teacher_name", "substitute_teacher_name"]
        validators = []

    def validate(self, attrs):
        instance = self.instance
        season = attrs.get("season", instance.season if instance else None)
        group = attrs.get("group", instance.group if instance else None)
        if group and group.season_id != season.pk:
            raise serializers.ValidationError({"group": "The group must belong to this season."})
        if not instance and (season.status in ["CANCELLED", "COMPLETED"] or (group and group.status in ["CANCELLED", "COMPLETED"])):
            raise serializers.ValidationError("Classes cannot be added to a closed season or group.")
        if instance and (season.pk != instance.season_id or (group.pk if group else None) != instance.group_id):
            if instance.attendance_records.exists():
                raise serializers.ValidationError("A class with attendance cannot change its season or group.")
        duplicates = ClassSession.objects.filter(season=season, group=group, session_number=attrs.get("session_number", instance.session_number if instance else None))
        if instance:
            duplicates = duplicates.exclude(pk=instance.pk)
        if duplicates.exists():
            raise serializers.ValidationError({"session_number": "This session number already exists in this group."})
        date = attrs.get("date", instance.date if instance else None)
        starts_at = attrs.get("starts_at", instance.starts_at if instance else None)
        ends_at = attrs.get("ends_at", instance.ends_at if instance else None)
        teacher = attrs.get("teacher", instance.teacher if instance else None)
        hours = attrs.get("hours", instance.hours if instance else None)
        completed = attrs.get("is_completed", instance.is_completed if instance else False)
        if completed and (not teacher or not hours):
            raise serializers.ValidationError("A completed class requires a teacher and teaching hours.")
        if completed and date and date > timezone.localdate():
            raise serializers.ValidationError({"date": "A future class cannot be marked completed."})
        if starts_at and ends_at and ends_at <= starts_at:
            raise serializers.ValidationError({"ends_at": "End time must be later than start time."})
        if season and date and not (season.starts_on <= date <= season.ends_on):
            raise serializers.ValidationError({"date": "Session date must be within the season dates."})
        return attrs


class AttendanceSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    session_number = serializers.IntegerField(source="session.session_number", read_only=True)
    enrollment_id = serializers.IntegerField(source="enrollment.id", read_only=True)
    amount_paid = serializers.SerializerMethodField()
    balance_due = serializers.SerializerMethodField()
    payment_status = serializers.SerializerMethodField()
    price_at_enrollment = serializers.DecimalField(source="enrollment.price_at_enrollment", max_digits=10, decimal_places=2, read_only=True)
    entrance_fee_at_enrollment = serializers.DecimalField(source="enrollment.entrance_fee_at_enrollment", max_digits=10, decimal_places=2, read_only=True)
    enrollment_status = serializers.CharField(source="enrollment.status", read_only=True)

    class Meta:
        model = Attendance
        fields = [
            "id", "session", "session_number", "enrollment", "enrollment_id",
            "student_name", "status", "note", "marked_at",
            "amount_paid", "balance_due", "payment_status",
            "price_at_enrollment", "entrance_fee_at_enrollment", "enrollment_status",
        ]
        read_only_fields = ["id", "marked_at", "student_name", "session_number",
                           "enrollment_id", "amount_paid", "balance_due", "payment_status",
                           "price_at_enrollment", "entrance_fee_at_enrollment", "enrollment_status"]

    def get_student_name(self, obj):
        user = obj.enrollment.student.user
        return user.get_full_name() or user.username

    def get_amount_paid(self, obj):
        return str(obj.enrollment.amount_paid)

    def get_balance_due(self, obj):
        return str(obj.enrollment.balance_due)

    def get_payment_status(self, obj):
        return obj.enrollment.payment_status

    def validate(self, attrs):
        session = attrs.get("session", self.instance.session if self.instance else None)
        enrollment = attrs.get("enrollment", self.instance.enrollment if self.instance else None)
        if session and enrollment and session.season_id != enrollment.season_id:
            raise serializers.ValidationError("The session and enrollment must belong to the same season.")
        if session and enrollment and session.group_id and session.group_id != enrollment.group_id:
            raise serializers.ValidationError("The student does not belong to this class group.")
        return attrs


class EnrollmentStatusHistorySerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(source="changed_by.username", read_only=True)

    class Meta:
        model = EnrollmentStatusHistory
        fields = ["id", "old_status", "new_status", "note", "changed_by_name", "changed_at"]
