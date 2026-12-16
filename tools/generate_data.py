"""Regenerate the small, deterministic datasets used by the lessons.

Run from the project root with Python 3.10+ and numpy / openpyxl installed:

    python tools/generate_data.py

The files under data/ are committed, so learners never need to run this script.
"""

from __future__ import annotations

import csv
from pathlib import Path

import numpy as np
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


def style_sheet(ws) -> None:
    header_fill = PatternFill("solid", fgColor="17212B")
    for cell in ws[1]:
        cell.font = Font(color="FFFFFF", bold=True)
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center")
    for column_cells in ws.columns:
        width = max(len(str(cell.value or "")) for cell in column_cells) + 4
        ws.column_dimensions[get_column_letter(column_cells[0].column)].width = min(width, 22)
    ws.freeze_panes = "A2"


def write_inspection_workbook() -> None:
    rows = [
        ("DY-001", "东岳精密", 30.012),
        ("DY-002", "东岳精密", 30.024),
        ("DY-003", "东岳精密", 29.947),
        ("DY-004", "东岳精密", 30.006),
        ("DY-005", "东岳精密", 30.018),
        ("DY-006", "东岳精密", 30.031),
        ("HX-101", "恒信机加", 29.944),
        ("HX-102", "恒信机加", 30.061),
        ("HX-103", "恒信机加", 30.002),
        ("HX-104", "恒信机加", 30.048),
        ("HX-105", "恒信机加", 29.938),
        ("HX-106", "恒信机加", 30.011),
        ("QH-201", "启航精工", 30.053),
        ("QH-202", "启航精工", 30.009),
        ("QH-203", "启航精工", 29.972),
        ("QH-204", "启航精工", 30.041),
        ("QH-205", "启航精工", 30.064),
        ("QH-206", "启航精工", 30.015),
    ]
    wb = Workbook()
    ws = wb.active
    ws.title = "inspection"
    ws.append(["part_id", "supplier", "nominal_mm", "measured_mm"])
    for part_id, supplier, measured in rows:
        ws.append([part_id, supplier, 30.000, measured])
    style_sheet(ws)
    wb.save(DATA / "incoming_inspection.xlsx")


def write_vibration_csv() -> None:
    rng = np.random.default_rng(20251215)
    time_s = np.linspace(0.0, 2.0, 1201)
    accel_g = (
        0.45 * np.sin(2 * np.pi * 24.0 * time_s)
        + 0.18 * np.sin(2 * np.pi * 96.0 * time_s + 0.6)
        + 0.06 * np.sin(2 * np.pi * 215.0 * time_s + 1.1)
        + rng.normal(0.0, 0.022, time_s.size)
        - 1.72 * np.exp(-(((time_s - 1.15) / 0.018) ** 2))
    )
    with (DATA / "vibration.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["time_s", "accel_g"])
        for t, a in zip(time_s, accel_g):
            writer.writerow([f"{t:.5f}", f"{a:.6f}"])


def write_tensile_files() -> None:
    specimens = [
        {
            "specimen": "AL1",
            "material": "6061-T6 铝合金",
            "diameter_mm": 10.00,
            "gauge_length_mm": 50.00,
            "E_GPa": 69.0,
            "yield_MPa": 250.0,
            "Rm_MPa": 310.0,
            "strain_peak": 0.085,
            "strain_fracture": 0.130,
            "seed": 11,
        },
        {
            "specimen": "AL2",
            "material": "6061-T6 铝合金",
            "diameter_mm": 10.00,
            "gauge_length_mm": 50.00,
            "E_GPa": 70.5,
            "yield_MPa": 255.0,
            "Rm_MPa": 316.0,
            "strain_peak": 0.090,
            "strain_fracture": 0.140,
            "seed": 12,
        },
        {
            "specimen": "S1",
            "material": "45钢",
            "diameter_mm": 10.00,
            "gauge_length_mm": 50.00,
            "E_GPa": 205.0,
            "yield_MPa": 355.0,
            "Rm_MPa": 580.0,
            "strain_peak": 0.160,
            "strain_fracture": 0.240,
            "seed": 13,
        },
        {
            "specimen": "S2",
            "material": "45钢",
            "diameter_mm": 10.00,
            "gauge_length_mm": 50.00,
            "E_GPa": 208.0,
            "yield_MPa": 365.0,
            "Rm_MPa": 592.0,
            "strain_peak": 0.170,
            "strain_fracture": 0.250,
            "seed": 14,
        },
    ]

    long_rows: list[tuple[str, float, float]] = []
    meta_rows: list[list[object]] = []

    for item in specimens:
        rng = np.random.default_rng(item["seed"])
        E = item["E_GPa"] * 1000.0  # MPa
        eps_y = item["yield_MPa"] / E
        eps_u = item["strain_peak"]
        eps_f = item["strain_fracture"]

        # Dense points in the elastic region make the E fit stable; a handful of
        # points after yield and after the peak keep the CSV small.
        elastic = np.linspace(0.0, eps_y, 16)
        hardening = eps_y + np.linspace(0.0, eps_u - eps_y, 39)[1:]
        necking = eps_u + np.linspace(0.0, eps_f - eps_u, 29)[1:]
        strain = np.concatenate([elastic, hardening, necking])

        stress = np.empty_like(strain)
        elastic_mask = strain <= eps_y
        hardening_mask = (strain > eps_y) & (strain <= eps_u)
        necking_mask = strain > eps_u

        stress[elastic_mask] = E * strain[elastic_mask]
        frac = (strain[hardening_mask] - eps_y) / (eps_u - eps_y)
        stress[hardening_mask] = item["yield_MPa"] + (
            item["Rm_MPa"] - item["yield_MPa"]
        ) * np.power(frac, 0.42)
        drop = 0.18 * (strain[necking_mask] - eps_u) / (eps_f - eps_u)
        stress[necking_mask] = item["Rm_MPa"] * (1.0 - drop)

        stress += rng.normal(0.0, 0.22, strain.size)
        stress[0] = 0.0

        area = np.pi * item["diameter_mm"] ** 2 / 4.0
        force_kN = stress * area / 1000.0
        displacement_mm = strain * item["gauge_length_mm"]
        for f, d in zip(force_kN, displacement_mm):
            long_rows.append((item["specimen"], float(f"{f:.4f}"), float(f"{d:.5f}")))

        meta_rows.append(
            [
                item["specimen"],
                item["material"],
                item["diameter_mm"],
                item["gauge_length_mm"],
            ]
        )

    with (DATA / "tensile_curves.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["specimen", "force_kN", "displacement_mm"])
        writer.writerows(long_rows)

    wb = Workbook()
    ws = wb.active
    ws.title = "specimens"
    ws.append(["specimen", "material", "diameter_mm", "gauge_length_mm"])
    for row in meta_rows:
        ws.append(row)
    style_sheet(ws)
    wb.save(DATA / "specimen_meta.xlsx")


def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    write_inspection_workbook()
    write_vibration_csv()
    write_tensile_files()
    for path in sorted(DATA.iterdir()):
        print(f"wrote {path.relative_to(ROOT)} ({path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
