"""All plant, tariff, practice and commercial parameters: the single source of numbers.

Engines read from a ``PlantConfig``; nothing else hard-codes a plant number.
The ``ROUND1`` values are exactly those of ``prototype/urjalens_sim.py`` so the
annual model reproduces the Round-1 results. Twin-only parameters (stochastic
behaviour, adoption dates) live in ``TwinConfig``.

Values are illustrative of an HT industrial consumer in Tamil Nadu; state
tariffs vary. Each block notes its provenance.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace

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
    description: str = ("Grey/SG-iron foundry, twin-track 1.5 t induction furnace, "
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


@dataclass(frozen=True)
class Practices:
    """Operating practices; baseline vs with-UrjaLens (Round-1 values)."""
    furnace_sec_kwh_per_t: float         # liquid metal, incl. holding losses
    compressor_leak_share: float         # share of compressed air lost to leaks
    compressor_left_on_24h: bool
    cooling_kw: float
    cooling_runs_24h: bool
    cooling_after_run_h: float
    night_lighting_kw: float
    power_factor: float


BASELINE = Practices(
    furnace_sec_kwh_per_t=650, compressor_leak_share=0.30, compressor_left_on_24h=True,
    cooling_kw=30, cooling_runs_24h=True, cooling_after_run_h=0, night_lighting_kw=12,
    power_factor=0.95,
)
URJALENS = Practices(
    furnace_sec_kwh_per_t=615, compressor_leak_share=0.10, compressor_left_on_24h=False,
    cooling_kw=24, cooling_runs_24h=False, cooling_after_run_h=2, night_lighting_kw=5,
    power_factor=0.985,
)
CONSERVATIVE = Practices(              # roughly half the operational gains realised
    furnace_sec_kwh_per_t=635, compressor_leak_share=0.20, compressor_left_on_24h=False,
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


@dataclass(frozen=True)
class Tariff:
    """Illustrative HT industrial ToD tariff (kVAh billing)."""
    energy_rs_per_kvah: float = 7.50
    solar_window: tuple[int, int] = (9, 17)     # [start, end) hours
    solar_multiplier: float = 0.90
    peak_window: tuple[int, int] = (18, 22)
    peak_multiplier: float = 1.20
    normal_multiplier: float = 1.00
    demand_rs_per_kva_month: float = 600.0
    md_interval_min: int = 15                   # DISCOM maximum-demand integration


@dataclass(frozen=True)
class SchedulerParams:
    moulds_initial_stock_heats: float = 4       # carried over from previous evening
    mould_buffer_max_heats: float = 5           # floor space for ready moulds
    slot_minutes: int = 15


@dataclass(frozen=True)
class Carbon:
    grid_ef_t_per_mwh: float = 0.72             # CEA CO2 Baseline Database (approx.); configurable
    lpg_ladle_preheat_t_co2_per_day: float = 0.15
    # Precursors for CBAM embedded emissions (t CO2 per t of precursor); assumptions
    charge_mix: dict = field(default_factory=lambda: {
        # share of metallic charge, embedded t CO2/t
        "steel_scrap": (0.55, 0.0),
        "foundry_returns": (0.30, 0.0),
        "pig_iron": (0.13, 1.9),
        "ferroalloys": (0.02, 4.0),
    })
    cbam_product: str = "Cast-iron pipe fitting (malleable), CN 7307 19"
    cbam_cn_code: str = "7307 19"
    # CN headings of chapter 73 covered by CBAM (iron & steel, Annex I). Verify against
    # the current Annex I before relying on it.
    cbam_covered_73_headings: tuple[str, ...] = (
        "7301", "7302", "7303", "7304", "7305", "7306", "7307", "7308",
        "7309", "7310", "7311", "7318", "7326")


@dataclass(frozen=True)
class Commercials:
    kit_capex_rs: float = 150_000               # meter + 8 CT sensors + 4G gateway + install
    saas_rs_per_month: float = 6_000
    retrofit_capex_rs: float = 2_500_000        # APFC/harmonic filter, cooling VFD, leak repair, furnace lid
    zero_capex_share_of_savings: float = 0.30
    carbon_passport_rs_per_month: float = 2_000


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
    open_access_landed_rs_per_kwh: float = 6.40  # green energy open access, landed
    open_access_min_cd_kw: float = 100.0         # Green Energy Open Access Rules 2022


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
    furnace_sec_after: tuple[float, float, float] = (630, 615, 605)
    leak_share_after: tuple[float, float, float] = (0.20, 0.10, 0.08)
    cooling_kw_after: tuple[float, float, float] = (28, 24, 22)
    power_factor_after: tuple[float, float, float] = (0.96, 0.985, 0.99)
    solar_multiplier: tuple[float, float, float] = (0.97, 0.90, 0.80)
    peak_multiplier: tuple[float, float, float] = (1.05, 1.20, 1.25)
    adoption_factor: tuple[float, float, float] = (0.6, 0.9, 1.0)   # share of operational gains sustained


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
    hold_kw_range: tuple[float, float] = (120.0, 220.0)
    hold_median_min_baseline: float = 14.0
    hold_median_min_after: float = 7.0
    hold_sigma: float = 0.55                    # lognormal shape
    hold_max_min: float = 45.0
    tap_off_min_range: tuple[int, int] = (4, 8)
    slippage_compressor_nights: float = 0.10    # reporting period: share of nights left on
    lunch_break: tuple[str, str] = ("12:30", "13:00")
    minute_noise: float = 0.05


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

    def with_tariff(self, **kw) -> "PlantConfig":
        return replace(self, tariff=replace(self.tariff, **kw))


DEFAULT = PlantConfig()
