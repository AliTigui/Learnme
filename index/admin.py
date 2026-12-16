from django.contrib import admin

from .models import AccountDetails


@admin.register(AccountDetails)
class AccountDetailsAdmin(admin.ModelAdmin):
    list_display = ("user", "is_minor", "guardian_phone", "city", "wilaya")
    list_filter = ("is_minor",)
    search_fields = ("user__username", "user__first_name", "user__last_name", "guardian_phone")
