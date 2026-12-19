from django.db import migrations, models
import django.core.validators
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("formations", "0012_classsession_substitute_teacher"),
    ]

    operations = [
        migrations.AddField(
            model_name="seasongroup",
            name="teacher",
            field=models.ForeignKey(
                blank=True,
                help_text="Responsible teacher for this group.",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="responsible_groups",
                to="formations.teacher",
            ),
        ),
        migrations.AddField(
            model_name="seasongroup",
            name="study_weekday",
            field=models.PositiveSmallIntegerField(
                blank=True,
                null=True,
                validators=[django.core.validators.MaxValueValidator(6)],
            ),
        ),
        migrations.AddField(
            model_name="seasongroup",
            name="study_starts_at",
            field=models.TimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="seasongroup",
            name="study_ends_at",
            field=models.TimeField(blank=True, null=True),
        ),
    ]
