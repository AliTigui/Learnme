from django.db import migrations


def use_yalidine_for_all_deliveries(apps, schema_editor):
    Delivery = apps.get_model("store", "Delivery")
    Delivery.objects.exclude(provider="YALIDINE").update(provider="YALIDINE")


class Migration(migrations.Migration):
    dependencies = [
        ("store", "0006_alter_delivery_provider"),
    ]

    operations = [
        migrations.RunPython(use_yalidine_for_all_deliveries, migrations.RunPython.noop),
    ]
