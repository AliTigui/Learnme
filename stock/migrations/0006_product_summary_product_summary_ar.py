from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("stock", "0005_product_subcategory_productcategory_parent_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="product",
            name="summary",
            field=models.CharField(blank=True, help_text="Short summary shown on product cards.", max_length=280),
        ),
        migrations.AddField(
            model_name="product",
            name="summary_ar",
            field=models.CharField(blank=True, max_length=280, verbose_name="Arabic summary"),
        ),
        migrations.AlterField(
            model_name="product",
            name="description",
            field=models.TextField(blank=True, help_text="Full description shown on the product page."),
        ),
    ]
