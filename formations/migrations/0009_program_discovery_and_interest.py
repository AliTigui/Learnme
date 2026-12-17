from django.db import migrations, models
import django.db.models.deletion


def populate_existing(apps, schema_editor):
    Program = apps.get_model("formations", "Program")
    Enrollment = apps.get_model("formations", "Enrollment")
    for program in Program.objects.all().iterator():
        program.summary = " ".join(program.description.split())[:300]
        program.summary_ar = " ".join(program.description_ar.split())[:300]
        program.save(update_fields=["summary", "summary_ar"])
        program.categories.set(
            program.formations.values_list("categories", flat=True).exclude(categories=None).distinct()
        )
    for enrollment in Enrollment.objects.select_related("season").iterator():
        season = enrollment.season
        if season.formation_id:
            enrollment.courses.add(season.formation_id)
        elif season.program_id:
            enrollment.courses.set(Program.objects.get(pk=season.program_id).formations.all())


class Migration(migrations.Migration):
    dependencies = [("formations", "0008_alter_formation_options_and_more")]

    operations = [
        migrations.AddField(
            model_name="program", name="summary",
            field=models.CharField(max_length=300, blank=True),
        ),
        migrations.AddField(
            model_name="program", name="summary_ar",
            field=models.CharField(max_length=300, blank=True, verbose_name="Arabic summary"),
        ),
        migrations.AddField(
            model_name="program", name="categories",
            field=models.ManyToManyField(blank=True, related_name="programs", to="formations.category"),
        ),
        migrations.AlterField(
            model_name="wishlistentry", name="formation",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE,
                                    related_name="wishlisted_by", to="formations.formation"),
        ),
        migrations.AddField(
            model_name="wishlistentry", name="program",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE,
                                    related_name="interested_students", to="formations.program"),
        ),
        migrations.AddConstraint(
            model_name="wishlistentry",
            constraint=models.UniqueConstraint(fields=("student", "program"), name="unique_student_program_interest"),
        ),
        migrations.AddConstraint(
            model_name="wishlistentry",
            constraint=models.CheckConstraint(
                condition=(models.Q(formation__isnull=False, program__isnull=True)
                           | models.Q(formation__isnull=True, program__isnull=False)),
                name="interest_exactly_one_target",
            ),
        ),
        migrations.AddField(
            model_name="enrollment", name="courses",
            field=models.ManyToManyField(blank=True, related_name="applications", to="formations.formation",
                                         help_text="Courses included when this application was submitted."),
        ),
        migrations.RunPython(populate_existing, migrations.RunPython.noop),
    ]
