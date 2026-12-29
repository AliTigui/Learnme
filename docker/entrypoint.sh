#!/bin/sh
set -eu

# Configuration comes from the environment, provided at run time with
# `docker run --env-file .env` (or by the hosting platform). It is never baked
# into the image; see .dockerignore.

# Fail early with a clear message instead of starting without a secret key.
if [ -z "${DJANGO_SECRET_KEY:-}" ]; then
    echo "ERROR: DJANGO_SECRET_KEY is not set." >&2
    echo "Pass it with --env-file .env or -e DJANGO_SECRET_KEY=..." >&2
    exit 1
fi

# The administrator is created from these variables on first start.
# Keep the password out of the image; pass it at run time.
if [ -z "${DJANGO_SUPERUSER_PASSWORD:-}" ]; then
    echo "ERROR: DJANGO_SUPERUSER_PASSWORD is not set; cannot create the administrator." >&2
    echo "Add it to .env and run with --env-file .env." >&2
    exit 1
fi

if [ -z "${DATABASE_URL:-}" ] && [ -z "${POSTGRES_HOST:-}" ]; then
    echo "ERROR: PostgreSQL is not configured." >&2
    echo "Set DATABASE_URL or POSTGRES_HOST/POSTGRES_DB/POSTGRES_USER/POSTGRES_PASSWORD." >&2
    exit 1
fi

# Create required directories.
mkdir -p /app/media

# Warn clearly when uploads will fail (common when a host bind-mount is owned by root).
if ! touch /app/media/.write-test 2>/dev/null; then
    echo "ERROR: /app/media is not writable by $(id -u):$(id -g)." >&2
    echo "Fix: use the named 'media' Docker volume (default), or run:" >&2
    echo "  sudo chown -R 1000:1000 ./media" >&2
    exit 1
fi
rm -f /app/media/.write-test

# Wait until PostgreSQL accepts connections. Compose starts the database with a
# healthcheck, but hosting platforms often start both services at once.
echo "Waiting for PostgreSQL..."
python - <<'PY'
import os
import sys
import time

try:
    import psycopg
except ImportError:
    print("psycopg is not installed; cannot wait for PostgreSQL.", file=sys.stderr)
    sys.exit(1)

url = os.environ.get("DATABASE_URL")
if url:
    dsn = url
else:
    dsn = (
        f"host={os.environ.get('POSTGRES_HOST', 'db')} "
        f"port={os.environ.get('POSTGRES_PORT', '5432')} "
        f"dbname={os.environ.get('POSTGRES_DB', 'storeapp')} "
        f"user={os.environ.get('POSTGRES_USER', 'storeapp')} "
        f"password={os.environ.get('POSTGRES_PASSWORD', '')}"
    )

attempts = int(os.environ.get("DB_WAIT_ATTEMPTS", "40"))
delay = float(os.environ.get("DB_WAIT_SECONDS", "1.5"))
last_error = None
for attempt in range(1, attempts + 1):
    try:
        with psycopg.connect(dsn, connect_timeout=5) as connection:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
        print("PostgreSQL is ready.")
        break
    except Exception as error:  # noqa: BLE001 - show the real driver error once
        last_error = error
        if attempt == attempts:
            print(f"PostgreSQL did not become ready: {last_error}", file=sys.stderr)
            sys.exit(1)
        time.sleep(delay)
PY

# Database migrations.
python manage.py migrate --noinput

# Create initial administrator (no-op if the account already exists).
echo "Ensuring administrator '${DJANGO_SUPERUSER_USERNAME:-admin}' exists..."
python manage.py create_initial_admin

# Optional sample catalogue. The command is idempotent, so restarts and
# redeploys do not duplicate or overwrite existing records.
case "${LOAD_DEMO_DATA:-false}" in
    1|true|TRUE|True|yes|YES|Yes|on|ON|On)
        echo "Loading demo data (idempotent)..."
        python manage.py seed_demo_data
        ;;
esac

# Allow one-off management commands, e.g. `docker compose run --rm web
# python manage.py createsuperuser`, instead of always starting Gunicorn.
if [ "$#" -gt 0 ]; then
    exec "$@"
fi

# Start application. Workers and threads are tunable per host.
exec gunicorn \
    --workers "${GUNICORN_WORKERS:-3}" \
    --threads "${GUNICORN_THREADS:-2}" \
    --timeout "${GUNICORN_TIMEOUT:-120}" \
    --graceful-timeout "${GUNICORN_GRACEFUL_TIMEOUT:-45}" \
    --access-logfile - \
    --error-logfile - \
    --forwarded-allow-ips "${FORWARDED_ALLOW_IPS:-*}" \
    --bind "0.0.0.0:${PORT:-8000}" \
    StoreApp.wsgi:application
