"""Heat allocations and an illustrative, unverified iron-and-steel Carbon Passport.

CBAM embedded emissions here are direct + precursor emissions. Electricity is
reported separately for buyers' Scope 3 and is not counted in the iron-and-steel
CBAM obligation (Regulation (EU) 2023/956, Annex II). No certificate cost is modelled.
"""

from __future__ import annotations

from datetime import date, datetime
import hashlib
from io import BytesIO
import re
from xml.sax.saxutils import escape

import numpy as np
import pandas as pd

from .config import DEFAULT, PlantConfig
from .heats import heat_flags
from .model import CarbonPassport

# Assumption: 3% metallic-charge melt loss; replace with a measured mass balance.
MELT_LOSS_SHARE = 0.03
# Assumption: illustrative retrofit kit specification, not a calibration certificate.
METER_ACCURACY_CLASS = "Class 0.5S incomer, Class 1 CTs (assumed kit spec)"
EMISSION_COLUMNS = (
    "heat_id", "start", "grade", "tonnes", "good_t", "kwh_furnace",
    "kwh_aux_alloc", "scope2_t", "scope1_t", "precursor_t", "other_upstream_t",
    "cbam_embedded_t", "total_t", "t_co2_per_t_good", "month",
)
# Heat flags that mean the meter and the pour log describe different heats. Such a
# heat pairs a whole weight with part of its energy (or the reverse), so it gets no
# product emissions until someone reconciles it.
UNRECONCILED_FLAGS = ("possible_split", "possible_merged")
# Chapter-72 headings excluded from the prototype heading screen: 7204 is ferrous
# waste and scrap, which CBAM Annex I does not cover.
EXCLUDED_72_HEADINGS = ("7204",)
WORKSHEET_TITLE = "Illustrative supplier emissions worksheet"


def is_cbam_covered(cn_code: str, cfg: PlantConfig = DEFAULT) -> bool:
    """Prototype heading check, not a customs classification or Annex-I legal opinion.

    Chapter-72 headings except 7204 (scrap) and the configured chapter-73
    headings are treated as covered; the complete CN subheading and current
    Annex I require verification.
    """
    digits = re.sub(r"[\s.]", "", str(cn_code))
    if not digits.isdigit() or len(digits) < 4:
        return False
    if digits[:4] in EXCLUDED_72_HEADINGS:
        return False
    return digits.startswith("72") or digits[:4] in cfg.carbon.cbam_covered_73_headings


def products(cfg: PlantConfig = DEFAULT) -> list[dict]:
    """The illustrative product per grade, with its CN code and heading screen."""
    return [{"key": key, "product": p["product"], "cn_code": p["cn_code"], "grade": p["grade"],
             "cbam_covered": is_cbam_covered(p["cn_code"], cfg), "cn_note": p.get("cn_note", "")}
            for key, p in cfg.carbon.products.items()]


def product_info(cfg: PlantConfig, product_key: str | None = None) -> dict:
    key = product_key or cfg.carbon.default_product
    if key not in cfg.carbon.products:
        raise ValueError(f"Unknown product {key!r}; use one of {sorted(cfg.carbon.products)}")
    return {"key": key, **cfg.carbon.products[key]}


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


def unreconciled_flag(heat, cfg: PlantConfig = DEFAULT) -> str | None:
    """The ``heat_flags`` reason this heat cannot carry product emissions, or None.

    The one rule for "the meter and the pour log disagree on this heat"; the M&V
    prompts use it too.
    """
    return next((f for f in heat_flags(heat, cfg) if f in UNRECONCILED_FLAGS), None)


def product_heats(heats: pd.DataFrame, cfg: PlantConfig = DEFAULT) -> pd.DataFrame:
    """Matched heats that may carry product emissions (unreconciled ones left out)."""
    h = _matched(heats)
    return h.loc[[unreconciled_flag(r, cfg) is None for r in h.itertuples(index=False)]]


def mix_factors(cfg: PlantConfig, grade) -> tuple[float, float]:
    """(CBAM precursor, other upstream) t CO2 per t metallic charge for a grade's assumed mix.

    Returns carry zero (avoids double counting) whatever factor is supplied.
    """
    mix = cfg.carbon.mix_for(grade)
    precursors = set(cfg.carbon.cbam_precursors)
    precursor = sum(share * ef for name, (share, ef) in mix.items() if name != "foundry_returns" and name in precursors)
    other = sum(share * ef for name, (share, ef) in mix.items() if name != "foundry_returns" and name not in precursors)
    return float(precursor), float(other)


def pig_iron_lever(cfg: PlantConfig, grade=None, points: float = 0.10) -> dict:
    """t CO2 per t good added by +``points`` of pig iron in the charge (the main CBAM lever)."""
    ef = cfg.carbon.mix_for(grade).get("pig_iron", (0.0, 0.0))[1]
    per_good = points * ef / ((1 - MELT_LOSS_SHARE) * cfg.plant.casting_yield)
    return {"points": points, "pig_iron_ef_t_per_t": ef, "t_co2_per_t_good": per_good,
            "formula": (f"{points:.2f} x EF {ef:g} / ((1 - {MELT_LOSS_SHARE:.0%} melt loss) x {cfg.plant.casting_yield:.2f} yield) "
                        f"= {per_good:.3f} t CO2 per t good"),
            "text": f"+{points * 100:.0f} pp pig iron adds {per_good:.2f} t CO2 per t good",
            "ef_note": cfg.carbon.pig_iron_ef_note}


def heat_emissions(heats: pd.DataFrame, readings: pd.DataFrame,
                   cfg: PlantConfig = DEFAULT) -> pd.DataFrame:
    """Product emissions per matched, reconciled heat (see ``heat_allocation``).

    Heats flagged by ``unreconciled_flag`` get no row. They still take their share
    of auxiliary energy and LPG first, so the other heats' figures do not move.
    """
    every = heat_allocation(heats, readings, cfg)
    return every.loc[every.unreconciled.isna(), list(EMISSION_COLUMNS)].reset_index(drop=True)


def heat_allocation(heats: pd.DataFrame, readings: pd.DataFrame,
                    cfg: PlantConfig = DEFAULT) -> pd.DataFrame:
    """Allocate the supplied period's auxiliary energy and LPG by matched tonnes.

    Furnace energy is each matched heat's ``kwh``. Auxiliary energy is the
    minute integral of max(incomer - furnace, 0), including idle days. LPG is
    charged once per detected production day. Metallic charge = liquid / 0.97;
    returns carry zero precursor burden to avoid double counting. All intensities
    use good castings = tapped tonnes * casting_yield. Missing minutes are never
    silently filled. Unmatched furnace energy cannot be assigned to a product.
    ``unreconciled`` holds the flag of a heat whose meter energy and logged weight
    disagree: its row is for the energy balance only, never a product figure.
    """
    _validate_readings(readings)
    if not 0 < cfg.plant.casting_yield <= 1:
        raise ValueError("casting_yield must be in (0, 1]")
    for mix in (cfg.carbon.charge_mix, *cfg.carbon.charge_mix_by_grade.values()):
        if not np.isclose(sum(v[0] for v in mix.values()), 1):
            raise ValueError("charge_mix shares must sum to 1")
        if any(share < 0 or ef < 0 for share, ef in mix.values()):
            raise ValueError("charge_mix shares and emission factors must be nonnegative")
    h = _matched(heats)
    if h.empty:
        return pd.DataFrame(columns=[*EMISSION_COLUMNS, "unreconciled"])
    h["unreconciled"] = pd.Series([unreconciled_flag(r, cfg) for r in h.itertuples(index=False)],
                                  index=h.index, dtype=object)
    tz = readings.index.tz
    starts = pd.DatetimeIndex(h.start)
    h["month"] = (starts.tz_convert(tz) if tz is not None and starts.tz is not None else starts).strftime("%Y-%m")
    aux_kw = (readings.incomer_kw - readings.furnace).clip(lower=0)
    aux_by_month = (aux_kw.groupby(readings.index.strftime("%Y-%m")).sum() / 60) if len(readings) else pd.Series(dtype=float)
    all_starts = pd.DatetimeIndex(heats.start)
    all_starts = all_starts.tz_convert(tz) if tz is not None and all_starts.tz is not None else all_starts
    days_by_month = pd.Series(all_starts.normalize()).groupby(all_starts.strftime("%Y-%m")).nunique()
    # Allocate within each month: that month's auxiliary kWh and LPG days are
    # shared by that month's matched tonnes only.
    month_tonnes = h.groupby("month").tonnes.transform("sum")
    shares = h.tonnes / month_tonnes
    h["good_t"] = h.tonnes * cfg.plant.casting_yield
    h["kwh_furnace"] = h.kwh
    h["kwh_aux_alloc"] = shares * h.month.map(aux_by_month).fillna(0.0)
    h["scope2_t"] = (h.kwh_furnace + h.kwh_aux_alloc) * cfg.carbon.grid_ef_t_per_mwh / 1000
    h["scope1_t"] = shares * h.month.map(days_by_month).fillna(0) * cfg.carbon.lpg_ladle_preheat_t_co2_per_day
    precursor_ef = h.grade.map(lambda g: mix_factors(cfg, g)[0]).astype(float)
    other_ef = h.grade.map(lambda g: mix_factors(cfg, g)[1]).astype(float)
    charge = h.tonnes / (1 - MELT_LOSS_SHARE)
    h["precursor_t"] = charge * precursor_ef
    h["other_upstream_t"] = charge * other_ef
    h["cbam_embedded_t"] = h.scope1_t + h.precursor_t
    h["total_t"] = h.cbam_embedded_t + h.other_upstream_t + h.scope2_t
    h["t_co2_per_t_good"] = h.total_t / h.good_t
    return h.loc[:, [*EMISSION_COLUMNS, "unreconciled"]].reset_index(drop=True)


def _and(items) -> str:
    items = list(items)
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} and {items[-1]}"


def excluded_heats(heats: pd.DataFrame, cfg: PlantConfig = DEFAULT) -> list[dict]:
    """Matched heats left out of every product figure, with the reason in plain words.

    A split cycle leaves a second signature beside it with no pour-log weight. That
    one never had a product figure (its energy is unmatched); it is named here
    because the two must be checked together.
    """
    h = _matched(heats)
    if h.empty:
        return []
    h = h.assign(flag=[unreconciled_flag(r, cfg) for r in h.itertuples(index=False)])
    h = h.loc[h.flag.notna()].sort_values("start")
    if h.empty:
        return []
    ordered = heats.sort_values("start").reset_index(drop=True)
    local = [_local(t, cfg.plant.timezone) for t in ordered.start]
    weighed = set(_matched(heats).heat_id)
    out = []
    for r in h.itertuples(index=False):
        at = _local(r.start, cfg.plant.timezone)
        i = ordered.index[ordered.heat_id == r.heat_id][0]
        beside = [j for j in (i - 1, i + 1) if r.flag == "possible_split" and 0 <= j < len(ordered)
                  and local[j].date() == at.date() and ordered.heat_id[j] not in weighed]
        times = [f"{t:%H:%M}" for t in sorted([at, *(local[j] for j in beside)])]
        out.append({
            "heat_id": str(r.heat_id), "start": at.isoformat(), "start_time": f"{at:%H:%M}",
            "grade": str(r.grade), "flag": r.flag, "kwh": float(r.kwh), "tonnes": float(r.tonnes),
            "kwh_per_t": float(r.kwh / r.tonnes),
            "unweighed_neighbours": [{"heat_id": str(ordered.heat_id[j]), "start_time": f"{local[j]:%H:%M}",
                                      "kwh": float(ordered.kwh[j])} for j in beside],
            "reason": (f"Heat {r.heat_id} is left out: the meter and the pour log disagree. "
                       f"Check {_and(times)} in the pour log."),
        })
    return out


def _bound(value, index: pd.DatetimeIndex) -> pd.Timestamp:
    ts = pd.Timestamp(value)
    if index.tz is not None:
        return ts.tz_localize(index.tz) if ts.tzinfo is None else ts.tz_convert(index.tz)
    if ts.tzinfo is not None:
        raise ValueError("period and readings must have compatible timezones")
    return ts


def coverage(heats: pd.DataFrame, readings: pd.DataFrame, emissions: pd.DataFrame,
             cfg: PlantConfig = DEFAULT) -> dict:
    """How much furnace energy the matched heats explain, and what stays unallocated.

    ``emissions`` is the ``heat_allocation`` frame. Heats it marks unreconciled do
    not count as matched: matched + unmatched furnace kWh = the total, and the
    unreconciled kWh is the part of unmatched that has a logged weight we do not trust.

    Auxiliary energy (and LPG days) of a month with zero matched heats cannot be
    allocated to any product; it is kept here as "unallocated", never dropped.
    """
    furnace_kwh = float(readings.furnace.sum() / 60) if len(readings) else 0.0
    left_out = emissions.loc[emissions.unreconciled.notna()]
    matched = emissions.loc[emissions.unreconciled.isna()]
    matched_kwh = float(matched.kwh_furnace.sum()) if len(matched) else 0.0
    aux = (readings.incomer_kw - readings.furnace).clip(lower=0) if len(readings) else pd.Series(dtype=float)
    aux_by_month = (aux.groupby(readings.index.strftime("%Y-%m")).sum() / 60) if len(readings) else pd.Series(dtype=float)
    months = set(emissions.month) if len(emissions) else set()
    unallocated_months = sorted(m for m in aux_by_month.index if m not in months)
    aux_unallocated = float(aux_by_month.loc[unallocated_months].sum()) if unallocated_months else 0.0
    lpg_days_unallocated = 0
    if len(heats):
        starts = pd.DatetimeIndex(heats.start)
        tz = readings.index.tz
        starts = starts.tz_convert(tz) if tz is not None and starts.tz is not None else starts
        days = pd.Series(starts.normalize()).groupby(starts.strftime("%Y-%m")).nunique()
        lpg_days_unallocated = int(sum(v for m, v in days.items() if m not in months))
    return {"heats_matched": int(len(matched)), "heats_detected": int(len(heats)),
            "furnace_kwh": furnace_kwh, "furnace_kwh_matched": matched_kwh,
            "furnace_kwh_unmatched": max(0.0, furnace_kwh - matched_kwh),
            "heats_unreconciled": int(len(left_out)),
            "furnace_kwh_unreconciled": float(left_out.kwh_furnace.sum()),
            "tonnes_unreconciled": float(left_out.tonnes.sum()),
            "aux_kwh_unreconciled": float(left_out.kwh_aux_alloc.sum()),
            "lpg_t_co2_unreconciled": float(left_out.scope1_t.sum()),
            "excluded_heats": excluded_heats(heats, cfg),
            "share_furnace_kwh_matched": matched_kwh / furnace_kwh if furnace_kwh > 0 else None,
            "aux_kwh_total": float(aux_by_month.sum()) if len(aux_by_month) else 0.0,
            "aux_kwh_unallocated": aux_unallocated, "unallocated_months": unallocated_months,
            "lpg_days_unallocated": lpg_days_unallocated,
            "lpg_t_co2_unallocated": lpg_days_unallocated * cfg.carbon.lpg_ladle_preheat_t_co2_per_day,
            "unallocated_note": ("Auxiliary energy and LPG of months with no matched heat are unallocated: "
                                 "shown here, not assigned to a product and not dropped.")}


def closed_day_period(now, days: int = 30, tz: str = "Asia/Kolkata") -> tuple[pd.Timestamp, pd.Timestamp]:
    """Canonical worksheet period: the last ``days`` full closed local days before ``now``.

    [start, end) with end = local midnight at or before ``now``; whole days never
    split a heat at midnight in the two-shift plant and regenerate identically.
    """
    if days < 1:
        raise ValueError("days must be positive")
    ts = pd.Timestamp(now)
    ts = ts.tz_localize(tz) if ts.tzinfo is None else ts.tz_convert(tz)
    end = ts.normalize()
    return end - pd.Timedelta(days=days), end


def direct_inventory(cfg: PlantConfig, production_days: int, good_t: float) -> list[dict]:
    """The assumed direct-emission (Scope 1) sources, included or not, made explicit."""
    lpg = production_days * cfg.carbon.lpg_ladle_preheat_t_co2_per_day
    return [
        {"source": "LPG ladle preheat", "included": True, "t_co2": lpg,
         "t_co2_per_t_good": lpg / good_t if good_t > 0 else None,
         "scope": "plant total for the period, allocated to products by matched tonnes",
         "basis": f"{cfg.carbon.lpg_ladle_preheat_t_co2_per_day:g} t CO2 per production day (configured assumption)"},
        {"source": "Induction melting", "included": True, "t_co2": 0.0, "t_co2_per_t_good": 0.0,
         "basis": "Electric: no on-site combustion; electricity is reported as indirect"},
        {"source": "Carbon additions to the charge (recarburiser)", "included": False,
         "t_co2": None, "basis": "Not modelled; add from the charge sheet if carbon additions are logged"},
        {"source": "Diesel generator / forklifts / other fuels", "included": False, "t_co2": None,
         "basis": "Not metered; assumed none here; confirm with fuel purchase records"},
    ]


def default_comparison(cfg: PlantConfig, cn_code: str, cbam_embedded_t_co2_per_t: float, year: int = 2026) -> dict:
    """Default-vs-actual reference for the product's CN code (not a declaration)."""
    rules = cfg.carbon.cbam_rules
    ref = cfg.carbon.cbam_defaults.get(cn_code)
    markups = rules.get("default_markup_by_year", {})
    markup = markups.get(year, markups.get(max(markups), 0.0) if markups and year > max(markups) else 0.0)
    out = {"cn_code": cn_code, "year": year, "markup": markup, "markup_note": rules.get("markup_note"),
           "free_allocation_adjustment": rules.get("free_allocation_adjustment_2026") if year == 2026 else None,
           "free_allocation_note": rules.get("free_allocation_note"),
           "importer_threshold_t_per_year": rules.get("importer_threshold_t_per_year"),
           "certificate_sales_from": rules.get("certificate_sales_from"),
           "first_declaration_by": rules.get("first_declaration_by"),
           "caveat": rules.get("caveat"),
           "worksheet_cbam_embedded_t_co2_per_t": cbam_embedded_t_co2_per_t, "provenance": "assumption"}
    if ref is None:
        out.update(default_t_co2e_per_t=None, source="No default reference configured for this CN code")
        return out
    default = float(ref["t_co2e_per_t"])
    out.update(default_t_co2e_per_t=default, default_with_markup_t_co2e_per_t=default * (1 + markup),
               source=ref["source"], jurisdiction=ref.get("jurisdiction"),
               ratio_default_to_worksheet=(default / cbam_embedded_t_co2_per_t if cbam_embedded_t_co2_per_t > 0 else None),
               difference_t_co2e_per_t=default * (1 + markup) - cbam_embedded_t_co2_per_t)
    return out


def passport(heats: pd.DataFrame, readings: pd.DataFrame, cfg: PlantConfig,
             start: str | date | datetime | pd.Timestamp,
             end: str | date | datetime | pd.Timestamp, product_key: str | None = None,
             data_revision: str | None = None) -> CarbonPassport:
    """Build a simulated worksheet for one product (grade) over [start, end).

    Auxiliary energy and LPG are allocated within each month across all matched
    heats by tonnes, then the product's grade is selected. Direct + CBAM
    precursors (pig iron only) are CBAM embedded emissions; FeSi/FeSiMg are other
    upstream emissions, in the total only; indirect electricity is reported
    separately for buyers' Scope 3. A prototype allocation, not a verified report.

    Pin a reproducible worksheet with the exact ``end`` (prefer full closed days,
    ``closed_day_period``) and the dataset ``data_revision``; both enter the
    passport id. The grade's own assumed charge mix is used.
    """
    _validate_readings(readings)
    info = product_info(cfg, product_key)
    lo, hi = _bound(start, readings.index), _bound(end, readings.index)
    if hi <= lo or lo != lo.floor("min") or hi != hi.floor("min"):
        raise ValueError("period must have positive whole-minute duration")
    r = readings.loc[(readings.index >= lo) & (readings.index < hi)]
    h = heats.loc[(heats.start >= lo) & (heats.start < hi)].copy()
    if ((h.end > hi).any() or ((heats.start < lo) & (heats.end > lo)).any()):
        raise ValueError("passport boundaries must not split a heat")
    every = heat_allocation(h, r, cfg)
    emissions = every.loc[(every.grade == info["grade"]) & every.unreconciled.isna()] if len(every) else every
    good_t = float(emissions.good_t.sum()) if len(emissions) else 0.0
    if good_t <= 0:
        raise ValueError("passport requires at least one matched heat with good tonnes")
    expected = int((hi - lo).total_seconds() / 60)
    observed = int(r[["incomer_kw", "furnace"]].notna().all(axis=1).sum())
    cover = coverage(h, r, every, cfg)
    grade_days = pd.DatetimeIndex(h.start).normalize().nunique() if len(h) else 0
    direct = direct_inventory(cfg, grade_days, float(every.good_t.sum()) if len(every) else 0.0)
    mix = cfg.carbon.mix_for(info["grade"])
    lever = pig_iron_lever(cfg, info["grade"])
    cbam_embedded = float(emissions.cbam_embedded_t.sum() / good_t)
    defaults = default_comparison(cfg, info["cn_code"], cbam_embedded)
    quality = {
        "share_minutes_with_data": observed / expected,
        "expected_minutes": expected, "minutes_with_data": observed,
        "missing_minutes": expected - observed, "gaps_filled": 0,
        "heats_matched": len(emissions), "heats_detected": len(h),
        "heats_matched_all_grades": cover["heats_matched"],
        "heats_unreconciled": sum(x["grade"] == info["grade"] for x in cover["excluded_heats"]),
        "meter_accuracy_class": METER_ACCURACY_CLASS,
    }
    notes = [
        "Provenance: simulated period data; not a verified CBAM report.",
        "For iron and steel, CBAM embedded = direct + precursor emissions. Only CBAM goods count as precursors (pig iron here). "
        "FeSi/FeSiMg are other upstream emissions, in the total footprint only. Indirect electricity is reported separately for buyers' Scope 3.",
        "Without actual values the EU importer declares default values. Actual values need determination under the CBAM methodology and "
        "third-party verification; this worksheet is neither. "
        + (f"Default reference for CN {info['cn_code']}: {defaults['default_t_co2e_per_t']:.3f} t CO2e/t "
           f"({defaults['source']}); with the {defaults['markup']:.0%} {defaults['year']} mark-up "
           f"{defaults['default_with_markup_t_co2e_per_t']:.3f}." if defaults.get("default_t_co2e_per_t") is not None
           else "No default reference is configured for this CN code."),
        f"Grade {info['grade']} charge mix ({cfg.carbon.charge_mix_label}): "
        + ", ".join(f"{k.replace('_', ' ')} {v[0]:.0%}" for k, v in mix.items())
        + f". Pig-iron EF {lever['pig_iron_ef_t_per_t']:g} t/t: {cfg.carbon.pig_iron_ef_note}. Ferroalloys: {cfg.carbon.ferroalloy_ef_note}. Lever: {lever['text']} "
        f"({lever['formula']}). Melt loss {MELT_LOSS_SHARE:.0%} and casting yield {cfg.plant.casting_yield:.0%} are assumptions; returns carry zero.",
        f"Heats are filtered to grade {info['grade']}. Auxiliary energy and LPG are allocated within each month by matched tonnes across all grades. "
        f"Matched heats explain {cover['share_furnace_kwh_matched'] or 0:.1%} of furnace kWh; {cover['furnace_kwh_unmatched']:,.0f} kWh is unmatched and excluded. "
        + "".join(f"{x['reason']} Its {x['kwh']:,.0f} kWh and {x['tonnes']:.2f} t ({x['grade']}) enter no product figure. "
                  for x in cover["excluded_heats"])
        + f"Unallocated auxiliary energy (months with no matched heat): {cover['aux_kwh_unallocated']:,.0f} kWh.",
        "Direct emissions inventory: LPG ladle preheat is the only configured source; induction melting is electric; "
        "carbon additions and other fuels are not modelled (see direct_inventory).",
        f"Grid EF {cfg.carbon.grid_ef_t_per_mwh:.3f} t/MWh: {cfg.carbon.grid_ef_source}. Missing minutes are not filled. "
        f"CN {info['cn_code']}: {info.get('cn_note', 'classification to be confirmed')}; the heading screen needs current "
        "Annex-I verification (7204 scrap excluded).",
    ]
    if data_revision:
        notes.append(f"Pinned to data revision {data_revision} and the exact period above (end exclusive).")
    result = CarbonPassport(
        product=f"{info['product']}, CN {info['cn_code']}", cn_code=info["cn_code"],
        cbam_covered=is_cbam_covered(info["cn_code"], cfg),
        installation=f"{cfg.plant.name}, {cfg.plant.city}, {cfg.plant.state}",
        period_start=lo.isoformat(), period_end=hi.isoformat(), good_t=good_t,
        electricity_kwh_per_t=float((emissions.kwh_furnace + emissions.kwh_aux_alloc).sum() / good_t),
        direct_t_co2_per_t=float(emissions.scope1_t.sum() / good_t),
        precursor_t_co2_per_t=float(emissions.precursor_t.sum() / good_t),
        cbam_embedded_t_co2_per_t=float(emissions.cbam_embedded_t.sum() / good_t),
        indirect_t_co2_per_t=float(emissions.scope2_t.sum() / good_t),
        total_t_co2_per_t=float(emissions.total_t.sum() / good_t),
        grid_ef_t_per_mwh=cfg.carbon.grid_ef_t_per_mwh,
        method=("Metered furnace energy per matched heat + auxiliary energy and LPG allocated by tonnes within each month; "
                "assumed charge-mix precursor mass balance; good-casting yield basis."),
        data_quality=quality, notes=notes, provenance="simulated",
        other_upstream_t_co2_per_t=float(emissions.other_upstream_t.sum() / good_t),
        product_key=info["key"], grade=info["grade"], title=WORKSHEET_TITLE,
        coverage=cover, grid_ef_source=cfg.carbon.grid_ef_source,
        cn_note=info.get("cn_note", ""),
        charge_mix={"grade": info["grade"], "label": cfg.carbon.charge_mix_label,
                    "shares": {k: v[0] for k, v in mix.items()}, "ef_t_co2_per_t": {k: v[1] for k, v in mix.items()},
                    "pig_iron_ef_note": cfg.carbon.pig_iron_ef_note},
        pig_iron_lever=lever, default_comparison=defaults, direct_inventory=direct,
        data_revision=data_revision,
    )
    result.passport_id = _passport_id(result)
    return result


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


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun",
           "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_PROVENANCE_LABEL = {"simulated": "SIMULATED DATA", "measured": "MEASURED DATA",
                     "modelled": "MODELLED DATA", "assumption": "ASSUMED DATA"}


def _pdf_text(value, markup: bool = True) -> str:
    """Escape text for a Paragraph; Helvetica lacks the rupee and subscript glyphs."""
    value = str(value).replace("₹", "Rs").replace("CO₂", "CO2")
    value = escape(value.replace("–", "-").replace("—", "-"))
    return re.sub(r"\bCO2\b", "CO<sub>2</sub>", value) if markup else value


def _local(value, tz: str) -> pd.Timestamp:
    ts = pd.Timestamp(value)
    return ts.tz_localize(tz) if ts.tzinfo is None else ts.tz_convert(tz)


def _day(ts: pd.Timestamp) -> str:
    return f"{ts.day} {_MONTHS[ts.month - 1]} {ts.year}"


def _period_text(start, end, tz: str) -> str:
    """Human [start, end) period in plant local time; the end minute is exclusive."""
    label = "IST" if tz == "Asia/Kolkata" else tz
    lo, hi = _local(start, tz), _local(end, tz)
    return f"{_day(lo)} {lo:%H:%M} to {_day(hi)} {hi:%H:%M} {label}"


def _passport_id(p: CarbonPassport) -> str:
    """Deterministic identifier over the passport's product, installation and period."""
    parts = (p.product, p.cn_code, p.installation, p.period_start, p.period_end)
    if getattr(p, "data_revision", None):
        parts += (str(p.data_revision),)
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:12]


def _default_box_text(p: CarbonPassport) -> str:
    d = p.default_comparison or {}
    if d.get("default_t_co2e_per_t") is None:
        return ""
    return _pdf_text(
        f" Default reference, CN {d['cn_code']}: {d['default_t_co2e_per_t']:.3f} t CO2e/t, "
        f"{d['default_with_markup_t_co2e_per_t']:.3f} with the {d['markup']:.0%} {d['year']} mark-up "
        f"({d['source']}); this worksheet: {p.cbam_embedded_t_co2_per_t:.3f}. Free-allocation adjustment "
        f"{(d.get('free_allocation_adjustment') or 0):.1%} in 2026; {d['importer_threshold_t_per_year']:g} t importer "
        f"threshold; certificate sales from {d['certificate_sales_from']}; first declaration by "
        f"{d['first_declaration_by']}. {d['caveat']}")


def _change(now: float, before: float) -> str:
    if not before:
        return "n/a"
    change = (now - before) / before
    return "0.0%" if abs(change) < 0.0005 else f"{change:+.1%}"


def _split_bar(p: CarbonPassport, width: float, colours: dict):
    """Horizontal stacked bar of the total: direct, precursor, indirect, with shares."""
    from reportlab.graphics.shapes import Drawing, Line, Rect, String
    from reportlab.pdfbase.pdfmetrics import stringWidth

    parts = (("Direct (LPG)", p.direct_t_co2_per_t, colours["green"]),
             ("Precursors (pig iron)", p.precursor_t_co2_per_t, colours["accent"]),
             ("Other upstream", p.other_upstream_t_co2_per_t, colours["warning"]),
             ("Indirect electricity", p.indirect_t_co2_per_t, colours["grey"]))
    total = sum(max(v, 0.0) for _, v, _ in parts)
    d = Drawing(width, 44)
    if total <= 0:
        return d
    bar_y, bar_h, x = 15, 13, 0.0
    spans = []
    for _, value, colour in parts:
        w = width * max(value, 0.0) / total
        if w > 0:
            d.add(Rect(x, bar_y, w, bar_h, fillColor=colour, strokeColor=None, strokeWidth=0))
        spans.append((x, w))
        x += w
    # Hairline separators keep a thin direct segment visible next to the precursor one.
    for sx, _ in spans[1:]:
        if 0 < sx < width:
            d.add(Line(sx, bar_y, sx, bar_y + bar_h, strokeColor=colours["white"], strokeWidth=0.75))

    def bracket(x0, x1, text, align):
        y = bar_y + bar_h + 5
        if x1 - x0 < 2:
            return
        for line in ((x0, y, x1, y), (x0, y, x0, y - 3), (x1, y, x1, y - 3)):
            d.add(Line(*line, strokeColor=colours["muted"], strokeWidth=0.6))
        tw = stringWidth(text, "Helvetica-Bold", 7)
        tx = x0 if align == "start" else x1 - tw
        tx = min(max(tx, 0), width - tw)
        d.add(String(tx, y + 4, text, fontName="Helvetica-Bold", fontSize=7, fillColor=colours["ink2"]))

    cbam_end = spans[1][0] + spans[1][1]
    cbam_share = (max(p.direct_t_co2_per_t, 0) + max(p.precursor_t_co2_per_t, 0)) / total
    bracket(0, cbam_end, f"Counted under CBAM: {cbam_share:.1%}", "start")
    bracket(cbam_end, width, f"Not in CBAM obligation: {1 - cbam_share:.1%}", "end")
    lx = 0.0
    for name, value, colour in parts:
        text = f"{name}  {max(value, 0) / total:.1%}"
        d.add(Rect(lx, 2.5, 7, 7, fillColor=colour, strokeColor=None, strokeWidth=0))
        d.add(String(lx + 11, 3.5, text, fontName="Helvetica", fontSize=7.5, fillColor=colours["ink2"]))
        lx += 11 + stringWidth(text, "Helvetica", 7.5) + 16
    return d


def passport_pdf(p: CarbonPassport, cfg: PlantConfig = DEFAULT,
                 baseline: CarbonPassport | None = None) -> bytes:
    """Return a deterministic one-page A4 supplier emissions declaration (Helvetica only).

    ``baseline`` adds Baseline and Change columns; without it they are omitted.
    The issue date comes from the period end, never the wall clock.
    """
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_RIGHT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.platypus import (BaseDocTemplate, Flowable, Frame, PageTemplate,
                                    Paragraph, Spacer, Table, TableStyle)
    from reportlab.platypus.flowables import _listWrapOn

    class _Scaled(Flowable):
        """A finished column of flowables, drawn at ``scale``."""

        def __init__(self, story, w, h, scale):
            super().__init__()
            self.story, self.w, self.h, self.scale = story, w, h, scale

        def wrap(self, *_):
            return self.w * self.scale, self.h * self.scale

        def draw(self):
            self.canv.scale(self.scale, self.scale)
            inner = Frame(0, 0, self.w, self.h + 1, leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
            rest = list(self.story)
            inner.addFromList(rest, self.canv)
            if rest:
                raise ValueError("worksheet does not fit on one page")

    page_w, page_h = A4
    margin, band_h, ribbon_h, footer_y = 42, 76, 17, 34
    width = page_w - 2 * margin
    tz = cfg.plant.timezone
    pid = _passport_id(p)
    c = {k: colors.HexColor(v) for k, v in dict(
        green="#0b3d2e", accent="#3dcd58", ink="#0b0b0b", ink2="#52514e", muted="#898781",
        line="#e1e0d9", warning="#fab219", surface="#fcfcfb", tint="#e8f7eb",
        grey="#b4b3ad").items()}
    c["white"] = colors.white

    def style(name, size=8.5, leading=None, font="Helvetica", colour="ink", **kw):
        return ParagraphStyle(name, fontName=font, fontSize=size, leading=leading or size * 1.3,
                              textColor=c[colour], **kw)

    s_body = style("Body")
    s_key = style("Key", 7.5, 10, "Helvetica-Bold", "muted")
    s_head = style("Head", 8, 10, "Helvetica-Bold", "green", spaceBefore=10, spaceAfter=4)
    s_tile_key = style("TileKey", 7, 9, "Helvetica-Bold", "ink2")
    s_tile_num = style("TileNum", 20, 23, "Helvetica-Bold", "ink")
    s_tile_unit = style("TileUnit", 7.5, 9.5, colour="ink2")
    s_tile_cap = style("TileCap", 7.3, 9.3, colour="muted")
    s_th = style("Th", 7, 8.8, "Helvetica-Bold", "ink2")
    s_th_r = style("ThR", 7, 8.8, "Helvetica-Bold", "ink2", alignment=TA_RIGHT)
    s_td = style("Td", 8.5, 11)
    s_num = style("Num", 8.5, 11, alignment=TA_RIGHT)
    s_num_b = style("NumB", 8.5, 11, "Helvetica-Bold", alignment=TA_RIGHT)
    s_small = style("Small", 7, 9, colour="muted")
    s_note = style("Note", 7.5, 9.3, colour="ink2", leftIndent=11, bulletIndent=0,
                   bulletFontName="Helvetica", bulletFontSize=7.5, spaceAfter=1.2)
    s_box_title = style("BoxTitle", 8.5, 11, "Helvetica-Bold", "green", spaceAfter=2)
    s_box = style("Box", 8, 10.8, colour="ink2")

    def para(text, st=s_body, markup=True):
        return Paragraph(_pdf_text(text, markup), st)

    def heading(text):
        return Paragraph(_pdf_text(text.upper()), s_head)

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(c["green"])
        canvas.rect(0, page_h - band_h, page_w, band_h, stroke=0, fill=1)
        canvas.setFillColor(c["white"])
        canvas.setFont("Helvetica-Bold", 24)
        canvas.drawString(margin, page_h - 36, "UrjaLens")
        canvas.setFont("Helvetica", 13)
        canvas.drawRightString(page_w - margin, page_h - 36, WORKSHEET_TITLE)
        canvas.setFont("Helvetica", 8)
        canvas.drawRightString(page_w - margin, page_h - 57,
                               "Carbon Passport prototype · iron & steel goods · not a CBAM declaration")
        canvas.setFillColor(c["accent"])
        canvas.setFont("Helvetica-Bold", 9)
        canvas.drawString(margin, page_h - 57, "ENERGY INTELLIGENCE FOR SME FOUNDRIES")
        canvas.setFillColor(c["warning"])
        canvas.rect(0, page_h - band_h - ribbon_h, page_w, ribbon_h, stroke=0, fill=1)
        canvas.setFillColor(c["ink"])
        canvas.setFont("Helvetica-Bold", 7.5)
        label = _PROVENANCE_LABEL.get(p.provenance, f"{str(p.provenance).upper()} DATA")
        canvas.drawString(margin, page_h - band_h - 11.5,
                          f"{label} · UNVERIFIED · Prototype output, not a verified CBAM report")
        canvas.setStrokeColor(c["line"])
        canvas.setLineWidth(0.5)
        canvas.line(margin, footer_y, page_w - margin, footer_y)
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(c["ink2"])
        canvas.drawString(margin, footer_y - 12,
                          f"Generated by UrjaLens · provenance: {p.provenance} · not a verified CBAM report")
        canvas.drawRightString(page_w - margin, footer_y - 12, f"Passport {pid} · Page {doc.page} of 1")
        canvas.restoreState()

    def content(width):
        story = []
        # 1. Identity: long values on the left, short identifiers on the right.
        end = _local(p.period_end, tz)
        covered = "covered" if p.cbam_covered else "not covered"
        muted = "<font size=7.5 color='#898781'>{}</font>".format
        period = (f"{_pdf_text(_period_text(p.period_start, p.period_end, tz))} "
                  f"{muted('(end exclusive)')}")
        product = _pdf_text(p.product) + (f" {muted('· grade ' + _pdf_text(p.grade) + ' heats only')}" if p.grade else "")
        left = [("Product", product),
                ("CN code", f"{_pdf_text(p.cn_code)} {muted('·')} CBAM heading check: {covered}"),
                ("Installation", _pdf_text(p.installation)),
                ("Reporting period", period)]
        right = [("Passport ID", f"<b>{pid}</b>"),
                 ("Issued", f"{_day(end)} {muted('(period close)')}"),
                 ("Good castings", f"{p.good_t:,.1f} t"),
                 ("Declared unit", "1 t good castings")]
        rows = [[Paragraph(k1, s_key), Paragraph(v1, s_body),
                 Paragraph(k2, s_key), Paragraph(v2, s_body)]
                for (k1, v1), (k2, v2) in zip(left, right)]
        ident = Table(rows, colWidths=[72, 256, 72, width - 400], hAlign="LEFT")
        ident.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEABOVE", (0, 0), (-1, 0), 0.5, c["line"]),
            ("LINEBELOW", (0, 0), (-1, -1), 0.5, c["line"]),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ("LEFTPADDING", (2, 0), (2, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (0, -1), 5), ("TOPPADDING", (2, 0), (2, -1), 5),
        ]))
        story.append(ident)

        # 2. Headline tiles.
        unit = "t CO2 / t good casting"
        tiles = (("CBAM embedded emissions", p.cbam_embedded_t_co2_per_t,
                  "Counted under CBAM for iron &amp; steel", "accent"),
                 ("Electricity, indirect", p.indirect_t_co2_per_t,
                  "Reported for the buyer's Scope 3; not in the CBAM obligation", "grey"),
                 ("Total", p.total_t_co2_per_t, "Direct + precursor + other upstream + indirect", "green"))
        gap = 10
        tile_w = (width - 2 * gap) / 3
        cells = []
        for key, value, caption, _ in tiles:
            cells.append([Paragraph(_pdf_text(key.upper()), s_tile_key), Spacer(1, 3),
                          Paragraph(f"{value:,.3f}", s_tile_num), para(unit, s_tile_unit),
                          Spacer(1, 3), Paragraph(caption, s_tile_cap)])
            cells.append("")
        tile_table = Table([cells[:-1]], colWidths=[tile_w, gap, tile_w, gap, tile_w])
        tile_style = [("VALIGN", (0, 0), (-1, -1), "TOP"),
                      ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                      ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
                      ("LEFTPADDING", (1, 0), (1, 0), 0), ("LEFTPADDING", (3, 0), (3, 0), 0),
                      ("RIGHTPADDING", (1, 0), (1, 0), 0), ("RIGHTPADDING", (3, 0), (3, 0), 0)]
        for i, (*_, colour) in enumerate(tiles):
            col = 2 * i
            tile_style += [("BOX", (col, 0), (col, 0), 0.6, c["line"]),
                           ("LINEABOVE", (col, 0), (col, 0), 3, c[colour], 0)]  # butt cap
        tile_style.append(("BACKGROUND", (0, 0), (0, 0), c["tint"]))
        tile_table.setStyle(TableStyle(tile_style))
        story += [heading("Emissions per tonne of good castings"), tile_table, Spacer(1, 9),
                  _split_bar(p, width, c)]

        # 3. Breakdown, with an optional baseline comparison.
        lines = (("<b>Direct</b> <font color='#898781'>· site Scope 1, LPG ladle preheat</font>",
                  "direct_t_co2_per_t", False),
                 ("<b>Precursors</b> <font color='#898781'>· CBAM precursor goods only (pig iron, assumed share)</font>",
                  "precursor_t_co2_per_t", False),
                 ("<b>CBAM embedded</b> <font color='#52514e'>· direct + precursor (subtotal)</font>",
                  "cbam_embedded_t_co2_per_t", True),
                 ("<b>Other upstream</b> <font color='#898781'>· FeSi / FeSiMg, not CBAM goods; total only</font>",
                  "other_upstream_t_co2_per_t", False),
                 ("<b>Indirect electricity</b> <font color='#898781'>· grid, Scope 2; buyer's Scope 3</font>",
                  "indirect_t_co2_per_t", False),
                 ("<b>Total</b> <font color='#898781'>· direct + precursor + other upstream + indirect</font>",
                  "total_t_co2_per_t", True))
        header = [para("t CO2 per t good casting", s_th), Paragraph("This period", s_th_r)]
        widths = [width - 110, 110]
        if baseline is not None:
            header += [Paragraph("Baseline<br/>before UrjaLens", s_th_r), Paragraph("Change", s_th_r)]
            widths = [width - 290, 100, 110, 80]
        rows = [header]
        for label, attr, bold in lines:
            now = getattr(p, attr)
            num = s_num_b if bold else s_num
            row = [Paragraph(label, s_td), Paragraph(f"{now:,.3f}", num)]
            if baseline is not None:
                before = getattr(baseline, attr)
                row += [Paragraph(f"{before:,.3f}", num), Paragraph(_change(now, before), num)]
            rows.append(row)
        breakdown = Table(rows, colWidths=widths)
        breakdown.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("VALIGN", (0, 0), (-1, 0), "BOTTOM"),
            ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ("TOPPADDING", (0, 0), (-1, -1), 3.2), ("BOTTOMPADDING", (0, 0), (-1, -1), 3.2),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, c["ink2"]),
            ("LINEBELOW", (0, 1), (-1, -2), 0.5, c["line"]),
            ("BACKGROUND", (0, 3), (-1, 3), c["tint"]),
            ("LINEABOVE", (0, 6), (-1, 6), 0.8, c["ink2"]),
            ("LINEBELOW", (0, 6), (-1, 6), 0.8, c["ink2"]),
        ]))
        story += [heading("Breakdown"), breakdown]
        if baseline is not None:
            story += [Spacer(1, 3), para(
                f"Baseline period {_period_text(baseline.period_start, baseline.period_end, tz)}, "
                "before UrjaLens; same method and factors. Change = (this period - baseline) / baseline.",
                s_small)]

        # 4. Activity data and data quality.
        q = p.data_quality or {}
        share = q.get("share_minutes_with_data")
        complete = (f"{share:.1%} ({q.get('missing_minutes', 0):,} missing minutes)"
                    if share is not None else "not reported")
        cov = p.coverage or {}
        share_matched = cov.get("share_furnace_kwh_matched")
        matched_text = (f"{share_matched:.1%} of furnace kWh {muted('(' + format(cov.get('furnace_kwh_unmatched', 0), ',.0f') + ' kWh unmatched, excluded)')}"
                        if share_matched is not None else "not reported")
        pairs = [(("Electricity", f"{p.electricity_kwh_per_t:,.0f} kWh / t good casting"),
                  ("Data completeness", complete)),
                 (("Heats in this worksheet",
                   f"{q.get('heats_matched', 0):,} {_pdf_text(p.grade)} of {q.get('heats_detected', 0):,} detected"),
                  ("Gaps filled", f"{q.get('gaps_filled', 0):,} {muted('(missing minutes are not filled)')}"))]
        source = p.grid_ef_source or "configurable assumption"
        spans = [("Matched heats explain", matched_text),
                 ("Grid emission factor", f"{p.grid_ef_t_per_mwh:.3f} t {_pdf_text('CO2')}/MWh "
                                          f"{muted('· ' + _pdf_text(source))}"),
                 ("Meter accuracy class", _pdf_text(q.get("meter_accuracy_class", "not reported")))]
        rows = [[Paragraph(k1, s_key), Paragraph(v1, s_body), Paragraph(k2, s_key), Paragraph(v2, s_body)]
                for (k1, v1), (k2, v2) in pairs]
        rows += [[Paragraph(k, s_key), Paragraph(v, s_body), "", ""] for k, v in spans]
        activity = Table(rows, colWidths=[104, 152, 92, width - 348], hAlign="LEFT")
        activity.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("SPAN", (1, 2), (3, 2)), ("SPAN", (1, 3), (3, 3)), ("SPAN", (1, 4), (3, 4)),
            ("LINEABOVE", (0, 0), (-1, 0), 0.5, c["line"]),
            ("LINEBELOW", (0, 0), (-1, -1), 0.5, c["line"]),
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ("LEFTPADDING", (2, 0), (2, 1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (0, -1), 5), ("TOPPADDING", (2, 0), (2, 1), 5),
        ]))
        story += [heading("Activity data and data quality"), activity, Spacer(1, 10)]

        # 5. Why actual values matter.
        why = Table([[[Paragraph("Why actual values matter", s_box_title), Paragraph(
            "Without actual installation data, the EU importer declares default values, which are set "
            "conservatively. Actual values need determination under the CBAM methodology (including "
            "precursor data from suppliers) and third-party verification. This worksheet is an "
            "illustrative starting point for that work, not a substitute for it." + _default_box_text(p), s_box)]]],
            colWidths=[width])
        why.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), c["surface"]),
            ("BOX", (0, 0), (-1, -1), 0.6, c["line"]),
            ("LINEBEFORE", (0, 0), (0, -1), 3, c["green"]),
            ("LEFTPADDING", (0, 0), (-1, -1), 12), ("RIGHTPADDING", (0, 0), (-1, -1), 12),
            ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ]))
        story.append(why)

        # 6. Method and boundaries.
        story += [heading("Method and boundaries"),
                  Paragraph(f"<b>Method.</b> {_pdf_text(p.method)}", s_note)]
        story += [Paragraph(_pdf_text(note), s_note, bulletText=f"{i}.")
                  for i, note in enumerate(p.notes, 1)]
        return story

    top = band_h + ribbon_h + 12
    frame_h = page_h - top - (footer_y + 10)
    frame = Frame(margin, footer_y + 10, width, frame_h, id="body",
                  leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    stream = BytesIO()
    doc = BaseDocTemplate(stream, pagesize=A4, title=f"UrjaLens {WORKSHEET_TITLE}",
                          author="UrjaLens", subject=f"{WORKSHEET_TITLE} {pid}",
                          creator="UrjaLens", invariant=1)
    doc.addPageTemplates([PageTemplate(id="passport", frames=[frame], onPage=page)])
    # Longer notes shrink the page until it fits one sheet. The content is laid out wider
    # by the same factor, so every table still reaches both margins.
    probe = Canvas(BytesIO(), pagesize=A4)
    for step in range(100, 50, -1):
        scale = step / 100
        story = content(width / scale)
        height = _listWrapOn(story, width / scale, probe)[1]
        if height * scale <= frame_h:
            break
    doc.build([_Scaled(story, width / scale, height, scale)])
    return stream.getvalue()
