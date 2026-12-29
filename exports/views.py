"""Export Center and in-memory Excel / database backup views.

All files are generated in memory on every request and returned directly as
downloads. Nothing is written to disk or stored in MEDIA_ROOT.
"""

from __future__ import annotations

import io
import json
import logging
from functools import wraps

from django.core.management import call_command
from django.http import HttpResponse, HttpResponseForbidden, JsonResponse
from django.middleware.csrf import CsrfViewMiddleware
from django.shortcuts import redirect, render
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.views.decorators.http import require_POST, require_safe
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError

from .datasets import DATASETS, Dataset, dataset_counts, full_database_sheets
from .excel import XLSX_CONTENT_TYPE, SheetSpec, build_workbook, safe_filename

logger = logging.getLogger("exports")

MAX_CUSTOM_ROWS = 20000
MAX_CUSTOM_COLS = 200
MAX_CUSTOM_SHEETS = 20


def _wants_json(request) -> bool:
    accept = request.headers.get("Accept", "")
    return "application/json" in accept and "text/html" not in accept


def _unauthenticated_response(request, superuser_only: bool = False):
    if _wants_json(request) or request.path.startswith("/exports/api/"):
        return JsonResponse({"detail": "Authentication required. Please sign in again."}, status=401)
    return redirect(f"/admin/django/login/?next={request.get_full_path()}")


def _forbidden_response(request, message: str = "Staff access is required to export data."):
    if _wants_json(request) or request.path.startswith(("/exports/xlsx/", "/exports/full/", "/exports/bundle", "/exports/api/")):
        return JsonResponse({"detail": message}, status=403)
    return HttpResponseForbidden(message)


def export_access(*, superuser_only: bool = False, csrf_for_post: bool = False):
    """Allow access to staff (or superusers) via Django session OR JWT Bearer.

    CSRF is enforced on POST requests authenticated by session cookie. Requests
    authenticated by an explicit Authorization: Bearer header are CSRF-safe.
    """

    def decorator(view_func):
        @wraps(view_func)
        def wrapper(request, *args, **kwargs):
            user = request.user
            jwt_used = False

            auth_header = request.headers.get("Authorization", "")
            if auth_header.startswith("Bearer "):
                try:
                    result = JWTAuthentication().authenticate(request)
                except (InvalidToken, TokenError, AuthenticationFailed):
                    return JsonResponse({"detail": "Invalid or expired access token. Please sign in again."}, status=401)
                if result is None:
                    return JsonResponse({"detail": "Invalid access token."}, status=401)
                user, _token = result
                request.user = user
                jwt_used = True

            if not user or not user.is_authenticated or not user.is_active:
                return _unauthenticated_response(request, superuser_only)

            is_allowed = user.is_superuser if superuser_only else (user.is_staff or user.is_superuser)
            if not is_allowed:
                message = "Superuser access is required for this export." if superuser_only else "Staff access is required to export data."
                return _forbidden_response(request, message)

            if csrf_for_post and request.method not in {"GET", "HEAD", "OPTIONS", "TRACE"} and not jwt_used:
                middleware = CsrfViewMiddleware(lambda req: None)
                rejected = middleware.process_view(request, None, (), {})
                if rejected is not None:
                    return rejected

            return view_func(request, *args, **kwargs)

        return wrapper

    return decorator


def _apply_download_headers(response: HttpResponse, filename: str) -> HttpResponse:
    clean = safe_filename(filename)
    response["Content-Disposition"] = f'attachment; filename="{clean}"'
    response["Cache-Control"] = "private, no-store, max-age=0"
    response["Pragma"] = "no-cache"
    response["X-Content-Type-Options"] = "nosniff"
    response["Referrer-Policy"] = "no-referrer"
    response["X-Robots-Tag"] = "noindex, nofollow"
    response["Content-Length"] = str(len(response.content))
    return response


def _xlsx_response(sheets: list[SheetSpec], filename: str, title: str) -> HttpResponse:
    content = build_workbook(sheets, workbook_title=title)
    response = HttpResponse(content, content_type=XLSX_CONTENT_TYPE)
    return _apply_download_headers(response, filename)


def _dataset_payload(user) -> list[dict]:
    allowed = [
        ds
        for ds in DATASETS.values()
        if not ds.superuser_only or user.is_superuser
    ]
    try:
        counts = dataset_counts([ds.key for ds in allowed])
    except Exception:
        logger.exception("Failed to compute dataset counts")
        counts = {}
    return [
        {
            "key": ds.key,
            "title": ds.title,
            "group": ds.group,
            "description": ds.description,
            "filters": ds.filters,
            "count": counts.get(ds.key, 0),
            "superuser_only": ds.superuser_only,
        }
        for ds in sorted(allowed, key=lambda d: (d.group, d.title))
    ]


@export_access()
@ensure_csrf_cookie
@require_safe
def export_center(request):
    datasets = _dataset_payload(request.user)
    total_models = 0
    try:
        from django.apps import apps

        total_models = sum(
            1
            for m in apps.get_models()
            if (m._meta.app_label.lower(), m._meta.model_name.lower()) != ("sessions", "session")
        )
    except Exception:
        pass

    context = {
        "datasets_payload": datasets,
        "dataset_groups": sorted({d["group"] for d in datasets}),
        "is_superuser": request.user.is_superuser,
        "total_models": total_models,
    }
    response = render(request, "exports/export_center.html", context)
    response["Cache-Control"] = "private, no-store"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response


@export_access()
@ensure_csrf_cookie
@require_safe
def datasets_api(request):
    return JsonResponse({"datasets": _dataset_payload(request.user), "is_superuser": request.user.is_superuser})


def _can_use_dataset(user, ds: Dataset) -> bool:
    if ds.superuser_only and not user.is_superuser:
        return False
    return True


@export_access()
@require_safe
def dataset_xlsx(request, key: str):
    ds = DATASETS.get(key)
    if ds is None or not _can_use_dataset(request.user, ds):
        return _forbidden_response(request, "Unknown dataset or you do not have permission to export it.")
    params = {
        **request.GET.dict(),
        "_user_id": str(request.user.pk),
        "_is_superuser": "1" if request.user.is_superuser else "",
    }
    try:
        spec = ds.build(params)
    except Exception as exc:
        logger.exception("Dataset build failed key=%s", key)
        return JsonResponse({"detail": f"Could not build export: {exc}"}, status=400)

    stamp = timezone.localtime().strftime("%Y%m%d-%H%M")
    filename = f"learnme-{ds.key.replace('.', '-')}-{stamp}.xlsx"
    response = _xlsx_response([spec], filename, f"Learn Me - {ds.title}")
    logger.info("xlsx_export user=%s dataset=%s params=%s bytes=%d", request.user.pk, ds.key, request.GET.dict(), len(response.content))
    return response


@export_access()
@require_safe
def bundle_xlsx(request):
    raw = request.GET.get("datasets", "") or ",".join(request.GET.getlist("key"))
    keys = [part.strip() for part in raw.split(",") if part.strip()]
    selected: list[Dataset] = []
    seen = set()
    for key in keys:
        ds = DATASETS.get(key)
        if ds is not None and _can_use_dataset(request.user, ds) and key not in seen:
            selected.append(ds)
            seen.add(key)
    if not selected:
        return JsonResponse({"detail": "Select at least one valid dataset to export."}, status=400)
    if len(selected) > 12:
        selected = selected[:12]

    sheets: list[SheetSpec] = []
    for ds in selected:
        try:
            sheets.append(ds.build({
                **request.GET.dict(),
                "_user_id": str(request.user.pk),
                "_is_superuser": "1" if request.user.is_superuser else "",
            }))
        except Exception:
            logger.exception("Bundle dataset failed key=%s", ds.key)
    if not sheets:
        return JsonResponse({"detail": "No datasets could be built."}, status=400)

    stamp = timezone.localtime().strftime("%Y%m%d-%H%M")
    filename = f"learnme-workbook-{stamp}.xlsx"
    response = _xlsx_response(sheets, filename, "Learn Me Selected Data")
    logger.info("xlsx_bundle user=%s datasets=%s bytes=%d", request.user.pk, [d.key for d in selected], len(response.content))
    return response


@export_access()
@require_safe
def full_database_xlsx(request):
    sheets = full_database_sheets()
    stamp = timezone.localtime().strftime("%Y%m%d-%H%M")
    filename = f"learnme-full-database-{stamp}.xlsx"
    response = _xlsx_response(sheets, filename, "Learn Me Full Database")
    logger.info("full_db_xlsx user=%s tables=%d bytes=%d", request.user.pk, len(sheets) - 1, len(response.content))
    return response


@export_access(superuser_only=True)
@require_safe
def full_database_json(request):
    """Superuser-only dumpdata JSON backup (restorable via `loaddata`).

    Unlike the Excel export, password hashes are included here so user accounts
    can be restored faithfully. Access is restricted to superusers and audit-logged.
    """
    buffer = io.StringIO()
    call_command(
        "dumpdata",
        format="json",
        indent=2,
        use_natural_foreign_keys=False,
        exclude=["contenttypes", "auth.permission", "sessions", "admin.logentry"],
        stdout=buffer,
        verbosity=0,
    )
    content = buffer.getvalue().encode("utf-8")
    stamp = timezone.localtime().strftime("%Y%m%d-%H%M")
    filename = f"learnme-db-backup-{stamp}.json"
    response = HttpResponse(content, content_type="application/json; charset=utf-8")
    response = _apply_download_headers(response, filename)
    logger.info("full_db_json_backup user=%s bytes=%d", request.user.pk, len(content))
    return response


@csrf_exempt
@export_access(csrf_for_post=True)
@require_POST
def custom_table_xlsx(request):
    try:
        body = json.loads(request.body.decode("utf-8") or "{}")
    except (UnicodeDecodeError, json.JSONDecodeError):
        return JsonResponse({"detail": "Request body must be valid JSON."}, status=400)

    raw_sheets = body.get("sheets")
    if raw_sheets is None:
        raw_sheets = [{"name": body.get("sheet_name") or body.get("name") or "Export", "headers": body.get("headers", []), "rows": body.get("rows", [])}]
    if not isinstance(raw_sheets, list) or not raw_sheets:
        return JsonResponse({"detail": "Provide at least one sheet with headers and rows."}, status=400)
    if len(raw_sheets) > MAX_CUSTOM_SHEETS:
        return JsonResponse({"detail": f"At most {MAX_CUSTOM_SHEETS} sheets are allowed per export."}, status=400)

    sheets: list[SheetSpec] = []
    total_rows = 0
    for index, raw in enumerate(raw_sheets):
        if not isinstance(raw, dict):
            return JsonResponse({"detail": "Invalid sheet definition."}, status=400)
        headers = raw.get("headers") or []
        rows = raw.get("rows") or []
        if not isinstance(headers, list) or not headers:
            headers = [f"Column {i + 1}" for i in range(len(rows[0]))] if rows and isinstance(rows[0], list) else ["Value"]
        headers = [str(h) for h in headers[:MAX_CUSTOM_COLS]]
        if not isinstance(rows, list):
            return JsonResponse({"detail": "Rows must be a list."}, status=400)
        rows = rows[:MAX_CUSTOM_ROWS]
        total_rows += len(rows)
        if total_rows > MAX_CUSTOM_ROWS * 2:
            return JsonResponse({"detail": "Export is too large. Use the full Export Center downloads instead."}, status=400)
        clean_rows = []
        for r in rows:
            if not isinstance(r, (list, tuple)):
                clean_rows.append([r])
            else:
                clean_rows.append(list(r[: len(headers)]))
        name = str(raw.get("name") or raw.get("title") or f"Sheet {index + 1}")
        sheets.append(SheetSpec(title=name, headers=headers, rows=clean_rows))

    filename = str(body.get("filename") or "learnme-table-export.xlsx")
    if not filename.lower().endswith(".xlsx"):
        filename += ".xlsx"
    response = _xlsx_response(sheets, filename, "Learn Me Table Export")
    logger.info("custom_table_xlsx user=%s sheets=%d rows=%d", request.user.pk, len(sheets), total_rows)
    return response
