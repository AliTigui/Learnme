from django.conf import settings
from django.db import models


class AccountDetails(models.Model):
    """Contact details shared by client, student, and combined accounts."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="account_details",
    )
    is_minor = models.BooleanField(default=False)
    guardian_phone = models.CharField(max_length=40, blank=True)
    address_line = models.CharField(max_length=255, blank=True)
    city = models.CharField(max_length=100, blank=True)
    wilaya = models.CharField(max_length=100, blank=True)
    postal_code = models.CharField(max_length=20, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Account detail"
        verbose_name_plural = "Account details"

    def __str__(self):
        return self.user.get_full_name() or self.user.get_username()
