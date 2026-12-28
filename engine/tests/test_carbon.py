"""Carbon allocation mass/energy checks on synthetic, schema-compatible data."""

import base64
from dataclasses import replace
from pathlib import Path
import re
import zlib

import numpy as np
import pandas as pd
import pytest

from urjalens.carbon import (MELT_LOSS_SHARE, coverage, heat_allocation, heat_emissions, is_cbam_covered,
                             passport, passport_pdf, period_summary, products)
from urjalens.config import ALL_COLUMNS, DEFAULT
from urjalens.model import HEAT_COLUMNS


def synthetic_period():
    """Two matched heats (1 and 2 liquid t), 1,800 kWh furnace + 120 kWh auxiliary."""
    index = pd.date_range("2025-01-06", periods=1440, freq="min", tz="Asia/Kolkata", name="ts")
    readings = pd.DataFrame(0.0, index=index, columns=ALL_COLUMNS)
    readings.loc[index[360:420], "furnace"] = 600
    readings.loc[index[480:540], "furnace"] = 1200
    readings["incomer_kw"] = readings.furnace + 5
    heats = pd.DataFrame([
        {"heat_id": "20250106-01", "start": index[360], "melt_end": index[410], "end": index[420],
         "kwh": 600., "kwh_melt": 540., "kwh_hold": 60., "hold_min": 10., "peak_kw": 600.,
         "heat_no": 1, "grade": "FG260", "tonnes": 1., "sec_kwh_per_t": 600.},
        {"heat_id": "20250106-02", "start": index[480], "melt_end": index[530], "end": index[540],
         "kwh": 1200., "kwh_melt": 1080., "kwh_hold": 120., "hold_min": 10., "peak_kw": 1200.,
         "heat_no": 2, "grade": "SG500-7", "tonnes": 2., "sec_kwh_per_t": 600.},
    ], columns=HEAT_COLUMNS)
    return heats, readings


def test_mass_energy_allocation_and_cbam():
    heats, readings = synthetic_period()
    e = heat_emissions(heats, readings)
    assert e.kwh_furnace.sum() == 1800
    assert e.kwh_aux_alloc.tolist() == pytest.approx([40, 80])
    assert e.good_t.sum() == pytest.approx(3 * DEFAULT.plant.casting_yield)
    assert e.scope2_t.sum() == pytest.approx(1920 * .675 / 1000)
    assert e.scope1_t.sum() == pytest.approx(.15)
    # CBAM precursors are CBAM goods only (pig iron); FeSi/FeSiMg are other upstream.
    # R2-D13: each grade has its own assumed mix (FG260 pig iron 8%, SG500-7 25%).
    charge = 1 / (1 - MELT_LOSS_SHARE)
    # Pig iron carries the EU default for CN 7201 from India (2.530 t CO2e/t).
    assert e.precursor_t.tolist() == pytest.approx([1 * charge * .08 * 2.53, 2 * charge * .25 * 2.53])
    assert e.other_upstream_t.tolist() == pytest.approx([1 * charge * .02 * 4, 2 * charge * .03 * 4])
    assert e.cbam_embedded_t.sum() == pytest.approx(e.scope1_t.sum() + e.precursor_t.sum())
    assert e.total_t.sum() == pytest.approx(e.cbam_embedded_t.sum() + e.other_upstream_t.sum() + e.scope2_t.sum())
    assert e.t_co2_per_t_good.iloc[1] > e.t_co2_per_t_good.iloc[0]       # SG carries more pig iron


def test_returns_zero_even_if_a_nonzero_factor_is_supplied():
    heats, readings = synthetic_period()
    mixes = {g: {**m, "foundry_returns": (m["foundry_returns"][0], 99)}
             for g, m in DEFAULT.carbon.charge_mix_by_grade.items()}
    cfg = replace(DEFAULT, carbon=replace(DEFAULT.carbon, charge_mix_by_grade=mixes))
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
    assert p.coverage["furnace_kwh_unmatched"] == pytest.approx(600)
    assert p.coverage["share_furnace_kwh_matched"] == pytest.approx(1200 / 1800)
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
    assert summary["kwh"] == pytest.approx(1920)
    assert summary["scope1_t"] == pytest.approx(.15)
    assert summary["scope2_t"] == pytest.approx(1920 * .675 / 1000)
    daily = pd.DataFrame({"kwh": [1920], "production_day": [True], "good_t": [1.95]})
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
        ("sg_fitting", "7307 19 90", "SG500-7"), ("grey_fitting", "7307 11 90", "FG260")]
    assert all(p["cbam_covered"] for p in products())
    heats, readings = synthetic_period()
    sg = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07")
    grey = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", product_key="grey_fitting")
    # Each worksheet carries only its grade's heats (one each here).
    assert sg.good_t == pytest.approx(2 * DEFAULT.plant.casting_yield)
    assert grey.good_t == pytest.approx(1 * DEFAULT.plant.casting_yield)
    assert sg.product.startswith("Ductile-iron pipe fitting (EN-GJS-500-7), CN 7307 19 90")
    assert grey.product.startswith("Grey-iron pipe fitting, CN 7307 11 90")
    assert sg.cn_note == "classification to be confirmed by a customs broker"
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
    readings.loc[index[600:660], ["furnace", "incomer_kw"]] = [600, 606]
    readings.loc[index[2040:2100], ["furnace", "incomer_kw"]] = [1800, 1806]
    heats = pd.DataFrame([
        {"heat_id": "a", "start": index[600], "melt_end": index[650], "end": index[660], "kwh": 600., "kwh_melt": 600.,
         "kwh_hold": 0., "hold_min": 0., "peak_kw": 60., "heat_no": 1, "grade": "SG500-7", "tonnes": 1., "sec_kwh_per_t": 600.},
        {"heat_id": "b", "start": index[2040], "melt_end": index[2090], "end": index[2100], "kwh": 1800., "kwh_melt": 1800.,
         "kwh_hold": 0., "hold_min": 0., "peak_kw": 60., "heat_no": 1, "grade": "SG500-7", "tonnes": 3., "sec_kwh_per_t": 600.},
    ], columns=HEAT_COLUMNS)
    e = heat_emissions(heats, readings)
    # Jan aux goes only to the Jan heat and Feb aux only to the Feb heat, despite unequal tonnes.
    assert e.month.tolist() == ["2025-01", "2025-02"]
    assert e.kwh_aux_alloc.tolist() == pytest.approx([144, 144])
    assert e.scope1_t.tolist() == pytest.approx([.15, .15])


def test_grade_mix_lever_defaults_inventory_and_pin():
    from urjalens.carbon import closed_day_period, pig_iron_lever
    heats, readings = synthetic_period()
    sg = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", data_revision="rev-1")
    grey = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", product_key="grey_fitting")
    assert sg.precursor_t_co2_per_t > grey.precursor_t_co2_per_t
    assert sg.charge_mix["shares"] == {"steel_scrap": .40, "foundry_returns": .32, "pig_iron": .25, "ferroalloys": .03}
    assert "replace with the logged charge sheet" in sg.charge_mix["label"]
    assert "CN 7201" in sg.charge_mix["pig_iron_ef_note"] and "verified actual" in sg.charge_mix["pig_iron_ef_note"]
    lever = pig_iron_lever(DEFAULT, "SG500-7")
    assert lever["t_co2_per_t_good"] == pytest.approx(0.10 * 2.53 / ((1 - MELT_LOSS_SHARE) * 0.65))
    d = sg.default_comparison
    # EU default for India (Commission default-values file v2): 4.320 for 7307 19 90, 3.859 for 7307 11.
    assert d["default_t_co2e_per_t"] == 4.320 and grey.default_comparison["default_t_co2e_per_t"] == 3.859
    assert d["default_with_markup_t_co2e_per_t"] == pytest.approx(4.320 * 1.10)
    assert d["free_allocation_adjustment"] == 0.975 and d["importer_threshold_t_per_year"] == 50
    assert d["certificate_sales_from"] == "2027-02-01" and d["first_declaration_by"] == "2027-09-30"
    assert d["caveat"] == "Actual values need verification; this worksheet is not one."
    assert "EU CBAM default value for India" in d["source"] and "2026/1740" in d["source"]
    assert d["jurisdiction"] == "EU, country of origin India"
    assert [i["source"] for i in sg.direct_inventory][0] == "LPG ladle preheat"
    assert any(not i["included"] for i in sg.direct_inventory)
    # Pinning: the revision enters the passport id; the same inputs give the same id.
    again = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", data_revision="rev-1")
    other = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", data_revision="rev-2")
    assert sg.passport_id == again.passport_id != other.passport_id
    assert closed_day_period("2026-11-28T20:05:00+05:30", 30) == (
        pd.Timestamp("2026-10-29", tz="Asia/Kolkata"), pd.Timestamp("2026-11-28", tz="Asia/Kolkata"))
    assert "CEA CO2 Baseline Database v22.0, Table S" in sg.grid_ef_source and "verify" not in sg.grid_ef_source
    text = _pdf_text(passport_pdf(sg))
    assert b"4.32" in text and b"mark-up" in text


def test_auxiliary_energy_of_a_month_without_matched_heats_is_unallocated():
    index = pd.date_range("2025-01-31", periods=2 * 1440, freq="min", tz="Asia/Kolkata", name="ts")
    readings = pd.DataFrame(0.0, index=index, columns=ALL_COLUMNS)
    readings["incomer_kw"] = 6.0
    readings.loc[index[600:660], ["furnace", "incomer_kw"]] = [600, 606]
    heats = pd.DataFrame([
        {"heat_id": "a", "start": index[600], "melt_end": index[650], "end": index[660], "kwh": 600., "kwh_melt": 600.,
         "kwh_hold": 0., "hold_min": 0., "peak_kw": 60., "heat_no": 1, "grade": "SG500-7", "tonnes": 1., "sec_kwh_per_t": 600.},
    ], columns=HEAT_COLUMNS)
    p = passport(heats, readings, DEFAULT, "2025-01-31", "2025-02-02")
    assert p.coverage["unallocated_months"] == ["2025-02"]
    assert p.coverage["aux_kwh_unallocated"] == pytest.approx(144)
    assert p.coverage["aux_kwh_total"] == pytest.approx(288)
    assert "Unallocated auxiliary energy" in " ".join(p.notes)


def split_period():
    """The synthetic day plus a grey heat cut in two: 480 kWh with no weight, then
    120 kWh carrying the whole 1 t pour-log weight."""
    heats, readings = synthetic_period()
    index = readings.index
    readings.loc[index[600:648], ["furnace", "incomer_kw"]] = [600, 605]
    readings.loc[index[648:660], ["furnace", "incomer_kw"]] = [600, 605]
    base = heats.iloc[0].to_dict()
    halves = [{**base, "heat_id": "20250106-03", "start": index[600], "melt_end": index[640], "end": index[648],
               "kwh": 480., "heat_no": np.nan, "grade": None, "tonnes": np.nan, "sec_kwh_per_t": np.nan},
              {**base, "heat_id": "20250106-04", "start": index[648], "melt_end": index[655], "end": index[660],
               "kwh": 120., "heat_no": 3, "tonnes": 1., "sec_kwh_per_t": 120.}]
    return pd.DataFrame([*heats.to_dict("records"), *halves], columns=HEAT_COLUMNS), readings


def test_split_heat_gets_no_product_emissions_and_moves_no_other_heat():
    heats, readings = split_period()
    every = heat_allocation(heats, readings).set_index("heat_id")
    assert every.unreconciled["20250106-04"] == "possible_split"
    e = heat_emissions(heats, readings).set_index("heat_id")
    assert list(e.index) == ["20250106-01", "20250106-02"]
    # Allocation runs over all weighed heats first, so the kept rows are exactly as before.
    pd.testing.assert_frame_equal(e, every.loc[e.index, e.columns])
    assert every.kwh_aux_alloc.sum() == pytest.approx(120)
    c = coverage(heats, readings, every.reset_index())
    assert (c["heats_detected"], c["heats_matched"], c["heats_unreconciled"]) == (4, 2, 1)
    assert c["furnace_kwh_matched"] + c["furnace_kwh_unmatched"] == pytest.approx(c["furnace_kwh"]) == pytest.approx(2400)
    assert c["furnace_kwh_unreconciled"] == pytest.approx(120) and c["tonnes_unreconciled"] == 1
    # What is left of the unmatched energy is the half with no weight.
    assert c["furnace_kwh_unmatched"] - c["furnace_kwh_unreconciled"] == pytest.approx(480)
    assert e.kwh_aux_alloc.sum() + c["aux_kwh_unreconciled"] + c["aux_kwh_unallocated"] == pytest.approx(c["aux_kwh_total"])
    assert e.scope1_t.sum() + c["lpg_t_co2_unreconciled"] == pytest.approx(.15)
    x, = c["excluded_heats"]
    assert x["heat_id"] == "20250106-04" and x["kwh"] == 120 and x["tonnes"] == 1
    assert [n["heat_id"] for n in x["unweighed_neighbours"]] == ["20250106-03"]
    assert x["reason"] == ("Heat 20250106-04 is left out: the meter and the pour log disagree. "
                           "Check 10:00 and 10:48 in the pour log.")
    grey = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", product_key="grey_fitting")
    assert grey.good_t == pytest.approx(DEFAULT.plant.casting_yield)
    assert grey.total_t_co2_per_t == pytest.approx(e.t_co2_per_t_good["20250106-01"])
    assert grey.data_quality["heats_unreconciled"] == 1 and x["reason"] in " ".join(grey.notes)
    pdf = passport_pdf(grey)
    assert b"is left out" in _pdf_text(pdf) and len(re.findall(rb"/Type\s*/Page\b", pdf)) == 1


def test_merged_heat_is_left_out_and_clean_period_excludes_nothing():
    heats, readings = synthetic_period()
    clean = passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07")
    assert clean.coverage["heats_unreconciled"] == 0 and clean.coverage["excluded_heats"] == []
    assert clean.coverage["furnace_kwh_unreconciled"] == 0 and "left out" not in " ".join(clean.notes)
    heats.loc[0, ["kwh", "sec_kwh_per_t"]] = [1200., 1200.]
    assert heat_allocation(heats, readings).unreconciled.tolist() == ["possible_merged", None]
    assert heat_emissions(heats, readings).heat_id.tolist() == ["20250106-02"]
    # A grade whose only heat is unreconciled has no worksheet.
    with pytest.raises(ValueError, match="matched heat"):
        passport(heats, readings, DEFAULT, "2025-01-06", "2025-01-07", product_key="grey_fitting")
