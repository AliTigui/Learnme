########## Python runtime stage ##########
FROM python:3.12-slim AS final

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

WORKDIR /app

# Install Python dependencies
COPY requirements.txt .

RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir gunicorn

# Copy Django project
COPY manage.py .
COPY StoreApp ./StoreApp
COPY articles ./articles
COPY courses ./courses
COPY formations ./formations
COPY index ./index
COPY management ./management
COPY stock ./stock
COPY store ./store
COPY exports ./exports
COPY templates ./templates

# Copy startup script
COPY docker/entrypoint.sh ./docker/entrypoint.sh

# Prepare directories and permissions
RUN chmod +x docker/entrypoint.sh \
    && mkdir -p /app/staticfiles /app/media \
    && chown -R 1000:1000 /app

# Collect static files
RUN DJANGO_SECRET_KEY="build-only-placeholder" \
    python manage.py collectstatic --noinput

RUN chown -R 1000:1000 /app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz/', timeout=4)" || exit 1

USER 1000:1000

ENTRYPOINT ["./docker/entrypoint.sh"]
