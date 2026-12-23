"""Pydantic v2 wire contract. Additive engine diagnostics are preserved."""
from datetime import datetime
from typing import Any, Literal, List
import math
from pydantic import BaseModel, ConfigDict, Field, RootModel, model_validator
from urjalens.config import ALL_COLUMNS

Provenance = Literal["simulated", "measured", "modelled", "assumption"]
ActionStatus = Literal["open", "assigned", "done", "dismissed"]


class Contract(BaseModel):
    model_config = ConfigDict(extra="allow")


class Numeric(Contract):
    provenance: Provenance


class Kpi(Numeric):
    id: str
    label: str
    value: float | None
    unit: str
    display: str
    delta_label: str
    delta_good: bool | None
    context: str


class Evidence(Contract):
    start: str
    end: str
    channel: str
    kwh: float | None
    detail: str


class Finding(Numeric):
    id: str
    detective: str
    severity: Literal["critical", "warning", "info"]
    title: str
    body: str
    key: str
    params: dict[str, Any]
    root_cause: str
    channel: str
    rs_per_month: float
    kwh_per_month: float
    confidence: float
    owner_role: str
    evidence: list[Evidence]
    status: ActionStatus
    assignee: str | None
    kind: Literal["opportunity", "risk", "question"] = "opportunity"
    to_confirm_rs: float = 0.0   # questions only: that day's amount, in no total until the plant confirms it


class Band(Numeric):
    start: str
    end: str
    band: Literal["peak", "night", "solar", "normal"]
    multiplier: float
    label: str | None = None


SeriesPoint = dict[str, str | int | float | None]


class Load(Numeric):
    resolution: Literal["15min"]
    points: list[SeriesPoint]
    plan: list[SeriesPoint]
    bands: list[Band]
    contract_demand_kw: float


class Overview(Contract):
    now: str
    date: str
    kpis: list[Kpi]
    load: Load
    annotations: list[dict[str, Any]]
    heats_today: Numeric
    actions: list[Finding]
    machine_health: list[dict[str, Any]]
    schedule: Numeric
    passport: Numeric


class Health(Numeric):
    status: Literal["ok"]
    version: str
    data_start: str
    data_end: str
    now: str
    readings_rows: int
    dataset: Literal["twin-v1"]
    clock: dict[str, Any]
    data_revision: str
    public_demo: bool
    heat_log_mode: Literal["preview", "commit"]


class Plant(Numeric):
    name: str
    city: str
    state: str
    description: str
    timezone: str
    channels: list[dict[str, Any]]
    tariff: Numeric
    contract_demand_kva: float
    shift: Numeric
    languages: list[str]
    furnace: Numeric
    casting_yield: float


class Timeseries(Numeric):
    resolution: str
    columns: list[str]
    points: list[SeriesPoint]


class Heats(Numeric):
    heats: list[dict[str, Any]]
    by_grade: list[dict[str, Any]]
    by_shift: list[dict[str, Any]]
    trend: list[dict[str, Any]]
    detection: Numeric


class HeatDetail(Numeric):
    heat: dict[str, Any]
    trace: list[SeriesPoint]
    phases: list[dict[str, str]]
    benchmark_sec_kwh_per_t: float | None
    waste_kwh: float | None
    waste_rs: float | None


class Actions(Numeric):
    actions: list[Finding]
    totals: Numeric


class ScheduleResult(Numeric):
    status: str
    slot_minutes: int
    starts: list[str]
    power_supply: list[int]
    cost_rs: float | None
    baseline_starts: list[str]
    baseline_cost_rs: float | None
    saving_rs: float | None
    heats_moved_out_of_peak: int
    binding_constraints: list[str]
    solve_ms: float


class Schedule(Numeric):
    plan_id: str
    day: str
    rolled_from: str | None = None
    inputs: Numeric
    heat_cycle: Numeric
    reference: Numeric
    result: ScheduleResult
    baseline_slots: list[dict[str, Any]]
    optimised_slots: list[dict[str, Any]]
    load: list[SeriesPoint]
    bands: list[Band]
    annual_saving_rs: float | None


class MissingWeightHeat(Contract):
    date: str
    heat_id: str
    heat_no: int | None
    heat_no_source: Literal["heat_log", "detected_order"]
    start: str
    start_time: str
    end: str
    log_flag: Literal["missing_log", "implausible_tonnage"]
    prompt_example: str


class UncountedDay(Numeric):
    date: str
    day_label: str
    short_date: str
    phase: str | None
    code: str
    check: Literal["meter", "heat-data"]
    reason: str
    unresolved_minutes: int
    missing_weight_count: int
    heats_detected: int
    heats_matched: int
    heats_logged: int | None = None
    can_count_with_weights: bool
    needs_reconciliation: bool = False
    reconciliation_reasons: list[str] = Field(default_factory=list)
    suspect_heats: list[dict[str, Any]] = Field(default_factory=list)
    missing_heats: list[MissingWeightHeat]
    prompt: str | None


class PaybackScenarioCase(Numeric):
    key: Literal["full_adoption", "half_gross_saving", "without_furnace_sec_assumption"]
    label: str
    realisation_share: float | None
    furnace_sec_after_kwh_per_t_liquid: float
    gross_saving_rs_yr: float
    saas_rs_yr: float
    net_saving_after_saas_rs_yr: float
    payback_months_all_in: float | None
    payback_months_savings_bundle: float | None


class PaybackScenarios(Numeric):
    base_case_formula: str
    saas_rs_per_month: float
    saas_rs_per_year: float
    capex_cases: dict[str, Any]
    inputs: dict[str, Any]
    cases: list[PaybackScenarioCase]


class MV(Numeric):
    status: Literal["ok", "insufficient_data"]
    excluded_days: list[dict[str, Any]]
    uncounted_days: list[UncountedDay] = Field(default_factory=list)
    model: Numeric | None
    baseline_period: dict[str, Any]
    reporting_period: dict[str, Any]
    verified: dict[str, Any]
    series: list[dict[str, Any]]
    scatter: list[dict[str, Any]]
    by_measure: list[dict[str, Any]]
    zero_capex: Numeric
    real_data: Numeric


class CarbonPassport(Numeric):
    product: str
    cn_code: str
    cbam_covered: bool
    installation: str
    period_start: str
    period_end: str
    good_t: float
    electricity_kwh_per_t: float | None
    direct_t_co2_per_t: float | None
    precursor_t_co2_per_t: float | None
    cbam_embedded_t_co2_per_t: float | None
    indirect_t_co2_per_t: float | None
    total_t_co2_per_t: float | None
    grid_ef_t_per_mwh: float | None
    method: str | None
    data_quality: dict[str, Any]
    notes: list[str]
    heats: list[dict[str, Any]]
    monthly: list[dict[str, Any]]
    cbam: dict[str, Any]
    buyer_scope3_t_co2_per_t: float | None


class Renewables(Numeric):
    solar: Numeric
    selected: Numeric | None
    day_profile: list[SeriesPoint]
    schedule_with_solar: dict[str, Any]
    open_access: Numeric
    fuel_switch: Numeric
    water: Numeric


class Impact(Numeric):
    scenarios: list[dict[str, Any]]
    ladder: list[dict[str, Any]]
    round1: dict[str, Any]
    monte_carlo: Numeric
    tornado: list[dict[str, Any]]
    scale: Numeric
    payback_scenarios: PaybackScenarios | None = None
    largest_measure: dict[str, Any] | None = None
    furnace_physics: dict[str, Any] | None = None


class Product(Numeric):
    key: Literal["sg_fitting", "grey_fitting"]
    product: str
    cn_code: str
    grade: str
    cbam_covered: bool


class Validation(Contract):
    real_data: Numeric
    heat_detection: Numeric
    detectives: Numeric
    scheduler: Numeric
    round1_reproduced: bool
    tests: dict[str, Any] | None
    assumptions: list[dict[str, Any]]


class RequestBody(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ActionUpdate(RequestBody):
    status: ActionStatus
    assignee: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=2000)


class ScheduleRequest(RequestBody):
    n_heats: int | None = Field(default=None, ge=1, le=16)
    buffer_max: float | None = Field(default=None, ge=0, le=32)
    mould_stock0: float | None = Field(default=None, ge=0, le=32)
    contract_demand_kva: float | None = Field(default=None, gt=0, le=10000)
    solar_kwp: float | None = Field(default=None, ge=0, le=5000)
    power_supplies: int | None = Field(default=None, ge=1, le=4)
    peak_multiplier: float | None = Field(default=None, gt=0, le=5)
    solar_multiplier: float | None = Field(default=None, gt=0, le=5)
    night_multiplier: float | None = Field(default=None, gt=0, le=5)


class PlanApproval(RequestBody):
    plan_id: str = Field(min_length=1, max_length=64, pattern=r"^[0-9a-f]+$")
    approved_by: str | None = Field(default=None, max_length=120)


class RenewablesRequest(RequestBody):
    kwp: float | None = Field(default=None, ge=0)
    # None: use the selected rooftop system's self-consumed share of plant electricity.
    solar_share: float | None = Field(default=None, ge=0, le=1)


class Reading(RootModel[dict[str, Any]]):
    @model_validator(mode="after")
    def valid(self):
        import pandas as pd
        row = self.root
        if "ts" not in row or len(row) < 2:
            raise ValueError("Each row needs ts and at least one channel")
        if set(row) - {"ts", *ALL_COLUMNS}:
            raise ValueError("Unknown channel")
        try:
            ts = pd.Timestamp(row["ts"])
        except (ValueError, TypeError) as exc:
            raise ValueError("Invalid timestamp") from exc
        if pd.isna(ts) or ts.tzinfo is None or ts != ts.floor("min"):
            raise ValueError("ts must be timezone-aware and aligned to a minute")
        for key, value in row.items():
            if key != "ts" and (isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 5000):
                raise ValueError("Channel values must be finite numbers between 0 and 5000")
        return self


class IngestRequest(RequestBody):
    gateway_id: str = Field(min_length=1, max_length=120)
    readings: list[Reading] = Field(min_length=1, max_length=2000)


class IngestResponse(Numeric):
    accepted: int
    rejected: int
    latest_ts: str | None


class Simulate(RequestBody):
    phone: str = Field(min_length=1, max_length=64)
    text: str | None = Field(default=None, max_length=4096)
    button_id: str | None = Field(default=None, max_length=256)
    lang: Literal["ta", "en", "hi", "kn", "te"] | None = None


class BotMessage(Contract):
    id: str
    direction: Literal["in", "out"]
    ts: str
    lang: str
    text: str
    buttons: List[dict[str, str]] | None = None
    list: dict[str, Any] | None = None
    voice_note: dict[str, Any] | None = None


class BotReply(Contract):
    replies: list[BotMessage]
    lang: str


class Messages(Contract):
    messages: list[BotMessage]
