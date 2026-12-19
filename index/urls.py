from django.urls import path

from . import views

app_name = "index"

urlpatterns = [
    path("account/", views.index, name="profile"),
    path("", views.index, name="home"),
]
