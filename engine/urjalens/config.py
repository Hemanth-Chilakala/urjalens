"""All plant, tariff, practice and commercial parameters: the single source of numbers.

Engines read from a ``PlantConfig``; nothing else hard-codes a plant number.
The practice values are exactly those of ``prototype/urjalens_sim.py``, and
``round1_config`` (``ROUND1_TARIFF`` + the 0.72 t/MWh grid EF) lets the annual
model reproduce the Round-1 results. Twin-only parameters (stochastic
behaviour, adoption dates) live in ``TwinConfig``.

The live tariff is ``TN_HT_2025_26``: TNERC HT Tariff I under Tariff Order
T.O. No. 6 of 2025 (30 Jun 2025), with clause numbers in its source and note.
``TN_HT_PROPOSED`` is a scenario only (proposed peak bands, not ordered). Each
block notes its provenance.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace

import numpy as np

CHANNELS = (
    "furnace",
    "sand_plant",
    "fettling",
    "dust_collector",
    "compressor",
    "cooling",
    "lighting",
    "office",
)
INCOMER_KW = "incomer_kw"
INCOMER_KVAR = "incomer_kvar"
ALL_COLUMNS = CHANNELS + (INCOMER_KW, INCOMER_KVAR)

CHANNEL_LABELS = {
    "furnace": "Induction furnace",
    "sand_plant": "Sand plant & moulding",
    "fettling": "Fettling & shot blast",
    "dust_collector": "Dust collector",
    "compressor": "Air compressor",
    "cooling": "Cooling tower & pumps",
    "lighting": "Lighting & fans",
    "office": "Office & misc",
}


@dataclass(frozen=True)
class PlantProfile:
    name: str = "Sri Murugan Castings"
    city: str = "Coimbatore"
    state: str = "Tamil Nadu"
    description: str = ("Grey/SG-iron foundry, single 1.5 t crucible, one 1,200 kW medium-frequency supply, "
                        "2 shifts (06:00-22:00), exports cast fittings to the EU")
    timezone: str = "Asia/Kolkata"
    production_days_per_year: int = 300
    non_production_days_per_year: int = 65
    heats_per_day: int = 12
    tonnes_per_heat: float = 1.5
    casting_yield: float = 0.65          # good castings / liquid metal
    furnace_power_kw: float = 1200.0     # power-supply rating while melting
    furnace_power_supplies: int = 1
    shift_start_hour: int = 6
    shift_end_hour: int = 22
    contract_demand_kva: float = 1900.0   # baseline MD is ~1,620 kVA
    unmetered_share: float = 0.02        # incomer minus sum of CT channels
    languages: tuple[str, ...] = ("ta", "en", "hi", "kn", "te")
    # Production calendar (pandas day_of_week, Monday=0): Sunday is the weekly off
    # day. M&V derives production status from this calendar and the heat log, never
    # from detected heats alone, so losing heat detections cannot relabel a day idle.
    weekly_off_days: tuple[int, ...] = (6,)
    holidays: tuple[str, ...] = ()       # ISO dates without production


@dataclass(frozen=True)
class Practices:
    """Operating practices; baseline vs with-UrjaLens.

    Furnace liquid SEC is derived from the twin + GPG 50 physics
    (``cycle.furnace_sec_physics``). ``round1_config`` pins the legacy Round-1
    inputs (650 / 615 / 635 kWh/t liquid) for exact reproduction.
    """
    furnace_sec_kwh_per_t: float         # liquid metal, incl. holding losses
    compressor_leak_share: float         # share of compressed air lost to leaks
    compressor_left_on_24h: bool
    cooling_kw: float
    cooling_runs_24h: bool
    cooling_after_run_h: float
    night_lighting_kw: float
    power_factor: float


BASELINE = Practices(
    furnace_sec_kwh_per_t=614.3, compressor_leak_share=0.30, compressor_left_on_24h=True,
    cooling_kw=30, cooling_runs_24h=True, cooling_after_run_h=0, night_lighting_kw=12,
    power_factor=0.95,
)
URJALENS = Practices(
    furnace_sec_kwh_per_t=603.5, compressor_leak_share=0.10, compressor_left_on_24h=False,
    cooling_kw=24, cooling_runs_24h=False, cooling_after_run_h=2, night_lighting_kw=5,
    power_factor=0.985,
)
CONSERVATIVE = Practices(              # roughly half the operational gains realised
    furnace_sec_kwh_per_t=608.9, compressor_leak_share=0.20, compressor_left_on_24h=False,
    cooling_kw=27, cooling_runs_24h=False, cooling_after_run_h=3, night_lighting_kw=8,
    power_factor=0.97,
)


@dataclass(frozen=True)
class Loads:
    # Round-1 baseline heat start hours: heats follow the shift into the evening peak
    baseline_heat_start_hours: tuple[int, ...] = (7, 8, 9, 10, 11, 12, 15, 16, 18, 19, 20, 21)
    compressor_prod_air_kw: float = 40   # power for useful air during shift
    compressor_unload_kw: float = 8      # unload/idle power when left on
    # name: (kW, start_hour, end_hour)
    fixed: dict = field(default_factory=lambda: {
        "sand_plant_moulding": (110, 6, 22),
        "fettling_shot_blast": (60, 8, 20),
        "dust_collector": (45, 6, 22),
        "lighting_fans_day": (25, 6, 22),
        "office_misc": (10, 9, 18),
    })


BAND_NAMES = ("peak", "night", "solar", "normal")

# (band, start_hour, end_hour, multiplier), half-open [start, end), covering 0-24.
TN_HT_BANDS = (
    ("night", 0.0, 5.0, 0.95),
    ("normal", 5.0, 6.0, 1.00),
    ("peak", 6.0, 10.0, 1.25),
    ("normal", 10.0, 18.0, 1.00),
    ("peak", 18.0, 22.0, 1.25),
    ("night", 22.0, 24.0, 0.95),
)
ROUND1_BANDS = (
    ("normal", 0.0, 9.0, 1.00),
    ("solar", 9.0, 17.0, 0.90),
    ("normal", 17.0, 18.0, 1.00),
    ("peak", 18.0, 22.0, 1.20),
    ("normal", 22.0, 24.0, 1.00),
)
# Scenario only: peak 06-08 and 17-24, night rebate 00-05 only (reported proposal,
# The Hindu, 28 Nov 2026). Not ordered; the live preset keeps TN_HT_BANDS.
TN_HT_PROPOSED_BANDS = (
    ("night", 0.0, 5.0, 0.95),
    ("normal", 5.0, 6.0, 1.00),
    ("peak", 6.0, 8.0, 1.25),
    ("normal", 8.0, 17.0, 1.00),
    ("peak", 17.0, 24.0, 1.25),
)
# TNERC T.O. 6 of 2025 para 3.1.1.6 (HT low power factor compensation). Each tier is
# (lowest PF in the tier, share of consumption charges per 0.01 of the WHOLE deficit
# from 0.90): 0.85 <= PF < 0.90 -> 1%; 0.75 <= PF < 0.85 -> 1.5%; PF < 0.75 -> 2%.
TN_PF_TIERS = ((0.85, 0.010), (0.75, 0.015), (0.0, 0.020))
TN_ORDER = "TNERC T.O. No. 6 of 2025 (30 Jun 2025)"
TN_ORDER_URL = "https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2025/TO062025/TO62025.pdf"
TN_ORDER_2026 = "TNERC Suo-motu T.O. No. 7 of 2026 (07 Dec 2026, effective 01 Jul 2026)"
TN_ORDER_2026_URL = "https://www.tnpdcl.org/static/tnpdcl/assets/files/tariff/2026/TO122026.pdf"


@dataclass(frozen=True)
class Tariff:
    """HT industrial ToD tariff: band list, billing unit, demand floor and PF rule.

    The default is TNERC HT Tariff I (``TN_HT_2025_26``). The Round-1 illustrative
    kVAh tariff is ``ROUND1_TARIFF`` and is used only to reproduce the Round-1
    numbers. ``energy_rs_per_kvah`` is kept as a read-only alias of
    ``energy_rs_per_unit`` for older callers.

    PF rule: with ``pf_penalty_tiers`` the charge is the whole deficit from
    ``pf_penalty_below`` (in 0.01 steps) times the rate of the tier the PF falls
    in. ``pf_penalty_tiers=None`` uses the flat ``pf_penalty_share_per_point``.
    """
    name: str = "TNERC HT Tariff I (T.O. 6 of 2025)"
    billing_unit: str = "kWh"                   # "kWh" | "kVAh"
    energy_rs_per_unit: float = 7.50
    bands: tuple = TN_HT_BANDS
    demand_rs_per_kva_month: float = 608.0
    demand_floor_share: float = 0.90            # billable kVA = max(MD, share x contracted demand)
    pf_penalty_below: float | None = 0.90       # monthly average PF threshold; None = no PF rule
    pf_penalty_share_per_point: float = 0.01    # flat rule, used only when pf_penalty_tiers is None
    pf_penalty_tiers: tuple | None = TN_PF_TIERS
    md_interval_min: int = 15                   # DISCOM maximum-demand integration
    # Para 3.1.1.12: Green Energy Consumption certificate at 110% of the category tariff.
    green_energy_premium_share: float = 0.10
    status: str = "In force: T.O. 7 of 2026 (same HT Tariff I rates as T.O. 6 of 2025)"
    source: str = (f"{TN_ORDER_2026}, TNPDCL copy {TN_ORDER_2026_URL} (supersedes {TN_ORDER}, {TN_ORDER_URL}, "
                   "keeping HT Tariff I rates and provisions unchanged for FY2026-27). HT Tariff I (para 3.1.2): "
                   "energy 750 paise/kWh (Rs 7.50/kWh), demand Rs 608/kVA/month. Billable demand = max(recorded kVA, "
                   "90% of contracted demand) (para 3.1.1.7); 15-minute MD integration (para 3.1.1.8); peak +25% on "
                   "energy charges 06-10 and 18-22 (para 3.1.1.9); night -5% 22-05 (para 3.1.1.10); low-PF compensation "
                   "below 0.90 in three tiers (para 3.1.1.6); electricity tax levied in addition (T.O. 7 of 2026 para "
                   "3.1.1.13; T.O. 6 of 2025 para 3.1.1.14; not modelled).")
    note: str = ("FY2026-27: T.O. No. 7 of 2026 (07 Dec 2026, effective 01 Jul 2026) retains Rs 7.50/kWh, Rs 608/kVA-month, "
                 "the 06-10/18-22 peak and 22-05 night bands, and the 90% billable-demand floor (following GoTN's no-increase "
                 "announcement, The Hindu, 25 Jun 2026): confirm the billed rate on the plant's own bill. "
                 "PF compensation (para 3.1.1.6): 0.85 <= PF < 0.90 -> 1% of consumption charges per 0.01 below "
                 "0.90; 0.75 <= PF < 0.85 -> 1.5% per 0.01 from 0.90; PF < 0.75 -> 2% per 0.01 from 0.90 "
                 "(PF 0.80 -> 15%). No PF incentive is modelled. Electricity tax is excluded.")

    def __post_init__(self):
        if self.billing_unit not in ("kWh", "kVAh"):
            raise ValueError("billing_unit must be 'kWh' or 'kVAh'")
        if self.pf_penalty_tiers is not None:
            lows = [float(low) for low, _ in self.pf_penalty_tiers]
            if lows != sorted(lows, reverse=True) or any(rate < 0 for _, rate in self.pf_penalty_tiers):
                raise ValueError("pf_penalty_tiers must be (lowest PF, rate) in descending PF order")
        edge = 0.0
        for band in self.bands:
            name, start, end, multiplier = band
            if name not in BAND_NAMES:
                raise ValueError(f"Unknown tariff band {name!r}")
            if start != edge or end <= start or not multiplier >= 0:
                raise ValueError("Tariff bands must be contiguous, increasing and cover 0-24 h")
            edge = end
        if edge != 24:
            raise ValueError("Tariff bands must cover 0-24 h")

    @property
    def energy_rs_per_kvah(self) -> float:
        """Alias of ``energy_rs_per_unit`` (Rs per billed kWh or kVAh)."""
        return self.energy_rs_per_unit

    def band_at(self, hour: float) -> tuple:
        hour = float(hour) % 24
        for band in self.bands:
            if band[1] <= hour < band[2]:
                return band
        return self.bands[-1]

    def multiplier_of(self, band_name: str) -> float | None:
        values = [b[3] for b in self.bands if b[0] == band_name]
        return values[0] if values else None

    def with_multipliers(self, **by_band: float) -> "Tariff":
        """Change multipliers by band name, e.g. ``with_multipliers(peak=1.2)``."""
        unknown = set(by_band) - set(BAND_NAMES)
        if unknown:
            raise ValueError(f"Unknown tariff bands: {sorted(unknown)}")
        bands = tuple((n, a, b, float(by_band.get(n, m))) for n, a, b, m in self.bands)
        return replace(self, bands=bands)

    def unit_factor(self, power_factor):
        """Billed units per kWh: 1/PF for kVAh billing, 1 for kWh billing."""
        return 1 / power_factor if self.billing_unit == "kVAh" else 1.0

    def floor_kva(self, contract_demand_kva: float | None) -> float:
        if not contract_demand_kva:
            return 0.0
        return float(self.demand_floor_share * contract_demand_kva)

    def billable_kva(self, md_kva: float, contract_demand_kva: float | None) -> float:
        return float(max(md_kva, self.floor_kva(contract_demand_kva)))

    def pf_penalty_share(self, power_factor: float) -> float:
        """Share of the consumption (energy) charge levied as PF compensation."""
        if self.pf_penalty_below is None or not np.isfinite(power_factor) or power_factor >= self.pf_penalty_below:
            return 0.0
        points = (self.pf_penalty_below - power_factor) / 0.01
        if self.pf_penalty_tiers is None:
            return float(self.pf_penalty_share_per_point * points)
        for low, rate in self.pf_penalty_tiers:
            if power_factor >= low:
                return float(rate * points)
        return float(self.pf_penalty_tiers[-1][1] * points)

    def pf_penalty_rs(self, energy_rs: float, power_factor: float) -> float:
        """Monthly PF compensation on the energy charge (0 when no rule or PF is fine).

        Use the month's average PF and the month's consumption charges; a daily PF
        is not the billing basis. The meter's PF rounding convention is not applied.
        """
        return float(energy_rs * self.pf_penalty_share(power_factor))


TN_HT_2025_26 = Tariff()
TN_HT_PROPOSED = replace(
    TN_HT_2025_26, name="TNERC HT Tariff I, proposed peak bands (scenario)", bands=TN_HT_PROPOSED_BANDS,
    status="Proposed, not ordered (The Hindu, 28 Nov 2026)",
    note=("Scenario only: peak +25% 06-08 and 17-24, night rebate -5% 00-05 only, normal otherwise, as reported "
          "under consideration (The Hindu, 28 Nov 2026). Proposed, not ordered; rates and other rules as T.O. 6 of 2025; "
          "confirm the billed rate on the plant's own bill."))
ROUND1_TARIFF = Tariff(
    name="Round-1 illustrative tariff",
    billing_unit="kVAh", energy_rs_per_unit=7.50, bands=ROUND1_BANDS,
    demand_rs_per_kva_month=600.0, demand_floor_share=0.0, pf_penalty_below=None, pf_penalty_tiers=None,
    green_energy_premium_share=0.0, status="Illustrative (Round 1)",
    source="Round-1 illustrative tariff: kVAh billing, solar 09-17 x0.90, peak 18-22 x1.20, Rs 600/kVA on recorded MD, no floor",
    note="Used only to reproduce the Round-1 numbers (annual.round1_results).")
TARIFF_PRESETS = {"tn_ht": TN_HT_2025_26, "tn_ht_proposed": TN_HT_PROPOSED, "round1": ROUND1_TARIFF}


@dataclass(frozen=True)
class SchedulerParams:
    moulds_initial_stock_heats: float = 4       # carried over from previous evening
    mould_buffer_max_heats: float = 5           # floor space for ready moulds
    slot_minutes: int = 5
    cycle_quantile: float = 0.75                # heat cycle statistic used for planning
    # Nominal cycle = the quantile cycle rounded UP to whole slots ("up"); "nearest"
    # is kept for sensitivity only. planning_cycle_min fixes the cycle explicitly.
    cycle_rounding: str = "up"
    planning_cycle_min: float | None = None
    # Moulding-line output, its own assumption: 0.75 sets/h = 12 heats over the
    # 16-hour shift. Changing the heat count does not change it. None = matched to
    # the heat count (n / shift hours), the pre-R2 behaviour.
    mould_supply_sets_per_hour: float | None = 0.75
    # How the annual model places heats. "milp_cycle": the live scheduler (measured
    # heat cycle on scheduler slots; reference = tariff-blind feasible plan), priced at
    # slot resolution and averaged into 15-min blocks. "dp_hourly": the Round-1 hourly
    # DP with one heat per hour, kept only to reproduce the Round-1 numbers.
    annual_plan: str = "milp_cycle"

    def __post_init__(self):
        if self.cycle_rounding not in ("up", "nearest"):
            raise ValueError("cycle_rounding must be 'up' or 'nearest'")
        if self.mould_supply_sets_per_hour is not None and not self.mould_supply_sets_per_hour >= 0:
            raise ValueError("mould_supply_sets_per_hour must be non-negative or None")


ROUND1_GRID_EF_T_PER_MWH = 0.72   # Round-1 value; used only to reproduce the 388 t CO2 headline
GRID_EF_BY_FY = {
    "FY2024-25": (0.710, "CEA CO2 Baseline Database v21.0, FY2024-25"),
    "FY2025-26": (0.675, "CEA CO2 Baseline Database v22.0, Table S (FY2025-26 weighted average 0.675 t CO2/MWh)"),
}
# Assumed metallic charge per grade (share, embedded t CO2/t). Assumptions; replace
# with the logged charge sheet. Ductile iron needs more low-residual pig iron.
CHARGE_MIX_LABEL = "assumption; replace with the logged charge sheet"
# EU CBAM default values for India (European Commission default-values file, version 2,
# following Implementing Regulation (EU) 2026/1740 correcting 2025/2621; the Commission
# marks the file informational, the Regulation is binding). Values are before the
# yearly mark-up, which is applied on top (CBAM_RULES).
EU_DEFAULTS_SOURCE = ("EU CBAM default value for India, European Commission default-values file v2 (per Implementing "
                      "Regulation (EU) 2026/1740 correcting 2025/2621; informational copy), before the yearly mark-up")
PIG_IRON_EF_T_PER_T = 2.530          # EU default, CN 7201 pig iron, India
PIG_IRON_EF_NOTE = ("EU CBAM default for CN 7201 pig iron from India (2.530 t CO2e/t, Commission default-values "
                    "file v2); replace with the pig-iron supplier's verified actual")
FERROALLOY_EF_NOTE = "assumption (FeSi / FeSiMg, about 4 t CO2/t); not CBAM goods, reported as other upstream"
CHARGE_MIX_BY_GRADE = {
    "FG260": {"steel_scrap": (0.55, 0.0), "foundry_returns": (0.35, 0.0),
              "pig_iron": (0.08, PIG_IRON_EF_T_PER_T), "ferroalloys": (0.02, 4.0)},
    "SG500-7": {"steel_scrap": (0.40, 0.0), "foundry_returns": (0.32, 0.0),
                "pig_iron": (0.25, PIG_IRON_EF_T_PER_T), "ferroalloys": (0.03, 4.0)},
}
CN_NOTE = "classification to be confirmed by a customs broker"
# Default-value reference per 8-digit CN code (t CO2e per t of good). The file lists
# 7307 11 (all non-malleable cast-iron fittings, incl. 11 90) and 7307 19 10.
CBAM_DEFAULT_LABEL = EU_DEFAULTS_SOURCE
CBAM_DEFAULTS = {
    "7307 19 10": {"t_co2e_per_t": 3.859, "source": CBAM_DEFAULT_LABEL, "jurisdiction": "EU, country of origin India"},
    "7307 11 90": {"t_co2e_per_t": 3.859, "source": CBAM_DEFAULT_LABEL + " (row 7307 11)", "jurisdiction": "EU, country of origin India"},
}
CBAM_RULES = {
    "default_markup_by_year": {2026: 0.10, 2027: 0.20, 2028: 0.30},
    "markup_note": "Mark-up on default values: 10% in 2026, 20% in 2027, 30% from 2028.",
    "free_allocation_adjustment_2026": 0.975,
    "free_allocation_note": "2026 obligation is embedded emissions minus a free-allocation adjustment of 97.5% of the EU benchmark.",
    "importer_threshold_t_per_year": 50.0,
    "certificate_sales_from": "2027-02-01",
    "first_declaration_by": "2027-09-30",
    "caveat": "Actual values need verification; this worksheet is not one.",
}


@dataclass(frozen=True)
class Carbon:
    grid_ef_t_per_mwh: float = GRID_EF_BY_FY["FY2025-26"][0]
    grid_ef_source: str = GRID_EF_BY_FY["FY2025-26"][1]
    grid_ef_by_fy: dict = field(default_factory=lambda: dict(GRID_EF_BY_FY))
    lpg_ladle_preheat_t_co2_per_day: float = 0.15
    # Metallic charge (share, embedded t CO2/t) per grade; assumptions, not a logged
    # charge sheet. FeSi / FeSiMg ("ferroalloys") are not CBAM goods.
    charge_mix_by_grade: dict = field(default_factory=lambda: {g: dict(m) for g, m in CHARGE_MIX_BY_GRADE.items()})
    # Fallback for a grade without its own mix (the FG260 assumption).
    charge_mix: dict = field(default_factory=lambda: dict(CHARGE_MIX_BY_GRADE["FG260"]))
    charge_mix_label: str = CHARGE_MIX_LABEL
    pig_iron_ef_note: str = PIG_IRON_EF_NOTE
    ferroalloy_ef_note: str = FERROALLOY_EF_NOTE
    # Only CBAM goods count as CBAM precursors (pig iron, CN 7201). FeSi/FeSiMg
    # are reported as other upstream emissions in the total footprint.
    cbam_precursors: tuple[str, ...] = ("pig_iron",)
    # One illustrative product per grade; heats are filtered by grade. 8-digit CN.
    products: dict = field(default_factory=lambda: {
        "sg_fitting": {"product": "Ductile-iron pipe fitting (EN-GJS-500-7)", "cn_code": "7307 19 10",
                       "grade": "SG500-7", "cn_note": CN_NOTE},
        "grey_fitting": {"product": "Grey-iron pipe fitting", "cn_code": "7307 11 90", "grade": "FG260",
                         "cn_note": CN_NOTE},
    })
    default_product: str = "sg_fitting"
    cbam_product: str = "Ductile-iron pipe fitting (EN-GJS-500-7), CN 7307 19 10"
    cbam_cn_code: str = "7307 19 10"
    # Default-value reference per CN code and the CBAM definitive-period rules.
    cbam_defaults: dict = field(default_factory=lambda: {k: dict(v) for k, v in CBAM_DEFAULTS.items()})
    cbam_rules: dict = field(default_factory=lambda: dict(CBAM_RULES))

    def mix_for(self, grade) -> dict:
        """The assumed charge mix for a grade (fallback ``charge_mix``)."""
        return self.charge_mix_by_grade.get(grade, self.charge_mix) if isinstance(grade, str) else self.charge_mix
    # CN headings of chapter 73 covered by CBAM (iron & steel, Annex I). Verify against
    # the current Annex I before relying on it.
    cbam_covered_73_headings: tuple[str, ...] = (
        "7301", "7302", "7303", "7304", "7305", "7306", "7307", "7308",
        "7309", "7310", "7311", "7318", "7326")


SCHNEIDER_PRICE_LIST = "Schneider Electric India price list w.e.f. 15 Jan 2026 (MRP; invoice = MRP - discount + GST)"
NO_QUOTE = "planning assumption, no quote"
SCHNEIDER_MRP = {
    "pm2230": {"ref": "METSEPM2230D", "item": "EasyLogic PM2230 power and energy meter", "mrp_rs": 40_550},
    "rope_2000": {"ref": "A9MEM1593", "item": "PowerTag Rope 2000 A", "mrp_rs": 71_558},
    "rope_600": {"ref": "A9MEM1591", "item": "PowerTag Rope 600 A", "mrp_rs": 63_853},
    "f160": {"ref": "A9MEM1580", "item": "PowerTag F160", "mrp_rs": 32_616},
    "pas600": {"ref": "PAS600", "item": "Panel Server PAS600", "mrp_rs": 47_982},
}
# Installed figures add a 4G router + edge box (Rs 40-80k), installation (Rs 0.5-1.5 L)
# and 18% GST on those two to the MRP; the price list caps the invoice at MRP, so no
# GST is added on the Schneider items. Planning assumptions, no quote; a channel
# discount would lower them. Ranges per HARDWARE_BOM_AND_INSTALLATION.md.
METERING_KITS = {
    "starter": {"label": "Starter kit", "components": {"pm2230": 1, "rope_2000": 1, "pas600": 1},
                "installed_planning_rs": 300_000, "installed_range_rs": (266_290, 372_490)},
    "full": {"label": "Full kit", "components": {"pm2230": 1, "rope_2000": 1, "rope_600": 1, "f160": 6, "pas600": 3},
             "installed_planning_rs": 700_000, "installed_range_rs": (621_803, 787_003)},
}
# (item, Rs, measure it enables); planning assumptions, no quote.
SAVINGS_BUNDLE = (
    ("Cooling-pump VFDs + furnace interlock", 300_000, "Cooling-pump interlock + VFD"),
    ("Compressed-air leak survey + repair", 150_000, "Compressed-air leak index + repair"),
    ("Compressor auto-stop / sequencing", 100_000, "Switch off idle loads after shift"),
    ("Furnace lid repair + pour-ready signal", 200_000, "Furnace holding-time & lid alerts"),
    ("Lighting timers", 50_000, "Switch off idle loads after shift"),
)
# Compliance items: not credited to TN savings (no PF charge while PF >= 0.90).
# The harmonic filter is conditional on THD measured at commissioning (TNERC
# para 3.1.1.2: IEEE 519-2014 compliance via the TN Supply Code).
COMPLIANCE_ITEMS = (
    ("Detuned APFC panel", 600_000, "Power-factor (APFC) tuning", "PF and harmonics compliance; Rs 0 TN saving while PF >= 0.90"),
    ("Active harmonic filter", 1_100_000, None, "Conditional on measured THD at commissioning"),
)


@dataclass(frozen=True)
class Commercials:
    """Metering kits priced from Schneider India MRP; retrofit split by purpose.

    Every non-Schneider figure is a planning assumption with no quote. The
    read-only ``kit_capex_rs`` (Full kit installed) and ``retrofit_capex_rs``
    (savings bundle + compliance) keep older callers working.
    """
    saas_rs_per_month: float = 6_000
    zero_capex_share_of_savings: float = 0.30
    carbon_passport_rs_per_month: float = 2_000
    price_list: str = SCHNEIDER_PRICE_LIST
    non_schneider_label: str = NO_QUOTE
    schneider_mrp: dict = field(default_factory=lambda: {k: dict(v) for k, v in SCHNEIDER_MRP.items()})
    kits: dict = field(default_factory=lambda: {k: {**v, "components": dict(v["components"])}
                                                for k, v in METERING_KITS.items()})
    savings_bundle: tuple = SAVINGS_BUNDLE
    compliance_items: tuple = COMPLIANCE_ITEMS
    headline_kit: str = "full"
    # Zero plan: the financier funds the kit + savings bundle only.
    zero_funds: tuple[str, ...] = ("kit", "savings_bundle")
    lender_shortfall_share: float = 0.20

    def kit_mrp_rs(self, kit: str = "full") -> float:
        parts = self.kits[kit]["components"]
        return float(sum(self.schneider_mrp[key]["mrp_rs"] * qty for key, qty in parts.items()))

    def kit_installed_rs(self, kit: str = "full") -> float:
        return float(self.kits[kit]["installed_planning_rs"])

    @property
    def savings_bundle_rs(self) -> float:
        return float(sum(item[1] for item in self.savings_bundle))

    @property
    def compliance_rs(self) -> float:
        return float(sum(item[1] for item in self.compliance_items))

    @property
    def kit_capex_rs(self) -> float:
        """Read-only: the headline (Full) kit, installed planning figure."""
        return self.kit_installed_rs(self.headline_kit)

    @property
    def retrofit_capex_rs(self) -> float:
        """Read-only: savings bundle + compliance items."""
        return self.savings_bundle_rs + self.compliance_rs

    @property
    def savings_capex_rs(self) -> float:
        """Payback basis (a): savings bundle + Full kit."""
        return self.savings_bundle_rs + self.kit_capex_rs

    @property
    def all_in_capex_rs(self) -> float:
        """Payback basis (b), the headline: kit + savings bundle + compliance."""
        return self.kit_capex_rs + self.retrofit_capex_rs

    @property
    def zero_financed_rs(self) -> float:
        return self.kit_capex_rs * ("kit" in self.zero_funds) + self.savings_bundle_rs * ("savings_bundle" in self.zero_funds)

    def capex_table(self) -> dict:
        """JSON-ready capex breakdown with labels for the API and documents."""
        kits = {}
        for key, kit in self.kits.items():
            kits[key] = {"label": kit["label"], "mrp_rs": self.kit_mrp_rs(key),
                         "installed_planning_rs": self.kit_installed_rs(key),
                         "installed_range_rs": list(kit["installed_range_rs"]),
                         "installed_label": self.non_schneider_label,
                         "components": [{"key": part, "qty": qty, **self.schneider_mrp[part],
                                         "line_mrp_rs": self.schneider_mrp[part]["mrp_rs"] * qty}
                                        for part, qty in kit["components"].items()]}
        return {"price_list": self.price_list, "kits": kits,
                "savings_bundle": [{"item": i, "rs": rs, "measure": m, "label": self.non_schneider_label}
                                   for i, rs, m in self.savings_bundle],
                "savings_bundle_rs": self.savings_bundle_rs,
                "compliance_items": [{"item": i, "rs": rs, "measure": m, "note": note, "label": self.non_schneider_label,
                                      "credited_to_tn_savings": False} for i, rs, m, note in self.compliance_items],
                "compliance_rs": self.compliance_rs,
                "payback_basis": {"savings_bundle_plus_full_kit_rs": self.savings_capex_rs,
                                  "all_in_rs": self.all_in_capex_rs},
                "zero_financed_rs": self.zero_financed_rs, "provenance": "assumption"}


# Round-1 commercials (Rs 1.5 L kit, Rs 25 L retrofit lump): used only to reproduce
# the Round-1 results.json paybacks exactly. Not a current price basis.
ROUND1_COMMERCIALS = Commercials(
    kits={"full": {"label": "Round-1 kit (meter + 8 CTs + gateway + install)", "components": {},
                   "installed_planning_rs": 150_000, "installed_range_rs": (150_000, 150_000)}},
    savings_bundle=(("Round-1 retrofit lump (APFC/filter, cooling VFD, leak repair, furnace lid)", 2_500_000, None),),
    compliance_items=(), non_schneider_label="Round-1 assumption (reproduction only)")


@dataclass(frozen=True)
class Solar:
    """Rooftop PV assumptions for the plant's city (illustrative, configurable)."""
    specific_yield_kwh_per_kwp_yr: float = 1500.0
    # Relative monthly generation (Jan..Dec), normalised in code
    monthly_shape: tuple[float, ...] = (1.05, 1.12, 1.18, 1.12, 1.02, 0.85,
                                        0.80, 0.84, 0.92, 0.93, 0.98, 1.00)
    sunrise_h: float = 6.25
    sunset_h: float = 18.25
    roof_area_m2: float = 3500.0
    m2_per_kwp: float = 10.0
    capex_rs_per_kwp: float = 42_000.0
    om_rs_per_kwp_yr: float = 600.0
    export_rs_per_kwh: float = 3.0              # feed-in / banking credit
    degradation_per_yr: float = 0.005
    discount_rate: float = 0.10
    life_years: int = 25
    open_access_landed_rs_per_kwh: float = 6.40  # screening assumption (fuel-switch case); landed price needs a quote
    open_access_min_cd_kw: float = 100.0         # Green Energy Open Access Rules 2022
    # Solar open access can match load only in daytime without banking or storage.
    open_access_supply_hours: tuple[float, float] = (9.0, 17.0)
    open_access_wheeling_rs_per_kwh: float = 1.04            # T.O. 6 of 2025 para 2.4.2, HT
    open_access_css_rs_per_kwh: float = 1.99                 # T.O. 6 of 2025 para 2.4.2, HT IA
    open_access_additional_surcharge_rs_per_kwh: float = 0.63
    # (name, Rs/kWh or None when a quote is needed, source)
    open_access_charges: tuple = (
        ("Solar generator tariff", None, "Developer quote needed; see the break-even generator tariff"),
        ("Wheeling / network charges (HT)", 1.04, "TNERC T.O. 6 of 2025, para 2.4.2 (FY2025-26)"),
        ("Cross-subsidy surcharge (HT IA)", 1.99, "TNERC T.O. 6 of 2025, para 2.4.2 (FY2025-26)"),
        ("Additional surcharge", 0.63, "TNPDCL, Oct 2026-Mar 2027; may not apply to GEOA consumers who pay "
                                       "fixed charges (GEOA Rules 2022); confirm"),
        ("Banking charges", None, "Not used: daytime-only supply, no banking assumed"),
    )
    rooftop_network_charge_note: str = ("No network charge on self-consumed rooftop solar (Madras HC struck it "
                                        "down, Mar 2025; confirm appeal status).")


@dataclass(frozen=True)
class FuelSwitch:
    lpg_kg_per_day: float = 50.0                # ladle preheat
    lpg_t_co2_per_t: float = 2.98
    lpg_rs_per_kg: float = 95.0
    electric_ladle_kwh_per_day: float = 420.0
    # Cupola comparison (for cupola-melting plants in the cluster)
    cupola_coke_ratio: float = 0.12             # t coke / t liquid metal
    coke_t_co2_per_t: float = 3.1
    cupola_blower_kwh_per_t: float = 35.0
    coke_rs_per_t: float = 38_000.0


@dataclass(frozen=True)
class Water:
    """Cooling-tower make-up water; evaporation ~ heat rejected."""
    makeup_litres_per_kwh_rejected: float = 1.8
    coil_heat_rejected_share: float = 0.18      # share of furnace kWh rejected to the cooling circuit
    pump_flow_m3_per_h: float = 60.0
    drift_blowdown_litres_per_m3_circulated: float = 2.0


@dataclass(frozen=True)
class Uncertainty:
    """Monte Carlo distributions: (low, mode, high) triangular unless noted."""
    draws: int = 5000
    seed: int = 7
    furnace_sec_after: tuple[float, float, float] = (608.1, 603.5, 600.8)  # 70 kW no lid / 100 kW + 2 / 130 kW + 2
    leak_share_after: tuple[float, float, float] = (0.20, 0.10, 0.08)
    cooling_kw_after: tuple[float, float, float] = (28, 24, 22)
    power_factor_after: tuple[float, float, float] = (0.96, 0.985, 0.99)
    # TN peak surcharge: 25% under T.O. 6 of 2025 (para 3.1.1.9). The 1.15 low end is
    # a POLICY SCENARIO, not a current HT rate: the Nov 2022 15% peak rate applied
    # to LT-IIIB, not to HT consumers.
    peak_multiplier: tuple[float, float, float] = (1.15, 1.25, 1.25)
    adoption_factor: tuple[float, float, float] = (0.6, 0.9, 1.0)   # share of operational gains sustained
    peak_multiplier_note: str = ("Low end 1.15 is a policy scenario (the Nov 2022 15% peak rate applied to "
                                 "LT-IIIB, not HT); the HT peak surcharge in force is 25%.")


@dataclass(frozen=True)
class TwinConfig:
    """Digital-twin behaviour. Day numbers are 1-based within the generated period."""
    days: int = 120
    seed: int = 42
    baseline_days: int = 60
    adopt_idle_switch_off_day: int = 61
    adopt_apfc_fix_day: int = 64
    adopt_leak_repair_day: int = 68
    adopt_cooling_interlock_day: int = 72
    adopt_furnace_practice_start_day: int = 61
    adopt_furnace_practice_full_day: int = 85
    adopt_scheduler_day: int = 78
    reporting_start_day: int = 91
    heats_per_day_dist: dict = field(default_factory=lambda: {10: 0.1, 11: 0.2, 12: 0.5, 13: 0.2})
    tonnes_tapped_range: tuple[float, float] = (1.40, 1.50)
    grade_mix: dict = field(default_factory=lambda: {"FG260": 0.6, "SG500-7": 0.4})
    melt_kwh_per_t: dict = field(default_factory=lambda: {"FG260": 560.0, "SG500-7": 585.0})
    cold_start_penalty: float = 0.08
    lid_open_penalty_range: tuple[float, float] = (0.02, 0.04)
    melt_kw_range: tuple[float, float] = (1120.0, 1200.0)
    # Holding power (mean 100 kW), aligned with web/src/lab/thermal.ts:
    # UK Good Practice Guide 50 (ETSU, revised Feb 2000) Fig. 11 (~50 kW lid-shut
    # full 1.5 t bath) + Table 4 (+32 kW meter power lid-open, scaled from 6 t)
    # + 20 kW standby = ~100 kW base; low 70 kW (lid shut + standby); high 130 kW
    # (matches Otto Junker 15 t lid-open scaled by area: 129 kW meter input).
    hold_kw_range: tuple[float, float] = (70.0, 130.0)
    hold_median_min_baseline: float = 14.0
    hold_median_min_after: float = 7.0
    hold_sigma: float = 0.55                    # lognormal shape
    hold_max_min: float = 45.0
    tap_off_min_range: tuple[int, int] = (4, 8)
    slippage_compressor_nights: float = 0.10    # reporting period: share of nights left on
    lunch_break: tuple[str, str] = ("12:30", "13:00")
    minute_noise: float = 0.05


@dataclass(frozen=True)
class HeatTargets:
    """Per-grade furnace practice targets (kWh/t liquid) and heat flag rules."""
    practice_sec_kwh_per_t: dict = field(default_factory=lambda: {"FG260": 600.0, "SG500-7": 625.0})
    long_hold_min: float = 15.0                 # heat-list FLAG (quality review), not the inbox trigger
    long_hold_purpose: str = "Heat-list flag: hold over 15 min (quality review of each heat)"
    high_sec_ratio: float = 1.05                # x practice target
    merged_sec_ratio: float = 1.6               # x melt benchmark: two cycles detected as one


@dataclass(frozen=True)
class PlantConfig:
    plant: PlantProfile = field(default_factory=PlantProfile)
    baseline: Practices = BASELINE
    urjalens: Practices = URJALENS
    conservative: Practices = CONSERVATIVE
    loads: Loads = field(default_factory=Loads)
    tariff: Tariff = field(default_factory=Tariff)
    scheduler: SchedulerParams = field(default_factory=SchedulerParams)
    carbon: Carbon = field(default_factory=Carbon)
    commercials: Commercials = field(default_factory=Commercials)
    solar: Solar = field(default_factory=Solar)
    fuel_switch: FuelSwitch = field(default_factory=FuelSwitch)
    water: Water = field(default_factory=Water)
    uncertainty: Uncertainty = field(default_factory=Uncertainty)
    twin: TwinConfig = field(default_factory=TwinConfig)
    heat_targets: HeatTargets = field(default_factory=HeatTargets)

    def with_tariff(self, **kw) -> "PlantConfig":
        """Replace tariff fields; ``<band>_multiplier`` changes that band's multiplier."""
        tariff = self.tariff
        bands = {k[:-len("_multiplier")]: kw.pop(k) for k in list(kw)
                 if k.endswith("_multiplier") and k[:-len("_multiplier")] in BAND_NAMES}
        if "energy_rs_per_kvah" in kw:
            kw["energy_rs_per_unit"] = kw.pop("energy_rs_per_kvah")
        if bands:
            # Only bands present in this tariff are changed (TN has no solar band).
            tariff = tariff.with_multipliers(**{k: v for k, v in bands.items()
                                                if tariff.multiplier_of(k) is not None})
        return replace(self, tariff=replace(tariff, **kw) if kw else tariff)


DEFAULT = PlantConfig()


def proposed_bands_config(cfg: PlantConfig = DEFAULT) -> PlantConfig:
    """Scenario: the proposed TN peak bands (not ordered) on an otherwise unchanged config."""
    return replace(cfg, tariff=replace(cfg.tariff, name=TN_HT_PROPOSED.name, bands=TN_HT_PROPOSED.bands,
                                       status=TN_HT_PROPOSED.status, note=TN_HT_PROPOSED.note))


def round1_config(cfg: PlantConfig = DEFAULT) -> PlantConfig:
    """The Round-1 reproduction config: illustrative kVAh tariff, 0.72 t/MWh grid EF and Round-1 furnace SEC."""
    return replace(cfg,
                   baseline=replace(cfg.baseline, furnace_sec_kwh_per_t=650),
                   urjalens=replace(cfg.urjalens, furnace_sec_kwh_per_t=615),
                   conservative=replace(cfg.conservative, furnace_sec_kwh_per_t=635),
                   tariff=ROUND1_TARIFF, commercials=ROUND1_COMMERCIALS,
                   scheduler=replace(cfg.scheduler, annual_plan="dp_hourly"),
                   carbon=replace(cfg.carbon, grid_ef_t_per_mwh=ROUND1_GRID_EF_T_PER_MWH,
                                  grid_ef_source="Round-1 value (CEA approx.)"))
