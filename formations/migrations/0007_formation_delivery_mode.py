from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("formations", "0006_teacher_classsession_hours_classsession_is_completed_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="formation",
            name="delivery_mode",
            field=models.CharField(
                choices=[("ONSITE", "On-site"), ("ONLINE", "Online"), ("HYBRID", "Hybrid")],
                default="ONSITE",
                max_length=10,
            ),
        ),
    ]
