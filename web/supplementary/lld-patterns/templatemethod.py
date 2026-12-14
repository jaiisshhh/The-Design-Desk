"""Corrected version of the Template Method example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/templatemethod/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- Upstream only printed "Saving CSV file ..." and never produced a report; every step here
  writes real report text to a text stream (io.StringIO in the demo), so the output can be
  checked instead of narrated.
- ExcelReportExporter labelled the header cells A1, A2, A3 (down one column) while data rows
  used A, B, C; headers are now A1, B1, C1, so headers and data line up in row 1, row 2, ...
- Excel column letters came from chr(64 + n), which breaks after column Z ("[" for column 27);
  column_letter() produces A..Z, AA, AB, ... like a real spreadsheet.
- The Excel footer promised "formulas and totals" but wrote none; it now writes a totals row
  with a =SUM(...) formula under each numeric column.
- CSV values were joined with "," by hand, so a value such as "Doe, John" split into two
  columns; the csv module now quotes it. CSV also overrides the footer hook to write nothing,
  because a trailing "Total rows" line would corrupt the file.
- ReportData took headers from the first row only, silently dropping keys that first appear
  in later rows; headers are now every key in first-seen order (missing cells are blank). Rows
  are also copied on add_row(), so later edits to the caller's dict cannot change the report.
- export_report() is marked typing.final (a type-checker hint that subclasses must not
  override the template), and _finalize_export() became an optional hook instead of an
  abstract step, since writing to an in-memory stream needs no finalisation.
"""

from __future__ import annotations

import csv
import io
from abc import ABC, abstractmethod
from numbers import Number
from typing import Any, TextIO, final


class ReportData:
    """Rows as dictionaries; headers are every key seen, in first-seen order."""

    def __init__(self) -> None:
        self._data: list[dict[str, Any]] = []
        self._headers: list[str] = []

    def add_row(self, row: dict[str, Any]) -> None:
        for key in row:
            if key not in self._headers:
                self._headers.append(key)
        self._data.append(dict(row))

    def get_data(self) -> list[dict[str, Any]]:
        return [dict(row) for row in self._data]

    def get_headers(self) -> list[str]:
        return self._headers.copy()

    def get_row_count(self) -> int:
        return len(self._data)


class AbstractReportExporter(ABC):
    """Abstract template class: export_report() fixes the order of the steps."""

    @final
    def export_report(self, data: ReportData, out: TextIO) -> None:
        """The template method. Subclasses fill in steps; they do not reorder them."""
        self._prepare_export(data, out)
        self._write_header(data, out)
        self._write_data(data, out)
        self._write_footer(data, out)
        self._finalize_export(data, out)

    def export_to_string(self, data: ReportData) -> str:
        buffer = io.StringIO()
        self.export_report(data, buffer)
        return buffer.getvalue()

    # Hooks: sensible defaults that subclasses may override.
    def _prepare_export(self, data: ReportData, out: TextIO) -> None:
        """Default: nothing to prepare."""

    def _write_footer(self, data: ReportData, out: TextIO) -> None:
        out.write(f"Total rows: {data.get_row_count()}\n")

    def _finalize_export(self, data: ReportData, out: TextIO) -> None:
        """Default: nothing to finalise."""

    # Abstract steps: every exporter must provide these.
    @abstractmethod
    def _write_header(self, data: ReportData, out: TextIO) -> None: ...

    @abstractmethod
    def _write_data(self, data: ReportData, out: TextIO) -> None: ...


class CsvReportExporter(AbstractReportExporter):
    def _write_header(self, data: ReportData, out: TextIO) -> None:
        csv.writer(out, lineterminator="\n").writerow(data.get_headers())

    def _write_data(self, data: ReportData, out: TextIO) -> None:
        headers = data.get_headers()
        writer = csv.writer(out, lineterminator="\n")
        for row in data.get_data():
            writer.writerow([row.get(h, "") for h in headers])

    def _write_footer(self, data: ReportData, out: TextIO) -> None:
        """Overridden hook: a CSV file has no footer line."""


class PdfReportExporter(AbstractReportExporter):
    """A plain-text page layout standing in for a PDF (no PDF library in the stdlib)."""

    def _prepare_export(self, data: ReportData, out: TextIO) -> None:
        out.write("EMPLOYEE REPORT\n")

    def _write_header(self, data: ReportData, out: TextIO) -> None:
        out.write(" | ".join(data.get_headers()) + "\n")

    def _write_data(self, data: ReportData, out: TextIO) -> None:
        headers = data.get_headers()
        for row in data.get_data():
            out.write(" | ".join(str(row.get(h, "")) for h in headers) + "\n")

    def _write_footer(self, data: ReportData, out: TextIO) -> None:
        super()._write_footer(data, out)  # extend the default hook
        out.write("Page 1 of 1\n")


def column_letter(index: int) -> str:
    """1 -> A, 26 -> Z, 27 -> AA, 28 -> AB (spreadsheet column names)."""
    letters = ""
    while index > 0:
        index, remainder = divmod(index - 1, 26)
        letters = chr(ord("A") + remainder) + letters
    return letters


class ExcelReportExporter(AbstractReportExporter):
    """Writes one 'ADDRESS: value' line per cell, as a stand-in for a workbook."""

    def _prepare_export(self, data: ReportData, out: TextIO) -> None:
        out.write("[Sheet1]\n")

    def _write_header(self, data: ReportData, out: TextIO) -> None:
        for col, header in enumerate(data.get_headers(), start=1):
            out.write(f"{column_letter(col)}1: {header} (bold)\n")  # A1, B1, C1: one row

    def _write_data(self, data: ReportData, out: TextIO) -> None:
        headers = data.get_headers()
        for row_number, row in enumerate(data.get_data(), start=2):
            for col, header in enumerate(headers, start=1):
                out.write(f"{column_letter(col)}{row_number}: {row.get(header, '')}\n")

    def _write_footer(self, data: ReportData, out: TextIO) -> None:
        last_data_row = data.get_row_count() + 1
        totals_row = last_data_row + 1
        out.write(f"A{totals_row}: Total\n")
        for col, header in enumerate(data.get_headers(), start=1):
            values = [row.get(header) for row in data.get_data()]
            if col > 1 and values and all(isinstance(v, Number) for v in values):
                letter = column_letter(col)
                out.write(f"{letter}{totals_row}: =SUM({letter}2:{letter}{last_data_row})\n")


def create_sample_data() -> ReportData:
    data = ReportData()
    data.add_row({"Name": "John Doe", "Department": "Engineering", "Salary": 85000})
    data.add_row({"Name": "Jane Smith", "Department": "Marketing", "Salary": 75000})
    data.add_row({"Name": "Bob Johnson", "Department": "Sales", "Salary": 65000})
    data.add_row({"Name": "Alice Brown", "Department": "Engineering", "Salary": 90000})
    return data


if __name__ == "__main__":
    report_data = create_sample_data()
    outputs: dict[str, str] = {}
    for label, exporter in (
        ("CSV", CsvReportExporter()),
        ("PDF", PdfReportExporter()),
        ("Excel", ExcelReportExporter()),
    ):
        outputs[label] = exporter.export_to_string(report_data)
        print(f"--- {label} export (same steps, different format) ---")
        print(outputs[label], end="")

    # CSV: parseable, no footer line.
    rows = list(csv.reader(io.StringIO(outputs["CSV"])))
    assert rows[0] == ["Name", "Department", "Salary"]
    assert rows[1] == ["John Doe", "Engineering", "85000"]
    assert len(rows) == 1 + 4

    # PDF: default footer hook extended with super().
    assert outputs["PDF"].splitlines()[-2:] == ["Total rows: 4", "Page 1 of 1"]

    # Excel: headers across row 1, data from row 2, a totals formula, no A2 header.
    excel = outputs["Excel"].splitlines()
    assert "A1: Name (bold)" in excel and "B1: Department (bold)" in excel
    assert "C1: Salary (bold)" in excel
    assert "A2: John Doe" in excel and "B2: Engineering" in excel
    assert not any(line.startswith("A2: Department") for line in excel)
    assert "C6: =SUM(C2:C5)" in excel
    assert [column_letter(n) for n in (1, 26, 27, 52, 703)] == ["A", "Z", "AA", "AZ", "AAA"]

    # Edge cases upstream got wrong: commas in values, and keys that appear in later rows.
    tricky = ReportData()
    source_row = {"Name": "Doe, John", "Salary": 1}
    tricky.add_row(source_row)
    tricky.add_row({"Name": "Kim", "Salary": 2, "Office": "Berlin"})
    source_row["Name"] = "changed later"  # must not leak into the report
    rows = list(csv.reader(io.StringIO(CsvReportExporter().export_to_string(tricky))))
    assert rows == [["Name", "Salary", "Office"], ["Doe, John", "1", ""], ["Kim", "2", "Berlin"]]

    # A subclass that skips an abstract step cannot even be instantiated.
    class BrokenExporter(AbstractReportExporter):
        def _write_header(self, data: ReportData, out: TextIO) -> None:
            out.write("header\n")

    try:
        BrokenExporter()  # type: ignore[abstract]
    except TypeError:
        pass
    else:
        raise AssertionError("missing abstract step was not caught")

    print("All template method checks passed.")
