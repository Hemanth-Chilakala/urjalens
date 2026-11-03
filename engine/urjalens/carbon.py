"""Heat allocations and an illustrative, unverified iron-and-steel Carbon Passport.

CBAM embedded emissions here are direct + precursor emissions. Electricity is
reported separately for buyers' Scope 3 and is not counted in the iron-and-steel
CBAM obligation (Regulation (EU) 2023/956, Annex II). No certificate cost is modelled.
"""

from __future__ import annotations

from datetime import date, datetime
from io import BytesIO
import re
from xml.sax.saxutils import escape

import numpy as np
import pandas as pd

from .config import DEFAULT, PlantConfig
from .model import CarbonPassport

# Assumption: 3% metallic-charge melt loss; replace with a measured mass balance.
MELT_LOSS_SHARE = 0.03
# Assumption: illustrative retrofit kit specification, not a calibration certificate.
METER_ACCURACY_CLASS = "Class 0.5S incomer, Class 1 CTs (assumed kit spec)"
EMISSION_COLUMNS = (
    "heat_id", "start", "grade", "tonnes", "good_t", "kwh_furnace",
    "kwh_aux_alloc", "scope2_t", "scope1_t", "precursor_t",
    "cbam_embedded_t", "total_t", "t_co2_per_t_good",
)


def is_cbam_covered(cn_code: str, cfg: PlantConfig = DEFAULT) -> bool:
    """Prototype heading check, not a customs classification or Annex-I legal opinion.

    All chapter-72 headings are treated as covered per the prototype contract;
    actual Annex-I exclusions and the complete CN subheading require verification.
    """
    digits = re.sub(r"[\s.]", "", str(cn_code))
    if not digits.isdigit() or len(digits) < 4:
        return False
    return digits.startswith("72") or digits[:4] in cfg.carbon.cbam_covered_73_headings


def _validate_readings(readings: pd.DataFrame) -> None:
    if not isinstance(readings.index, pd.DatetimeIndex):
        raise ValueError("readings require a DatetimeIndex")
    if not readings.index.is_monotonic_increasing or readings.index.has_duplicates:
        raise ValueError("readings must be sorted with unique minute timestamps")
    if len(readings) and (readings.index != readings.index.floor("min")).any():
        raise ValueError("readings must be minute-aligned")
    for c in ("incomer_kw", "furnace"):
        values = readings[c].dropna().to_numpy(float)
        if not np.isfinite(values).all() or (values < 0).any():
            raise ValueError(f"{c} must contain nonnegative finite power or missing data")


def _matched(heats: pd.DataFrame) -> pd.DataFrame:
    if heats.empty:
        return heats.copy()
    if not {"tonnes", "grade", "kwh"} <= set(heats.columns):
        return pd.DataFrame(columns=[*heats.columns, "tonnes", "grade"])
    valid = (heats["tonnes"].notna() & (heats["tonnes"] > 0)
             & heats["grade"].notna() & heats["kwh"].notna())
    h = heats.loc[valid].copy()
    if not np.isfinite(h[["tonnes", "kwh"]].to_numpy(float)).all() or (h["kwh"] < 0).any():
        raise ValueError("matched tonnes and heat kWh must be finite and nonnegative")
    return h


def heat_emissions(heats: pd.DataFrame, readings: pd.DataFrame,
                   cfg: PlantConfig = DEFAULT) -> pd.DataFrame:
    """Allocate the supplied period's auxiliary energy and LPG by matched tonnes.

    Furnace energy is each matched heat's ``kwh``. Auxiliary energy is the
    minute integral of max(incomer - furnace, 0), including idle days. LPG is
    charged once per detected production day. Metallic charge = liquid / 0.97;
    returns carry zero precursor burden to avoid double counting. All intensities
    use good castings = tapped tonnes * casting_yield. Missing minutes are never
    silently filled. Unmatched furnace energy cannot be assigned to a product.
    """
    _validate_readings(readings)
    if not 0 < cfg.plant.casting_yield <= 1:
        raise ValueError("casting_yield must be in (0, 1]")
    mix = cfg.carbon.charge_mix
    if not np.isclose(sum(v[0] for v in mix.values()), 1):
        raise ValueError("charge_mix shares must sum to 1")
    if any(share < 0 or ef < 0 for share, ef in mix.values()):
        raise ValueError("charge_mix shares and emission factors must be nonnegative")
    h = _matched(heats)
    if h.empty:
        return pd.DataFrame(columns=EMISSION_COLUMNS)
    aux = float((readings.incomer_kw - readings.furnace).clip(lower=0).sum() / 60)
    days = pd.DatetimeIndex(heats.start).normalize().nunique()
    shares = h.tonnes / h.tonnes.sum()
    h["good_t"] = h.tonnes * cfg.plant.casting_yield
    h["kwh_furnace"] = h.kwh
    h["kwh_aux_alloc"] = shares * aux
    h["scope2_t"] = (h.kwh_furnace + h.kwh_aux_alloc) * cfg.carbon.grid_ef_t_per_mwh / 1000
    h["scope1_t"] = shares * days * cfg.carbon.lpg_ladle_preheat_t_co2_per_day
    precursor_ef = sum(share * ef for name, (share, ef) in mix.items()
                       if name != "foundry_returns")
    h["precursor_t"] = h.tonnes / (1 - MELT_LOSS_SHARE) * precursor_ef
    h["cbam_embedded_t"] = h.scope1_t + h.precursor_t
    h["total_t"] = h.cbam_embedded_t + h.scope2_t
    h["t_co2_per_t_good"] = h.total_t / h.good_t
    return h.loc[:, EMISSION_COLUMNS].reset_index(drop=True)


def _bound(value, index: pd.DatetimeIndex) -> pd.Timestamp:
    ts = pd.Timestamp(value)
    if index.tz is not None:
        return ts.tz_localize(index.tz) if ts.tzinfo is None else ts.tz_convert(index.tz)
    if ts.tzinfo is not None:
        raise ValueError("period and readings must have compatible timezones")
    return ts


def passport(heats: pd.DataFrame, readings: pd.DataFrame, cfg: PlantConfig,
             start: str | date | datetime | pd.Timestamp,
             end: str | date | datetime | pd.Timestamp) -> CarbonPassport:
    """Build a simulated passport for [start, end); only whole heats are accepted.

    Direct + precursor are CBAM embedded emissions; indirect electricity is
    separately reported for buyers' Scope 3, not the iron-and-steel obligation.
    This allocation is a prototype, not a verified installation emissions report.
    """
    _validate_readings(readings)
    lo, hi = _bound(start, readings.index), _bound(end, readings.index)
    if hi <= lo or lo != lo.floor("min") or hi != hi.floor("min"):
        raise ValueError("period must have positive whole-minute duration")
    r = readings.loc[(readings.index >= lo) & (readings.index < hi)]
    h = heats.loc[(heats.start >= lo) & (heats.start < hi)].copy()
    if ((h.end > hi).any() or ((heats.start < lo) & (heats.end > lo)).any()):
        raise ValueError("passport boundaries must not split a heat")
    emissions = heat_emissions(h, r, cfg)
    good_t = float(emissions.good_t.sum())
    if good_t <= 0:
        raise ValueError("passport requires at least one matched heat with good tonnes")
    expected = int((hi - lo).total_seconds() / 60)
    observed = int(r[["incomer_kw", "furnace"]].notna().all(axis=1).sum())
    quality = {
        "share_minutes_with_data": observed / expected,
        "expected_minutes": expected, "minutes_with_data": observed,
        "missing_minutes": expected - observed, "gaps_filled": 0,
        "heats_matched": len(emissions), "heats_detected": len(h),
        "meter_accuracy_class": METER_ACCURACY_CLASS,
    }
    notes = [
        "Provenance: simulated period data; not a verified CBAM report.",
        "For iron and steel, CBAM embedded = direct + precursor emissions. Indirect electricity is reported separately for buyers' Scope 3, not counted in the CBAM obligation.",
        "Actual verified values matter: otherwise the EU importer must use default values, which are set conservatively. No EU default-value numbers are assumed here.",
        f"Assumed melt loss {MELT_LOSS_SHARE:.0%}; casting yield {cfg.plant.casting_yield:.0%}. Precursor factors and the grid EF are configurable assumptions; returns carry zero to avoid double counting.",
        "Auxiliary energy for the whole period and LPG per detected production day are allocated by matched tonnes. Unmatched heat furnace energy is excluded; incomplete matching can bias intensities.",
        "Missing minutes are not filled; check completeness before interpreting intensities. The heading-only coverage check needs current Annex-I and CN verification (including chapter-72 exclusions).",
    ]
    return CarbonPassport(
        product=cfg.carbon.cbam_product, cn_code=cfg.carbon.cbam_cn_code,
        cbam_covered=is_cbam_covered(cfg.carbon.cbam_cn_code, cfg),
        installation=f"{cfg.plant.name}, {cfg.plant.city}, {cfg.plant.state}",
        period_start=lo.isoformat(), period_end=hi.isoformat(), good_t=good_t,
        electricity_kwh_per_t=float((emissions.kwh_furnace + emissions.kwh_aux_alloc).sum() / good_t),
        direct_t_co2_per_t=float(emissions.scope1_t.sum() / good_t),
        precursor_t_co2_per_t=float(emissions.precursor_t.sum() / good_t),
        cbam_embedded_t_co2_per_t=float(emissions.cbam_embedded_t.sum() / good_t),
        indirect_t_co2_per_t=float(emissions.scope2_t.sum() / good_t),
        total_t_co2_per_t=float(emissions.total_t.sum() / good_t),
        grid_ef_t_per_mwh=cfg.carbon.grid_ef_t_per_mwh,
        method="Metered furnace energy + mass-allocated auxiliary energy and LPG; charge-mix precursor mass balance; good-casting yield basis.",
        data_quality=quality, notes=notes, provenance="simulated",
    )


def period_summary(daily_or_readings: pd.DataFrame, cfg: PlantConfig = DEFAULT,
                   *, heats: pd.DataFrame | None = None) -> dict:
    """Plant Scope 1/2 totals; daily schema or minute readings plus detected heats.

    Includes all incomer energy, including unmatched furnace energy. A daily
    frame supplies production_day/good_t; minute readings need heats for output.
    Missing good tonnes give a null intensity, not an invented production figure.
    """
    frame = daily_or_readings
    if "kwh" in frame and "production_day" in frame:
        kwh = float(frame.kwh.sum())
        days = int(frame.production_day.sum())
        good = float(frame.good_t.sum()) if "good_t" in frame else 0.0
    else:
        _validate_readings(frame)
        kwh = float(frame.incomer_kw.sum() / 60)
        days = 0 if heats is None else pd.DatetimeIndex(heats.start).normalize().nunique()
        matched = pd.DataFrame() if heats is None else _matched(heats)
        good = 0.0 if matched.empty else float(matched.tonnes.sum() * cfg.plant.casting_yield)
    s1 = days * cfg.carbon.lpg_ladle_preheat_t_co2_per_day
    s2 = kwh * cfg.carbon.grid_ef_t_per_mwh / 1000
    return {"kwh": kwh, "scope1_t": s1, "scope2_t": s2, "good_t": good,
            "t_co2_per_t_good": (s1 + s2) / good if good > 0 else None,
            "provenance": "simulated"}


def passport_pdf(p: CarbonPassport, cfg: PlantConfig = DEFAULT) -> bytes:
    """Return a branded A4 report using only built-in Helvetica fonts."""
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    stream = BytesIO()
    green, accent = colors.HexColor("#0b3d2e"), colors.HexColor("#3dcd58")
    ink, line = colors.HexColor("#52514e"), colors.HexColor("#e1e0d9")
    body = ParagraphStyle("Body", fontName="Helvetica", fontSize=9, leading=13,
                          textColor=ink, alignment=TA_LEFT, spaceAfter=6)
    label = ParagraphStyle("Label", parent=body, fontName="Helvetica-Bold", textColor=green)

    def paragraph(value, style=body):
        # Helvetica lacks the rupee glyph. Normalise user-provided text too.
        value = str(value).replace("₹", "Rs").replace("CO₂", "CO2")
        value = value.replace("–", "-").replace("—", "-")
        return Paragraph(escape(value), style)

    def page(canvas, doc):
        w, h = A4
        canvas.saveState()
        canvas.setFillColor(green)
        canvas.rect(0, h - 85, w, 85, stroke=0, fill=1)
        canvas.setFillColor(colors.white)
        canvas.setFont("Helvetica-Bold", 24)
        canvas.drawString(42, h - 39, "UrjaLens")
        canvas.setFont("Helvetica", 13)
        canvas.drawRightString(w - 42, h - 39, "Carbon Passport")
        canvas.setFillColor(accent)
        canvas.setFont("Helvetica-Bold", 9)
        canvas.drawString(42, h - 62, "ENERGY INTELLIGENCE FOR SME FOUNDRIES")
        canvas.setStrokeColor(line)
        canvas.line(42, 48, w - 42, 48)
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(ink)
        canvas.drawString(42, 34, f"Generated by UrjaLens · provenance: {p.provenance} · not a verified CBAM report")
        canvas.drawRightString(w - 42, 21, f"{doc.page}")
        canvas.restoreState()

    story = [paragraph(p.product, label), paragraph(f"CN {p.cn_code}  |  Heading check: {'covered' if p.cbam_covered else 'not covered'}"),
             paragraph(p.installation), paragraph(f"Period [start, end): {p.period_start} to {p.period_end}"),
             paragraph(f"Good castings: {p.good_t:,.3f} t  |  Grid EF: {p.grid_ef_t_per_mwh:.3f} t CO2/MWh"), Spacer(1, 8)]
    rows = [[paragraph("Emissions on good-casting basis", label), paragraph("t CO2 / t", label)]]
    for title, value in (
        ("Direct - site Scope 1", p.direct_t_co2_per_t),
        ("Precursors - metallic charge", p.precursor_t_co2_per_t),
        ("CBAM embedded - direct + precursor", p.cbam_embedded_t_co2_per_t),
        ("Indirect - electricity, reported separately", p.indirect_t_co2_per_t),
        ("Total - direct + precursor + indirect", p.total_t_co2_per_t),
    ):
        rows.append([paragraph(title), paragraph(f"{value:,.4f}")])
    table = Table(rows, colWidths=[385, A4[0] - 84 - 385], hAlign="LEFT")
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f0f5f1")),
        ("BACKGROUND", (0, 3), (-1, 3), colors.HexColor("#e8f7eb")),
        ("LINEBELOW", (0, 0), (-1, -1), 0.5, line),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.extend([table, Spacer(1, 12), paragraph(f"Electricity: {p.electricity_kwh_per_t:,.1f} kWh / t good castings", label),
                  paragraph(p.method), paragraph("DATA QUALITY", label)])
    quality_text = []
    for key, value in p.data_quality.items():
        text = f"{value:.1%}" if key == "share_minutes_with_data" else str(value)
        quality_text.append(f"{key.replace('_', ' ').capitalize()}: {text}")
    story.append(paragraph(" | ".join(quality_text)))
    story.extend([Spacer(1, 6), paragraph("BOUNDARIES AND NOTES", label)])
    story.extend(paragraph(f"{i}. {note}") for i, note in enumerate(p.notes, 1))
    SimpleDocTemplate(stream, pagesize=A4, rightMargin=42, leftMargin=42,
                      topMargin=105, bottomMargin=65, title="UrjaLens Carbon Passport",
                      author="UrjaLens").build(story, onFirstPage=page, onLaterPages=page)
    return stream.getvalue()
