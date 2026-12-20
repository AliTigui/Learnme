from decimal import Decimal

import django.core.validators
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("formations", "0013_seasongroup_teacher_schedule"),
    ]

    operations = [
        migrations.AddField(
            model_name="season",
            name="planned_hours",
            field=models.DecimalField(
                decimal_places=2,
                default=Decimal("0.00"),
                help_text="Planned teaching hours for this season. Can be increased as classes are added.",
                max_digits=6,
                validators=[django.core.validators.MinValueValidator(Decimal("0.00"))],
            ),
        ),
    ]
