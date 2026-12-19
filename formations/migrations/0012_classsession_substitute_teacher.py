from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("formations", "0011_preserve_existing_season_groups"),
    ]

    operations = [
        migrations.AddField(
            model_name="classsession",
            name="substitute_teacher",
            field=models.ForeignKey(
                blank=True,
                help_text="Set when another teacher covered this class.",
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="substitute_sessions",
                to="formations.teacher",
            ),
        ),
    ]
