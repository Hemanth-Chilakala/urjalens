"""Carbon allocation mass/energy checks on synthetic, schema-compatible data."""

import base64
from dataclasses import replace
from pathlib import Path
import re
import zlib

import numpy as np
import pandas as pd
import pytest

from urjalens.carbon import (MELT_LOSS_SHARE, heat_emissions, is_cbam_covered,
                             passport, passport_pdf, period_summary, products)
from urjalens.config import ALL_COLUMNS, DEFAULT
from urjalens.model import HEAT_COLUMNS


def synthetic_period():
    """Two matched heats (1 and 2 liquid t), 300 kWh furnace + 120 kWh auxiliary."""
    index = pd.date_range("2025-01-06", periods=1440, freq="min", tz="Asia/Kolkata", name="ts")
    readings = pd.DataFrame(0.0, index=index, columns=ALL_COLUMNS)
    readings.loc[index[360:420], "furnace"] = 100
    readings.loc[index[480:540], "furnace"] = 200
    readings["incomer_kw"] = readings.furnace + 5
    heats = pd.DataFrame([
        {"heat_id": "20250106-01", "start": index[360], "melt_end": index[410], "end": index[420],
         "kwh": 100., "kwh_melt": 90., "kwh_hold": 10., "hold_min": 10., "peak_kw": 100.,
         "heat_no": 1, "grade": "FG260", "tonnes": 1., "sec_kwh_per_t": 100.},
        {"heat_id": "20250106-02", "start": index[480], "melt_end": index[530], "end": index[540],
         "kwh": 200., "kwh_melt": 180., "kwh_hold": 20., "hold_min": 10., "peak_kw": 200.,
         "heat_no": 2, "grade": "SG500-7", "tonnes": 2., "sec_kwh_per_t": 100.},
    ], columns=HEAT_COLUMNS)
    return heats, readings


def test_mass_energy_allocation_and_cbam():
    heats, readings = synthetic_period()
    e = heat_emissions(heats, readings)
    assert e.kwh_furnace.sum() == 300
    assert e.kwh_aux_alloc.tolist() == pytest.approx([40, 80])
    assert e.good_t.sum() == pytest.approx(3 * DEFAULT.plant.casting_yield)
    assert e.scope2_t.sum() == pytest.approx(420 * .675 / 1000)
    assert e.scope1_t.sum() == pytest.approx(.15)
    # CBAM precursors are CBAM goods only (pig iron); FeSi/FeSiMg are other upstream.
    assert e.precursor_t.sum() == pytest.approx(3 / (1 - MELT_LOSS_SHARE) * (.13 * 1.9))
    assert e.other_upstream_t.sum() == pytest.approx(3 / (1 - MELT_LOSS_SHARE) * (.02 * 4))
    assert e.cbam_embedded_t.sum() == pytest.approx(e.scope1_t.sum() + e.precursor_t.sum())
    assert e.total_t.sum() == pytest.approx(e.cbam_embedded_t.sum() + e.other_upstream_t.sum() + e.scope2_t.sum())
    assert e.t_co2_per_t_good.iloc[0] == pytest.approx(e.t_co2_per_t_good.iloc[1])


def test_returns_zero_even_if_a_nonzero_factor_is_supplied():
    heats, readings = synthetic_period()
    mix = {**DEFAULT.carbon.charge_mix, "foundry_returns": (.30, 99)}
    cfg = replace(DEFAULT, carbon=replace(DEFAULT.carbon, charge_mix=mix))
    assert heat_emissions(heats, readings, cfg).precursor_t.sum() == pytest.approx(heat_emissions(heats, readings).precursor_t.sum())


@pytest.mark.parametrize("code, covered", [("7307 19", True), ("73071990", True), ("7208", True),
                                          ("7307 11", True), ("7201", True), ("7204 49", False), ("7204", False),
                                          ("8413", False), ("7325", False), ("73", False), ("CN7307", False)])
def test_coverage(code, covered):
    assert is_cbam_covered(code) is covered


def test_passport_period_quality_and_incomplete_matching():
    heats, readings = synthetic_period()
    heats.loc[0, ["tonnes", "grade"]] = [np.nan, None]
    readings = readings.drop(readings.index[0])
    p = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07")
    assert p.product_key == "sg_fitting" and p.grade == "SG500-7"
    assert p.coverage["furnace_kwh_unmatched"] == pytest.approx(100)
    assert p.coverage["share_furnace_kwh_matched"] == pytest.approx(200 / 300)
    assert p.data_quality["share_minutes_with_data"] == pytest.approx(1439 / 1440)
    assert p.data_quality["gaps_filled"] == 0
    assert p.data_quality["heats_matched"] == 1
    assert p.data_quality["heats_detected"] == 2
    assert p.cbam_embedded_t_co2_per_t == pytest.approx(p.direct_t_co2_per_t + p.precursor_t_co2_per_t)
    assert "simulated" in " ".join(p.notes)
    assert "default values" in " ".join(p.notes)
    assert "unmatched" in " ".join(p.notes)
    assert "replaces" not in " ".join(p.notes).lower()


def test_period_boundaries_and_empty_heat_output():
    heats, readings = synthetic_period()
    with pytest.raises(ValueError, match="split a heat"):
        passport(heats, readings, DEFAULT, "2025-01-06 06:30", "2025-01-07")
    with pytest.raises(ValueError, match="matched heat"):
        passport(heats.iloc[:0], readings, DEFAULT, "2025-01-06", "2025-01-07")
    assert heat_emissions(heats.iloc[:0], readings).empty


def test_plant_summary_counts_all_incomer_energy():
    heats, readings = synthetic_period()
    summary = period_summary(readings, heats=heats)
    assert summary["kwh"] == pytest.approx(420)
    assert summary["scope1_t"] == pytest.approx(.15)
    assert summary["scope2_t"] == pytest.approx(420 * .675 / 1000)
    daily = pd.DataFrame({"kwh": [420], "production_day": [True], "good_t": [1.95]})
    for key, value in period_summary(daily).items():
        assert summary[key] == (value if isinstance(value, str) else pytest.approx(value))


def _pdf_text(pdf):
    # Extract our ReportLab content streams without an extra PDF dependency.
    content = []
    for raw in re.findall(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        content.append(zlib.decompress(base64.a85decode(raw.strip(), adobe=True)))
    return b" ".join(content)


def test_passport_pdf_and_sample():
    heats, readings = synthetic_period()
    p = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07")
    before = heats.copy()
    before["kwh"] *= 1.1
    base = passport(before, readings, DEFAULT, "2025-01-06", "2025-01-07")
    pdf = passport_pdf(p)
    assert pdf.startswith(b"%PDF") and len(pdf) > 2000
    assert len(re.findall(rb"/Type\s*/Page\b", pdf)) == 1
    text = _pdf_text(pdf)
    for expected in (b"UrjaLens", b"CBAM embedded", b"not a verified CBAM report", b"simulated",
                     b"Passport ID", b"Why actual values matter", b"SIMULATED DATA",
                     b"Illustrative supplier emissions worksheet", b"Other upstream", b"EN-GJS-500-7"):
        assert expected in text
    assert b"replaces those defaults" not in text
    assert b"before UrjaLens" not in text and b"Change" not in text
    compared = passport_pdf(p, baseline=base)
    assert len(re.findall(rb"/Type\s*/Page\b", compared)) == 1
    text = _pdf_text(compared)
    for expected in (b"Passport ID", b"Baseline", b"before UrjaLens", b"Change", b"Why actual values matter"):
        assert expected in text
    # Deterministic: no wall clock, fixed document ID, stable passport ID.
    assert passport_pdf(p, baseline=base) == compared and passport_pdf(p) == pdf
    folder = Path(__file__).parent / "fixtures"
    folder.mkdir(exist_ok=True)
    (folder / "sample_passport.pdf").write_bytes(compared)


def test_products_per_grade_and_other_upstream():
    assert [(p["key"], p["cn_code"], p["grade"]) for p in products()] == [
        ("sg_fitting", "7307 19", "SG500-7"), ("grey_fitting", "7307 11", "FG260")]
    assert all(p["cbam_covered"] for p in products())
    heats, readings = synthetic_period()
    sg = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07")
    grey = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", product_key="grey_fitting")
    # Each worksheet carries only its grade's heats (one each here).
    assert sg.good_t == pytest.approx(2 * DEFAULT.plant.casting_yield)
    assert grey.good_t == pytest.approx(1 * DEFAULT.plant.casting_yield)
    assert sg.product.startswith("Ductile-iron pipe fitting (EN-GJS-500-7), CN 7307 19")
    assert grey.product.startswith("Grey-iron pipe fitting, CN 7307 11")
    assert "malleable" not in sg.product.lower()
    for p in (sg, grey):
        assert p.title == "Illustrative supplier emissions worksheet"
        assert p.other_upstream_t_co2_per_t > 0
        assert p.total_t_co2_per_t == pytest.approx(p.cbam_embedded_t_co2_per_t + p.other_upstream_t_co2_per_t
                                                    + p.indirect_t_co2_per_t)
        assert p.cbam_embedded_t_co2_per_t == pytest.approx(p.direct_t_co2_per_t + p.precursor_t_co2_per_t)
        assert p.grid_ef_t_per_mwh == 0.675 and "v22.0" in p.grid_ef_source
    with pytest.raises(ValueError, match="Unknown product"):
        passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", product_key="pump")


def test_auxiliary_energy_is_allocated_within_each_month():
    index = pd.date_range("2025-01-31", periods=2 * 1440, freq="min", tz="Asia/Kolkata", name="ts")
    readings = pd.DataFrame(0.0, index=index, columns=ALL_COLUMNS)
    readings["incomer_kw"] = 6.0                       # 6 kW aux all day = 144 kWh/day
    readings.loc[index[600:660], ["furnace", "incomer_kw"]] = [60, 66]
    readings.loc[index[2040:2100], ["furnace", "incomer_kw"]] = [60, 66]
    heats = pd.DataFrame([
        {"heat_id": "a", "start": index[600], "melt_end": index[650], "end": index[660], "kwh": 60., "kwh_melt": 60.,
         "kwh_hold": 0., "hold_min": 0., "peak_kw": 60., "heat_no": 1, "grade": "SG500-7", "tonnes": 1., "sec_kwh_per_t": 60.},
        {"heat_id": "b", "start": index[2040], "melt_end": index[2090], "end": index[2100], "kwh": 60., "kwh_melt": 60.,
         "kwh_hold": 0., "hold_min": 0., "peak_kw": 60., "heat_no": 1, "grade": "SG500-7", "tonnes": 3., "sec_kwh_per_t": 20.},
    ], columns=HEAT_COLUMNS)
    e = heat_emissions(heats, readings)
    # Jan aux goes only to the Jan heat and Feb aux only to the Feb heat, despite unequal tonnes.
    assert e.month.tolist() == ["2025-01", "2025-02"]
    assert e.kwh_aux_alloc.tolist() == pytest.approx([144, 144])
    assert e.scope1_t.tolist() == pytest.approx([.15, .15])
