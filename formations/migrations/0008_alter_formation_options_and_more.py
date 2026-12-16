from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("formations", "0007_formation_delivery_mode"),
        ("stock", "0005_product_subcategory_productcategory_parent_and_more"),
    ]

    operations = [
        migrations.AlterModelOptions(
            name="formation",
            options={"ordering": ["title"], "verbose_name": "Course", "verbose_name_plural": "Courses"},
        ),
        migrations.AlterField(
            model_name="formation",
            name="required_products",
            field=models.ManyToManyField(
                blank=True,
                help_text="Components/products needed for this course's practical work (shown to students and used when preparing for a season/class).",
                related_name="formations_required",
                to="stock.product",
            ),
        ),
    ]
