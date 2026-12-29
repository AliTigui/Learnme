from django.urls import path

from . import views

app_name = "exports"

urlpatterns = [
    path("", views.export_center, name="center"),
    path("api/datasets/", views.datasets_api, name="datasets-api"),
    path("xlsx/table/", views.custom_table_xlsx, name="table-xlsx"),
    path("xlsx/<str:key>/", views.dataset_xlsx, name="dataset-xlsx"),
    path("bundle.xlsx", views.bundle_xlsx, name="bundle-xlsx"),
    path("full/database.xlsx", views.full_database_xlsx, name="full-database-xlsx"),
    path("full/database.json", views.full_database_json, name="full-database-json"),
]
