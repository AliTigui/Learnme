"""In-memory Excel (.xlsx) workbook builder.

Workbooks are generated in memory with openpyxl and returned as bytes.
Nothing is ever written to disk or stored on the server.
"""

from __future__ import annotations

import datetime as dt
import math
import re
import uuid
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Iterable, Sequence

from django.utils import timezone
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_EXCEL_CELL_TEXT = 32000
MAX_SHEET_ROWS = 1_048_575  # Excel row limit minus header row

_INVALID_SHEET_CHARS_RE = re.compile(r"[\[\]:*?/\\]")
_FORMULA_PREFIXES = ("=", "+", "-", "@")

HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
HEADER_FILL = PatternFill(start_color="15546A", end_color="15546A", fill_type="solid")
HEADER_ALIGNMENT = Alignment(horizontal="left", vertical="center", wrap_text=False)
HEADER_BORDER = Border(bottom=Side(style="medium", color="0E3B4B"))

DATA_FONT = Font(name="Calibri", size=10, color="1D333E")
ZEBRA_FILL = PatternFill(start_color="F4F9FA", end_color="F4F9FA", fill_type="solid")
DATA_ALIGNMENT = Alignment(horizontal="left", vertical="center")
NUMERIC_ALIGNMENT = Alignment(horizontal="right", vertical="center")


@dataclass
class SheetSpec:
    title: str
    headers: Sequence[str]
    rows: Iterable[Sequence[Any]]
    sheet_title: str = ""
    notes: str = ""
    extra_sheets: list["SheetSpec"] = field(default_factory=list)


def sanitize_sheet_name(raw: str, used: set[str]) -> str:
    cleaned = _INVALID_SHEET_CHARS_RE.sub("-", str(raw or "Sheet")).strip().strip("'") or "Sheet"
    cleaned = cleaned[:31]
    candidate = cleaned
    index = 2
    while candidate.lower() in {item.lower() for item in used}:
        suffix = f" ({index})"
        candidate = f"{cleaned[: 31 - len(suffix)]}{suffix}"
        index += 1
    used.add(candidate)
    return candidate


def safe_cell_value(value: Any) -> Any:
    """Convert arbitrary Python/model values into Excel-safe scalar values."""
    if value is None:
        return None
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, Decimal):
        if not value.is_finite():
            return None
        return float(value)
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dt.datetime):
        if value.tzinfo is not None:
            value = timezone.localtime(value)
        return value.replace(tzinfo=None)
    if isinstance(value, dt.date):
        return value
    if isinstance(value, dt.time):
        return value.strftime("%H:%M")
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (list, tuple, set)):
        value = ", ".join(str(item) for item in value if item is not None)
    text = str(value)
    text = ILLEGAL_CHARACTERS_RE.sub("", text)
    text = text.replace("\r\n", "\n").strip("\x00")
    if text.startswith(_FORMULA_PREFIXES):
        # Prevent spreadsheet formula injection when opening untrusted text.
        text = "'" + text
    if len(text) > MAX_EXCEL_CELL_TEXT:
        text = text[: MAX_EXCEL_CELL_TEXT - 3] + "..."
    return text


def _number_format_for(header: str, sample_values: list[Any]) -> str | None:
    lowered = header.strip().lower()
    non_empty = [v for v in sample_values if v is not None]
    if not non_empty:
        return None
    if all(isinstance(v, dt.datetime) for v in non_empty):
        return "yyyy-mm-dd hh:mm"
    if all(isinstance(v, dt.date) and not isinstance(v, dt.datetime) for v in non_empty):
        return "yyyy-mm-dd"
    if all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in non_empty):
        is_id = lowered == "id" or lowered.endswith("_id") or lowered.endswith(" id") or lowered.endswith(" pk")
        if is_id and all(isinstance(v, int) or float(v).is_integer() for v in non_empty):
            return "0"
        if all(isinstance(v, int) for v in non_empty):
            return "#,##0"
        return "#,##0.00"
    return None


def build_workbook(sheets: Sequence[SheetSpec], workbook_title: str = "Learn Me Export") -> bytes:
    """Build a styled, multi-sheet .xlsx workbook in memory and return bytes."""
    expanded: list[SheetSpec] = []
    for spec in sheets:
        expanded.append(spec)
        expanded.extend(spec.extra_sheets)
    if not expanded:
        expanded = [SheetSpec(title="Empty export", headers=["Info"], rows=[["No data selected"]])]

    wb = Workbook(write_only=True)
    wb.properties.title = workbook_title
    wb.properties.creator = "Learn Me StoreApp"
    wb.properties.subject = "Generated on demand"
    used_names: set[str] = set()

    for spec in expanded:
        ws = wb.create_sheet(title=sanitize_sheet_name(spec.title, used_names))
        ws.freeze_panes = "A2"
        ws.sheet_view.showGridLines = True

        headers = [str(h) for h in spec.headers]
        if not headers:
            headers = ["Info"]

        safe_rows: list[list[Any]] = []
        truncated = False
        for row in spec.rows:
            if len(safe_rows) >= MAX_SHEET_ROWS:
                truncated = True
                break
            values = list(row)
            if len(values) < len(headers):
                values.extend([None] * (len(headers) - len(values)))
            elif len(values) > len(headers):
                values = values[: len(headers)]
            safe_rows.append([safe_cell_value(v) for v in values])

        if truncated:
            note_rows = headers + [f"Export truncated at Excel row limit ({MAX_SHEET_ROWS} data rows)."] + [None] * (len(headers) - 2)
            safe_rows.append(note_rows)

        # Column widths must be assigned before the first row is written in
        # write-only mode. Sample up to 600 rows for fast, accurate sizing.
        sample_size = min(len(safe_rows), 600)
        widths: list[float] = []
        formats: list[str | None] = []
        for col_idx, header in enumerate(headers):
            sample_values = [safe_rows[r][col_idx] for r in range(sample_size)]
            max_len = len(str(header))
            for value in sample_values:
                if value is None:
                    continue
                if isinstance(value, dt.datetime):
                    text_len = 19
                elif isinstance(value, dt.date):
                    text_len = 10
                elif isinstance(value, (int, float)) and not isinstance(value, bool):
                    text_len = min(len(f"{value:,.2f}"), 18)
                else:
                    text_len = max((len(part) for part in str(value).splitlines()), default=0)
                if text_len > max_len:
                    max_len = text_len
            widths.append(float(min(max(max_len + 3, 11), 52)))
            formats.append(_number_format_for(header, sample_values))
            ws.column_dimensions[get_column_letter(col_idx + 1)].width = widths[-1]

        # Header row
        header_cells: list[WriteOnlyCell] = []
        for h in headers:
            cell = WriteOnlyCell(ws, value=h)
            cell.font = HEADER_FONT
            cell.fill = HEADER_FILL
            cell.alignment = HEADER_ALIGNMENT
            cell.border = HEADER_BORDER
            header_cells.append(cell)
        ws.append(header_cells)

        # Data rows
        for row_idx, row in enumerate(safe_rows):
            fill = ZEBRA_FILL if row_idx % 2 == 1 else None
            out_row: list[WriteOnlyCell] = []
            for col_idx, value in enumerate(row):
                cell = WriteOnlyCell(ws, value=value)
                cell.font = DATA_FONT
                if fill is not None:
                    cell.fill = fill
                fmt = formats[col_idx] if col_idx < len(formats) else None
                if fmt and value is not None:
                    cell.number_format = fmt
                    cell.alignment = NUMERIC_ALIGNMENT
                else:
                    cell.alignment = DATA_ALIGNMENT
                out_row.append(cell)
            ws.append(out_row)

        last_col = get_column_letter(len(headers))
        last_row = len(safe_rows) + 1
        ws.auto_filter.ref = f"A1:{last_col}{last_row}"

    import io

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def safe_filename(name: str, default_prefix: str = "learnme-export") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", str(name or "")).strip("-._")
    return cleaned[:120] or default_prefix
