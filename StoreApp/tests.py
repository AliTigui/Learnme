from django.test import Client, TestCase, override_settings


class HealthCheckHttpsTests(TestCase):
    @override_settings(
        SECURE_SSL_REDIRECT=True,
        SECURE_REDIRECT_EXEMPT=["^healthz/$"],
        ALLOWED_HOSTS=["learnme.prod.page", "localhost", "127.0.0.1"],
    )
    def test_healthz_not_ssl_redirected_and_allows_loopback_host(self):
        # Build a fresh Client inside the override so its middleware stack reads
        # the overridden SECURE_SSL_REDIRECT / SECURE_REDIRECT_EXEMPT settings.
        response = Client().get("/healthz/", HTTP_HOST="127.0.0.1:8000")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "database": "ok"})

    @override_settings(
        SECURE_SSL_REDIRECT=True,
        SECURE_REDIRECT_EXEMPT=["^healthz/$"],
        ALLOWED_HOSTS=["learnme.prod.page", "localhost", "127.0.0.1"],
    )
    def test_other_paths_still_redirect_to_https(self):
        response = Client().get("/exports/", HTTP_HOST="learnme.prod.page")
        self.assertEqual(response.status_code, 301)
        self.assertTrue(response["Location"].startswith("https://"))
