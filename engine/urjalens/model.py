"""Domain types and DataFrame schemas shared by every engine, the API and the UI.

DataFrame conventions
---------------------
* ``readings``: wide, 1-minute, tz-aware ``Asia/Kolkata`` DatetimeIndex named
  ``ts`` (left-labelled: value = mean kW over [ts, ts+1min)), columns
  ``config.ALL_COLUMNS`` (kW per channel, plus ``incomer_kw`` and ``incomer_kvar``).
* ``heat_log``: what operators log: columns ``HEAT_LOG_COLUMNS``.
* ``heats``: detected (and optionally matched) heats: columns ``HEAT_COLUMNS``.
* ``daily``: one row per calendar day: columns ``DAILY_COLUMNS``.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal

Provenance = Literal["simulated", "measured", "modelled", "assumption"]
Severity = Literal["critical", "warning", "info"]
ActionStatus = Literal["open", "assigned", "done", "dismissed"]
Phase = Literal["baseline", "adoption", "reporting"]

HEAT_LOG_COLUMNS = ("heat_no", "date", "grade", "tonnes_tapped", "logged_at")

HEAT_COLUMNS = (
    "heat_id",        # str, "YYYYMMDD-NN"
    "start",          # Timestamp, power-on
    "melt_end",       # Timestamp, end of full-power melting
    "end",            # Timestamp, power-off (tap)
    "kwh",            # total kWh of the heat
    "kwh_melt",
    "kwh_hold",
    "hold_min",       # minutes in holding state
    "peak_kw",
    # added by match_heat_log (NaN when unmatched)
    "heat_no",
    "grade",
    "tonnes",
    "sec_kwh_per_t",  # kWh per tonne of liquid metal tapped
)

DAILY_COLUMNS = (
    "date",               # datetime.date
    "phase",              # Phase
    "production_day",     # bool
    "heats",              # int
    "liquid_t",           # tonnes tapped
    "good_t",             # liquid_t * casting_yield
    "kwh",                # incomer kWh
    "kvah",
    "kwh_furnace",
    "cost_rs",            # energy charge incl. ToD and kVAh (demand charge excluded)
    "peak_share",         # share of kWh in the ToD peak window
    "max_demand_kva",     # highest 15-min average kVA of the day
    "power_factor",       # kWh / kVAh for the day
    "sec_kwh_per_t_good", # kwh / good_t (NaN on non-production days)
    "coverage",           # share of the day's minutes with incomer data (0..1)
    "heat_kwh",           # kWh of the day's detected heats (vs kwh_furnace: gaps inside heats)
    "heats_matched",      # detected heats with a plausible logged tonnage
    "heats_logged",       # heats in the operator log that day (0 when no log was supplied)
    "production_source",  # "calendar+heat_log+detected_heats" etc.: which sources mark production
)


@dataclass
class Evidence:
    start: str                  # ISO timestamp
    end: str
    channel: str
    kwh: float | None = None
    detail: str = ""
    heat_id: str | None = None  # the heat this interval belongs to (holding evidence)
    meta: dict = field(default_factory=dict)   # e.g. that heat's own SEC vs its grade practice target


@dataclass
class Finding:
    """One waste-detective result. ``title``/``body`` are English; ``key``+``params``
    let the WhatsApp bot render the same finding in other languages."""
    id: str                         # stable: f"{detective}:{root_cause}:{date}"
    detective: str                  # off_shift_idle | compressor_leak | cooling_after_run | ...
    severity: Severity
    title: str
    body: str
    key: str                        # i18n template key
    params: dict = field(default_factory=dict)
    root_cause: str = ""            # de-duplication key, e.g. "compressor_night"
    channel: str = ""
    rs_per_month: float = 0.0
    kwh_per_month: float = 0.0
    confidence: float = 0.8         # 0..1
    owner_role: str = "maintenance" # maintenance | production | electrical | management
    evidence: list[Evidence] = field(default_factory=list)
    status: ActionStatus = "open"
    provenance: Provenance = "simulated"
    # "opportunity" (avoidable cost) or "risk" (a possible future charge, e.g. a
    # demand spike that already set this month's MD). Risks are never summed
    # into open-opportunity totals.
    # "question" (heats in peak hours): the meter cannot say whether it was avoidable, so
    # rs_per_month stays 0 and the amount to confirm is carried here only.
    kind: str = "opportunity"
    to_confirm_rs: float = 0.0

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class ScheduleResult:
    status: str                     # "optimal" | "infeasible" | "time_limit" | ...
    slot_minutes: int
    starts: list[str]               # ISO timestamps of heat starts (sorted)
    power_supply: list[int]         # PS index per heat
    cost_rs: float
    baseline_starts: list[str]
    baseline_cost_rs: float
    saving_rs: float
    heats_moved_out_of_peak: int
    binding_constraints: list[str]
    solve_ms: float
    provenance: Provenance = "modelled"
    # Reference ("Before") plan: tariff-blind, feasible, nearest the usual start hours.
    reference_feasible: bool = False
    reference_status: str = ""
    reference_violations: list[str] = field(default_factory=list)
    # The raw configured start hours mapped to slots, and why they are not a valid plan.
    configured_starts: list[str] = field(default_factory=list)
    configured_violations: list[str] = field(default_factory=list)
    heat_slots: int = 0
    peak_furnace_kwh: dict = field(default_factory=dict)
    # Plain explanation of the saving: starts moved, furnace kWh moved by band and
    # the napkin arithmetic (kWh moved x Rs/kWh x band premium).
    explanation: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class CarbonPassport:
    product: str
    cn_code: str
    cbam_covered: bool
    installation: str
    period_start: str
    period_end: str
    good_t: float
    electricity_kwh_per_t: float
    direct_t_co2_per_t: float           # Scope 1 (site), CBAM "direct"
    precursor_t_co2_per_t: float        # CBAM precursors only (pig iron)
    cbam_embedded_t_co2_per_t: float    # direct + precursor (what CBAM counts for iron & steel)
    indirect_t_co2_per_t: float         # Scope 2 electricity (reported for buyers' Scope 3)
    total_t_co2_per_t: float            # direct + precursor + other upstream + indirect
    grid_ef_t_per_mwh: float
    method: str
    data_quality: dict
    notes: list[str]
    provenance: Provenance = "simulated"
    other_upstream_t_co2_per_t: float = 0.0   # non-CBAM charge inputs (FeSi/FeSiMg); in total only
    product_key: str = ""
    grade: str = ""
    title: str = "Illustrative supplier emissions worksheet"
    coverage: dict = field(default_factory=dict)
    grid_ef_source: str = ""
    # R2: CN note, the grade's assumed charge mix and pig-iron lever, the CBAM
    # default-vs-actual reference, the direct-emission inventory and the pin.
    cn_note: str = ""
    charge_mix: dict = field(default_factory=dict)
    pig_iron_lever: dict = field(default_factory=dict)
    default_comparison: dict = field(default_factory=dict)
    direct_inventory: list = field(default_factory=list)
    data_revision: str | None = None
    passport_id: str = ""

    def to_dict(self) -> dict:
        return asdict(self)
