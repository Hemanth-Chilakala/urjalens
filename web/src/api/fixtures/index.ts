import type * as T from "../types";
const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
export const ts = (h: number, d = day) =>
  `${d}T${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}:00+05:30`;
const pastDate = (i: number) =>
  new Date(new Date(`${day}T12:00:00Z`).getTime() - (119 - i) * 86400000)
    .toISOString()
    .slice(0, 10);
const addDays = (d: string, n: number) =>
  new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86400000)
    .toISOString()
    .slice(0, 10);
// Production runs Monday to Saturday; Sunday is a non-production day.
const isSunday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0;
const nextProductionDay = (d: string) => (isSunday(d) ? addDays(d, 1) : d);
const bands: T.Band[] = [
  { start: ts(9), end: ts(17), band: "solar", multiplier: 0.9 },
  { start: ts(18), end: ts(22), band: "peak", multiplier: 1.2 },
];
const optimised = Array.from({ length: 12 }, (_, i) => ts(6 + i));
const baseline = Array.from({ length: 12 }, (_, i) =>
  ts(i < 8 ? 8 + i : 18 + i - 8),
);
export const plant: T.Plant = {
  name: "Sri Murugan Castings",
  city: "Coimbatore",
  state: "Tamil Nadu",
  description: "Induction melting · Grey & SG iron",
  timezone: "Asia/Kolkata",
  channels: [
    { id: "furnace", label: "Induction furnace", rated_kw: 1200 },
    { id: "compressor", label: "Screw compressor", rated_kw: 75 },
    { id: "cooling", label: "Cooling tower", rated_kw: 45 },
  ],
  tariff: {
    energy_rs_per_kvah: 7.5,
    demand_rs_per_kva_month: 550,
    bands: [
      { band: "solar", start_hour: 9, end_hour: 17, multiplier: 0.9 },
      { band: "peak", start_hour: 18, end_hour: 22, multiplier: 1.2 },
    ],
  },
  contract_demand_kva: 1900,
  shift: { start_hour: 6, end_hour: 22 },
  languages: ["ta", "en", "hi", "kn", "te"],
  furnace: { power_kw: 1200, power_supplies: 1, tonnes_per_heat: 1.5 },
  casting_yield: 0.78,
};
let findings: T.Finding[] = [
  {
    id: "compressor-night",
    detective: "off_shift_idle",
    severity: "critical",
    title: "Compressor running with no production",
    body: "25 kW overnight load. Switch off after the shift and check the isolation valve.",
    key: "off_shift_idle",
    params: {
      basis:
        "Measured twin channel power integrated over 00:00–06:00, annualised over 26 production nights/month at the applicable ToD rate.",
    },
    root_cause: "compressor_night",
    channel: "compressor",
    rs_per_month: 29250,
    kwh_per_month: 3900,
    confidence: 0.98,
    owner_role: "maintenance",
    evidence: [
      {
        start: ts(0),
        end: ts(6),
        channel: "compressor",
        kwh: 150,
        detail: "Constant 25 kW draw with furnace power at zero.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
  {
    id: "hold-h7",
    detective: "excess_hold",
    severity: "warning",
    title: "Heat H7 held too long before tapping",
    body: "Mould readiness delayed the tap. Coordinate the next mould before the melt ends.",
    key: "excess_hold",
    params: {
      basis:
        "Holding energy above the grade benchmark, summed over matched heats. Not additive with whole-facility verified savings.",
    },
    root_cause: "mould_delay",
    channel: "furnace",
    rs_per_month: 18720,
    kwh_per_month: 2496,
    confidence: 0.94,
    owner_role: "production",
    evidence: [
      {
        start: ts(12.7),
        end: ts(13),
        channel: "furnace",
        kwh: 96,
        detail: "18-minute hold at 320 kW.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
  {
    id: "cooling-after",
    detective: "cooling_after_run",
    severity: "warning",
    title: "Cooling pump continues after safe cooldown",
    body: "Check the interlock bypass. Keep the required safety after-run before shutdown.",
    key: "cooling_after_run",
    params: {
      basis:
        "Pump channel energy after the required cooldown; excludes necessary furnace-coil protection.",
    },
    root_cause: "interlock",
    channel: "cooling",
    rs_per_month: 17550,
    kwh_per_month: 2340,
    confidence: 0.91,
    owner_role: "electrical",
    evidence: [
      {
        start: ts(18.5),
        end: ts(22),
        channel: "cooling",
        kwh: 157.5,
        detail: "45 kW after the last heat, beyond the safe after-run.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
];
const load = Array.from({ length: 96 }, (_, i) => {
  const h = i / 4;
  const base = h < 6 || h >= 22 ? 44 : 320 + Math.sin(h) * 15;
  const f = h >= 6 && h < 18 ? (i % 4 === 3 ? 240 : 1150) : 0;
  return {
    ts: ts(h),
    incomer_kw: Math.round(base + f),
    furnace_kw: f,
    other_kw: Math.round(base),
    plan_kw: Math.round(base + f),
    base_kw: Math.round(base),
    furnace_baseline_kw: (h >= 8 && h < 16) || (h >= 18 && h < 22) ? 1150 : 0,
    furnace_optimised_kw: f,
    pv_kw: Math.max(0, 180 * Math.sin(((h - 6) / 12) * Math.PI)),
    load_kw: Math.round(base + f),
  };
});
export function overview(): T.Overview {
  const now = new Date().toISOString();
  return {
    now,
    date: day,
    kpis: [
      {
        id: "sec",
        label: "Energy per tonne good castings",
        value: 1402,
        display: "1,402",
        unit: "kWh/t",
        delta_label: "8.8% better",
        delta_good: true,
        context:
          "Last 7 full production days. Baseline-phase mean 1,538 kWh/t.",
        provenance: "simulated",
      },
      {
        id: "savings_month",
        label: "Verified savings, last 30 days",
        value: 2.925,
        display: "2.9",
        unit: "₹ lakh",
        delta_label: "±8% at 90% confidence",
        delta_good: null,
        context: `IPMVP Option C on 29 reporting days to ${addDays(day, -1)}; today excluded.`,
        provenance: "simulated",
      },
      {
        id: "peak_share",
        label: "Peak energy share",
        value: 9.0,
        display: "9.0",
        unit: "%",
        delta_label: "16.0 pp lower",
        delta_good: true,
        context: "Last 7 days; baseline 25.0%",
        provenance: "simulated",
      },
      {
        id: "carbon",
        label: "Carbon intensity",
        value: 1.589,
        display: "1.589",
        unit: "tCO₂/t",
        delta_label: "was 1.687",
        delta_good: true,
        context:
          "Last 30 days: CBAM embedded 0.580 + electricity (indirect) 1.009.",
        provenance: "simulated",
      },
      {
        id: "pf",
        label: "Power factor",
        value: 0.982,
        display: "0.982",
        unit: "",
        delta_label: "was 0.947",
        delta_good: true,
        context: "Energy-weighted billing PF, last 7 days.",
        provenance: "simulated",
      },
    ],
    load: {
      resolution: "15min",
      points: load
        .filter((p) => new Date(p.ts) <= new Date(now))
        .map((p) => ({
          ts: p.ts,
          incomer_kw: p.incomer_kw,
          furnace_kw: p.furnace_kw,
          other_kw: p.other_kw,
        })),
      plan: load
        .filter((p) => new Date(p.ts) > new Date(now))
        .map((p) => ({ ts: p.ts, plan_kw: p.plan_kw })),
      bands,
      contract_demand_kw: 1865.8,
      provenance: "simulated",
    },
    // Deliberately unsorted with repeats, as the pre-dedupe API sent them.
    annotations: [
      {
        ts: ts(10.25),
        label: "15-min demand reached 1,821 kVA",
        kind: "waste",
      },
      { ts: ts(12.7), label: "Furnace holding reached 18 min", kind: "heat" },
      { ts: ts(13.9), label: "Furnace holding reached 18 min", kind: "heat" },
      {
        ts: ts(0),
        label: "Compressor ran 00:00–04:32 without production",
        kind: "waste",
      },
      {
        ts: ts(6.5),
        label: "Air leaks use about 30% of compressor output",
        kind: "waste",
      },
      {
        ts: ts(15),
        label: "Air leaks use about 30% of compressor output",
        kind: "waste",
      },
      { ts: ts(16.5), label: "Cooling pump after-run 45 min", kind: "waste" },
    ],
    heats_today: {
      done: Math.floor(
        Math.max(0, Math.min(12, new Date().getUTCHours() + 5.5 - 6)),
      ),
      planned: 12,
      in_peak: 0,
    },
    actions: findings.slice(0, 3),
    machine_health: [
      [
        "furnace",
        "Induction furnace",
        "ok",
        "Melt 1,148/1,200 kW; same-grade SEC trend −2.1%",
      ],
      [
        "sand_plant",
        "Sand plant & moulding",
        "ok",
        "109.8 kW vs 109.8; 0 unusual weekly-profile min",
      ],
      [
        "fettling",
        "Fettling & shot blast",
        "ok",
        "60.0 kW vs 59.9; 0 unusual weekly-profile min",
      ],
      [
        "dust_collector",
        "Dust collector",
        "warning",
        "Fan power +11% vs 4-week normal; check filter bags",
      ],
      [
        "compressor",
        "Air compressor",
        "warning",
        "No-demand duty 47% vs 21%; 3.0 cycles/h; check leaks",
      ],
      [
        "cooling",
        "Cooling tower & pumps",
        "warning",
        "Pump 19.4 h; furnace 12.5 h; excess 0.9 h",
      ],
      [
        "lighting",
        "Lighting & fans",
        "ok",
        "24.4 kW vs 24.1; 0 unusual weekly-profile min",
      ],
      [
        "office",
        "Office & misc",
        "ok",
        "10.0 kW vs 10.0; 0 unusual weekly-profile min",
      ],
      [
        "incomer",
        "Incomer / APFC",
        "ok",
        "PF 0.982 vs 0.980; normalised kvar step 108",
      ],
    ].map(([channel, label, status, note]) => ({
      channel,
      label,
      status: status as "ok" | "warning",
      note,
    })),
    schedule: {
      baseline,
      optimised,
      saving_rs_day: 7900,
      heats_moved_out_of_peak: 4,
      heat_minutes: 60,
      day: nextProductionDay(day),
      is_today: !isSunday(day),
    },
    passport: {
      actual_t_co2_per_t: 1.589,
      cbam_embedded_t_co2_per_t: 0.58,
      indirect_t_co2_per_t: 1.009,
      status_label: "Reporting period ready",
      provenance: "simulated",
    },
  };
}
export const heats: T.Heats = {
  // Seven full days of 12 heats plus three today: 87, newest last.
  heats: Array.from({ length: 87 }, (_, i) => {
    const n = i % 12;
    const fixtureDay = pastDate(112 + Math.floor(i / 12));
    const flag =
      i % 29 === 11
        ? "possible_merged"
        : i % 23 === 5
          ? "missing_log"
          : i === 52
            ? "implausible_tonnage"
            : null;
    const tonnes =
      flag === "missing_log"
        ? null
        : flag === "implausible_tonnage"
          ? 2.6
          : 1.5;
    const hold = n === 6 ? 18 : 8;
    const power = n % 2 ? 1180 : 1150;
    const kwhMelt = (power * (46 + 2.3)) / 60;
    const kwhHold = (hold * 320) / 60;
    const kwh = kwhMelt + kwhHold + (3 * 80) / 60;
    const startHour = 6 + n + (n > 6 ? 10 / 60 : 0);
    return {
      heat_id: `heat-${i + 1}`,
      heat_no: n + 1,
      start: ts(startHour, fixtureDay),
      melt_end: ts(startHour + 49 / 60, fixtureDay),
      end: ts(startHour + (52 + hold) / 60, fixtureDay),
      kwh,
      kwh_melt: kwhMelt,
      kwh_hold: kwhHold,
      hold_min: hold,
      peak_kw: power,
      grade: flag === "missing_log" ? null : n % 2 ? "SG iron" : "Grey iron",
      tonnes,
      sec_kwh_per_t: tonnes == null ? null : kwh / tonnes,
      in_peak: startHour + (52 + hold) / 60 > 18,
      shift: n < 8 ? "A" : "B",
      flag,
    };
  }),
  by_grade: [
    {
      grade: "Grey iron",
      heats: 18,
      mean_sec_kwh_per_t: 667,
      target_sec_kwh_per_t: 650,
    },
    {
      grade: "SG iron",
      heats: 18,
      mean_sec_kwh_per_t: 680,
      target_sec_kwh_per_t: 670,
    },
  ],
  by_shift: [
    { shift: "A", heats: 24, mean_sec_kwh_per_t: 675, mean_hold_min: 9 },
    { shift: "B", heats: 12, mean_sec_kwh_per_t: 669, mean_hold_min: 8 },
  ],
  trend: Array.from({ length: 120 }, (_, i) => ({
    date: pastDate(i),
    mean_sec_kwh_per_t:
      (i < 60 ? 760 : i < 90 ? 760 - (i - 60) * 3 : 670) +
      Math.sin(i * 1.7) * 18,
    mean_hold_min: i < 60 ? 17 : 8,
    heats: 12,
  })),
  detection: {
    precision: 0.986,
    recall: 0.978,
    median_abs_kwh_err_pct: 0.018,
    provenance: "simulated",
  },
  provenance: "simulated",
};
// Derive summaries from the same heats shown in the table and drill-down.
heats.by_grade = heats.by_grade.map((row) => {
  const matching = heats.heats.filter((h) => h.grade === row.grade);
  return {
    ...row,
    heats: matching.length,
    mean_sec_kwh_per_t:
      matching.reduce((s, h) => s + (h.sec_kwh_per_t ?? 0), 0) /
      matching.length,
  };
});
heats.by_shift = heats.by_shift.map((row) => {
  const matching = heats.heats.filter((h) => h.shift === row.shift);
  const withSec = matching.filter((h) => h.sec_kwh_per_t != null);
  return {
    ...row,
    heats: matching.length,
    mean_sec_kwh_per_t:
      withSec.reduce((s, h) => s + (h.sec_kwh_per_t ?? 0), 0) / withSec.length,
    mean_hold_min:
      matching.reduce((s, h) => s + (h.hold_min ?? 0), 0) / matching.length,
  };
});
export function heatDetail(id: string): T.HeatDetail {
  const heat = heats.heats.find((h) => h.heat_id === id) ?? heats.heats[0];
  const start = new Date(heat.start).getTime();
  const at = (m: number) => new Date(start + m * 60000).toISOString();
  const minutes = Math.round((new Date(heat.end).getTime() - start) / 60000);
  const holdEnd = minutes - 3;
  const power = heat.peak_kw ?? 1150;
  const waste = (Math.max(0, (heat.hold_min ?? 0) - 5) * 320) / 60;
  return {
    heat,
    trace: Array.from({ length: minutes + 1 }, (_, m) => ({
      ts: at(m),
      furnace_kw:
        m === minutes
          ? 0
          : m < 3
            ? power * [0.5, 0.8, 1][m]
            : m < 49
              ? power
              : m < holdEnd
                ? 320
                : 80,
    })),
    phases: [
      { name: "ramp", start: at(0), end: at(3) },
      { name: "melt", start: at(3), end: at(49) },
      { name: "hold", start: at(49), end: at(holdEnd) },
      { name: "tap", start: at(holdEnd), end: at(minutes) },
    ],
    benchmark_sec_kwh_per_t: heat.grade === "SG iron" ? 670 : 650,
    waste_kwh: waste,
    waste_rs: waste * 7.5,
    provenance: "simulated",
  };
}
export function actions(): T.Actions {
  return {
    actions: findings,
    totals: {
      open_rs_per_month: findings
        .filter((f) => ["open", "assigned"].includes(f.status))
        .reduce((s, f) => s + f.rs_per_month, 0),
      done_rs_per_month: findings
        .filter((f) => f.status === "done")
        .reduce((s, f) => s + f.rs_per_month, 0),
      count_by_severity: {
        critical: findings.filter((f) => f.severity === "critical").length,
        warning: findings.filter((f) => f.severity === "warning").length,
        info: 0,
      },
    },
    provenance: "simulated",
  };
}
export function schedule(p: T.OptimiseRequest = {}): T.Schedule {
  // "Tomorrow" rolls forward over a Sunday, as the API does.
  const requested = addDays(day, 1);
  const planDay = nextProductionDay(requested);
  const n = p.n_heats ?? 12;
  const starts = Array.from({ length: n }, (_, i) => ts(6 + i, planDay));
  const before = Array.from({ length: n }, (_, i) =>
    ts(i < n - 4 ? 8 + i : 18 + i - (n - 4), planDay),
  );
  const solar = p.solar_kwp ?? 0;
  const saving = Math.round(
    (7900 * ((p.peak_multiplier ?? 1.2) - 0.9)) / 0.3 + solar * 2,
  );
  const feasible =
    (p.contract_demand_kva ?? 1900) >= 1600 && (p.buffer_max ?? 3) >= 1;
  return {
    day: planDay,
    rolled_from: planDay === requested ? null : requested,
    inputs: {
      n_heats: n,
      heat_minutes: 60,
      slot_minutes: 15,
      buffer_max: p.buffer_max ?? 3,
      mould_stock0: p.mould_stock0 ?? 2,
      contract_demand_kva: p.contract_demand_kva ?? 1900,
      solar_kwp: solar,
      power_supplies: 1,
    },
    result: {
      status: feasible ? "optimal" : "infeasible",
      slot_minutes: 15,
      starts: feasible ? starts : [],
      power_supply: starts.map(() => 0),
      cost_rs: feasible ? 112000 - saving : null,
      baseline_starts: before,
      baseline_cost_rs: 112000,
      saving_rs: feasible ? saving : null,
      heats_moved_out_of_peak: feasible ? Math.min(4, 18 - 6 - (n - 4)) : 0,
      binding_constraints: [
        "One power supply: no overlapping melts",
        "Mould availability and buffer capacity",
        "Production completes within 06:00–22:00",
      ],
      solve_ms: 19,
      provenance: "modelled",
    },
    baseline_slots: before.map((start) => ({
      start,
      end: new Date(new Date(start).getTime() + 3600000).toISOString(),
      band: new Date(start).getUTCHours() >= 12.5 ? "peak" : "normal",
    })),
    optimised_slots: feasible
      ? starts.map((start) => ({
          start,
          end: new Date(new Date(start).getTime() + 3600000).toISOString(),
          band: "normal",
          ps: 0,
        }))
      : [],
    load: load.map((row) => {
      const h =
        Number(row.ts.slice(11, 13)) + Number(row.ts.slice(14, 16)) / 60;
      return {
        ...row,
        furnace_optimised_kw: feasible && h >= 6 && h < 6 + n ? 1150 : 0,
        pv_kw: Math.max(0, solar * 0.85 * Math.sin(((h - 6) / 12) * Math.PI)),
      };
    }),
    bands: [
      {
        start: ts(9, planDay),
        end: ts(17, planDay),
        band: "solar",
        multiplier: 0.9,
      },
      {
        start: ts(18, planDay),
        end: ts(22, planDay),
        band: "peak",
        multiplier: 1.2,
      },
    ],
    annual_saving_rs: feasible ? saving * 300 : null,
    provenance: "modelled",
  };
}
let cum = 0;
const mvSeries: T.MV["series"] = Array.from({ length: 120 }, (_, i) => {
  const base = 18200 + Math.sin(i * 1.2) * 1700;
  const phase = i < 60 ? "baseline" : i < 90 ? "adoption" : "reporting";
  const saving =
    phase === "reporting"
      ? 1300
      : phase === "adoption"
        ? ((i - 60) / 30) * 1300
        : 0;
  if (phase === "reporting") cum += saving;
  return {
    date: pastDate(i),
    phase,
    baseline: base,
    actual: base - saving,
    saving,
    cum_saving: cum,
    cum_lo: cum * 0.92,
    cum_hi: cum * 1.08,
  };
});
export const mv: T.MV = {
  model: {
    features: ["liquid_t", "SG_share", "production_day"],
    coef: { liquid_t: 980, SG_share: 420, production_day: 900 },
    intercept: 650,
    n: 60,
    r2: 0.962,
    adj_r2: 0.96,
    cv_rmse: 0.063,
    nmbe: 0.004,
    rho: 0.16,
    n_effective: 43.4,
    ashrae: {
      cv_rmse_ok: true,
      nmbe_ok: true,
      limits: { cv_rmse: 0.25, nmbe: 0.1 },
      resolution: "daily",
    },
  },
  baseline_period: { start: pastDate(0), end: pastDate(59) },
  reporting_period: { start: pastDate(90), end: day },
  verified: {
    avoided_kwh: 39000,
    avoided_pct: 0.0714,
    avoided_rs: 292500,
    fractional_uncertainty_90: 0.08,
    absolute_uncertainty_kwh_90: 3120,
    meets_50pct_rule: true,
  },
  verified_window: { start: pastDate(90), end: pastDate(118), days: 29 },
  verified_saving_rs_month: 292500,
  reconciliation: {
    modelled_kwh_month: 44917,
    verified_kwh_month: 39000,
    verified_share: 39000 / 44917,
    verified_rs_month: 292500,
    energy_measures_rs_month_modelled: 336900,
    tariff_measures: [
      {
        measure: "ToD scheduling",
        rs_month_modelled: 140000,
        verified_by:
          "Monthly bill: peak-window kWh share against the baseline at the same production",
      },
      {
        measure: "Power factor (APFC tuning)",
        rs_month_modelled: 56667,
        verified_by:
          "Monthly bill: billed kVAh vs metered kWh and the billing power factor",
      },
    ],
    note: "Option C verifies kWh. ToD scheduling moves energy between tariff bands and PF correction lowers billed kVAh, so neither changes kWh. They are checked on the electricity bill and are not added to the verified figure.",
    provenance: "modelled",
  },
  series: mvSeries,
  scatter: mvSeries.map((r, i) => ({
    date: r.date,
    liquid_t: 15 + Math.sin(i * 1.2) * 1.7,
    kwh: r.actual,
    phase: r.phase,
  })),
  by_measure: (
    [
      ["furnace", 23400],
      ["compressor", 7100],
      ["cooling", 7900],
      ["lighting", 1300],
    ] as const
  ).map(([measure, kwh]) => ({
    measure,
    kwh_month: kwh,
    rs_month: Math.round((kwh * 7.5) / 0.982),
    method: "Option B sub-meter" as const,
  })),
  zero_capex: {
    share: 0.3,
    invoice_rs_month: 87750,
    plant_keeps_rs_month: 204750,
  },
  real_data: {
    dataset: "UCI Steel Industry Energy Consumption",
    r2: 0.88,
    cv_rmse: 0.19,
    nmbe: 0.012,
    ashrae: {
      cv_rmse_ok: true,
      nmbe_ok: true,
      limits: { cv_rmse: 0.25, nmbe: 0.1 },
      resolution: "daily",
    },
    provenance: "measured",
  },
  provenance: "simulated",
};
export const carbon: T.CarbonPassport = {
  product: "Cast-iron pipe fitting",
  cn_code: "7307 19",
  cbam_covered: true,
  installation: "Sri Murugan Castings, Coimbatore",
  period_start: pastDate(90),
  period_end: day,
  good_t: 420,
  electricity_kwh_per_t: 1402,
  direct_t_co2_per_t: 0.06,
  precursor_t_co2_per_t: 0.52,
  cbam_embedded_t_co2_per_t: 0.58,
  indirect_t_co2_per_t: 1.009,
  total_t_co2_per_t: 1.589,
  grid_ef_t_per_mwh: 0.72,
  method:
    "Heat-level allocation; auxiliary electricity allocated by tapped tonnes.",
  data_quality: { meter_coverage: 1 },
  notes: [
    "For iron & steel, CBAM counts direct + precursor emissions; electricity is reported for your buyer’s Scope 3.",
    "Direct emissions: LPG ladle preheat and site diesel, allocated by tapped tonnes.",
    "Precursor emissions use default values for pig iron and ferro-alloys in the charge mix.",
    "Indirect electricity uses the configured CEA grid factor of 0.72 t CO₂/MWh.",
    "Per tonne of good castings: rejected castings and returns are excluded from the denominator.",
    "Digital twin demonstration. Not an independently verified CBAM declaration.",
  ],
  provenance: "simulated",
  // About 12 heats a production day over the 30-day period.
  heats: Array.from({ length: 300 }, (_, i) => ({
    heat_id: `heat-c${i + 1}`,
    grade: i % 2 ? "SG iron" : "Grey iron",
    t_co2_per_t_good:
      1.589 +
      Math.sin(i * 0.7) * 0.06 +
      Math.sin(i * 2.3) * 0.04 +
      (i % 37 === 0 ? 0.16 : 0),
  })),
  trend: Array.from({ length: 17 }, (_, w) => {
    const d = w * 7;
    const phase: T.Phase =
      d < 60 ? "baseline" : d < 90 ? "adoption" : "reporting";
    const progress =
      phase === "baseline" ? 0 : phase === "adoption" ? (d - 60) / 30 : 1;
    const kwh = 1538 - 136 * progress + Math.sin(w * 1.9) * 12;
    const cbam = 0.58 + Math.sin(w * 1.3) * 0.006;
    return {
      week_start: pastDate(d),
      phase,
      t_co2_per_t_good: cbam + (kwh * 0.72) / 1000,
      cbam_embedded_t_co2_per_t: cbam,
      kwh_per_t: kwh,
      heats: 72,
      provenance: "simulated" as const,
    };
  }),
  monthly: [
    { month: "Jul", t_co2_per_t_good: 1.687, kwh_per_t: 1538 },
    { month: "Aug", t_co2_per_t_good: 1.65, kwh_per_t: 1486 },
    { month: "Sep", t_co2_per_t_good: 1.61, kwh_per_t: 1430 },
    { month: "Oct", t_co2_per_t_good: 1.589, kwh_per_t: 1402 },
  ],
  cbam: {
    covered: true,
    cn_code: "7307 19",
    note: "Direct + precursor emissions are CBAM embedded; indirect electricity is disclosed separately.",
  },
  buyer_scope3_t_co2_per_t: 1.589,
};
const rows: T.SolarRow[] = Array.from({ length: 11 }, (_, i) => {
  const kwp = i * 50;
  const gen = kwp * 1500;
  const self = 1 - i * 0.025;
  const saving = gen * (self * 7 + (1 - self) * 2.5);
  return {
    kwp,
    gen_kwh: gen,
    self_kwh: gen * self,
    export_kwh: gen * (1 - self),
    self_share: gen ? self : 0,
    saving_rs_yr: saving,
    capex_rs: kwp * 45000,
    payback_yr: saving ? (kwp * 45000) / saving : null,
    npv_rs: saving * 10 - kwp * 45000 - Math.max(0, kwp - 350) ** 2 * 220,
    t_co2_yr: gen * self * 0.00072,
  };
});
export function renewables(kwp = 350): T.Renewables {
  const selected = rows.reduce((a, b) =>
    Math.abs(a.kwp - kwp) < Math.abs(b.kwp - kwp) ? a : b,
  );
  const fuel: T.FuelCase = {
    cost_rs_yr: 120000,
    t_co2_yr: 12,
    saving_rs_yr: 60000,
    t_co2_saved_yr: 6,
  };
  return {
    solar: {
      rows,
      recommended_kwp: rows.reduce((a, b) =>
        (a.npv_rs ?? 0) > (b.npv_rs ?? 0) ? a : b,
      ).kwp,
      roof_limit_kwp: 500,
      assumptions: [
        "1,500 kWh/kWp/year illustrative Coimbatore yield.",
        "25-year NPV; no battery; export valued at ₹2.50/kWh.",
      ],
      provenance: "modelled",
    },
    selected,
    day_profile: load.map((p) => ({
      ts: p.ts,
      load_kw: p.load_kw,
      pv_kw: (Number(p.pv_kw) * selected.kwp) / 180,
    })),
    schedule_with_solar: {
      saving_rs_day_extra: Math.round(selected.kwp * 0.9),
      optimised,
      note: "Scheduling synergy only: the extra saving from moving heats into solar hours, beyond the solar saving already counted in the sizing above. It can be added to the solar saving without double counting.",
    },
    open_access: {
      eligible: true,
      contract_demand_kw_proxy: 1865.8,
      eligible_using_kw_proxy: true,
      threshold_kw: 100,
      grid_rs_per_kwh: 7.64,
      landed_rs_per_kwh: 5.8,
      annual_saving_rs: 1104000,
      annual_delta_rs: -1104000,
      potential_saving_rs: 1104000,
      t_co2_avoided_yr: 432,
      provenance: "modelled",
      assumptions: [
        "Eligibility screening only. Confirm sanctioned kW, charges and permissions with the DISCOM.",
      ],
    },
    fuel_switch: {
      ladle_preheat: {
        lpg_cost_rs_yr: 180000,
        lpg_t_co2_yr: 18,
        electric_kwh_yr: 16667,
        grid: fuel,
        solar_mix: {
          ...fuel,
          t_co2_yr: 6,
          solar_share: 0.5,
          solar_lcoe_rs_per_kwh: 3.2,
        },
        green_open_access: { ...fuel, t_co2_yr: 0, t_co2_saved_yr: 18 },
      },
      cupola_vs_induction: {
        cupola_t_co2_per_t: 0.43,
        induction_grid_t_co2_per_t: 0.4824,
        induction_solar_mix_t_co2_per_t: 0.2412,
        induction_green_t_co2_per_t: 0,
        solar_share: 0.5,
        break_even_grid_ef: 0.641,
        break_even_grid_ef_unit: "t CO₂/MWh",
        verdict:
          "Induction on the current grid is not lower-carbon than the cupola under these assumptions.",
        annual_t_co2_saved_grid: -283,
        cupola_cost_rs_per_t: 4200,
        induction_grid_cost_rs_per_t: 5119,
        induction_solar_mix_cost_rs_per_t: 3631,
        induction_green_cost_rs_per_t: 3886,
      },
      provenance: "modelled",
      assumptions: [
        "Operating emissions only. Solar and green power are zero operating EF, not zero lifecycle carbon.",
      ],
    },
    water: {
      water_m3_yr: 126,
      drift_blowdown_m3_yr: 126,
      evaporation_saved_m3_yr: 0,
      cooling_kwh_saved_yr: 40500,
      cooling_hours_saved_per_day: 3,
      production_days: 300,
      provenance: "modelled",
      assumptions: [
        "Idle drift and blowdown only. Process heat rejection and evaporation remain unchanged.",
      ],
    },
    provenance: "modelled",
  };
}
const summary: T.AnnualSummary = {
  kwh_saved: 539000,
  kwh_saved_pct: 0.102,
  bill_saved_rs: 8310000,
  bill_saved_pct: 0.154,
  t_co2_saved: 388,
  net_saving_after_saas_rs: 8190000,
  payback_months_all_capex: 2.4,
  payback_months_kit_only: 0.4,
};
const annualPlant: T.AnnualPlant = {
  annual_kwh: 5280000,
  annual_kvah: 5575502,
  energy_cost_rs: 41350000,
  demand_cost_rs: 12610000,
  total_cost_rs: 53960000,
  max_demand_kva: 1900,
  peak_window_kwh_share: 0.25,
  sec_site_kwh_per_t_good: 1510,
  scope1_t: 200,
  scope2_t: 3802,
  co2_t_per_t_good: 1.1,
  good_castings_t: 3496,
  kwh_by_load: {},
};
const quant = (p10: number, p50: number, p90: number): T.Quantiles => ({
  p10,
  p50,
  p90,
});
export const impact: T.Impact = {
  round1: {
    summary,
    conservative: { ...summary, bill_saved_rs: 6290000, bill_saved_pct: 0.117 },
    measures: [
      "Idle-load shutdown",
      "Air leak repair",
      "Cooling interlock",
      "Holding-time control",
      "ToD scheduling",
      "APFC tuning",
    ].map((measure, i) => ({
      measure,
      kwh_saved: [85000, 78000, 95000, 281000, 0, 0][i],
      rs_saved: [1100000, 1000000, 1250000, 2600000, 1680000, 680000][i],
      t_co2_saved: [61, 56, 68, 203, 0, 0][i],
    })),
    tod_sensitivity: [
      {
        solar_mult: 0.95,
        peak_mult: 1.1,
        saving_rs: 7100000,
        saving_pct: 0.132,
      },
      {
        solar_mult: 0.9,
        peak_mult: 1.2,
        saving_rs: 8310000,
        saving_pct: 0.154,
      },
    ],
    baseline: annualPlant,
    urjalens: {
      ...annualPlant,
      annual_kwh: 4741000,
      sec_site_kwh_per_t_good: 1357,
      total_cost_rs: 45650000,
    },
  },
  monte_carlo: {
    draws: 5000,
    bill_saved_rs: quant(6400000, 7200000, 7900000),
    bill_saved_pct: quant(0.119, 0.133, 0.146),
    kwh_saved: quant(430000, 480000, 530000),
    t_co2_saved: quant(310, 346, 382),
    payback_months_all_capex: quant(2.4, 2.8, 3.2),
    histogram: {
      bin_edges: Array.from({ length: 25 }, (_, i) => 5000000 + i * 175000),
      counts: Array.from({ length: 24 }, (_, i) =>
        Math.round(630 * Math.exp(-(((i - 12) / 4.5) ** 2))),
      ),
    },
    prob_payback_under_12_months: 0.997,
    inputs: {},
  },
  tornado: [
    "Sustained adoption",
    "Furnace SEC after",
    "ToD peak multiplier",
    "Cooling power",
    "Power factor",
  ].map((label, i) => ({
    param: label,
    label,
    low_value: 0.8,
    high_value: 1,
    saving_low_rs: 6100000 + i * 180000,
    saving_high_rs: 8200000 - i * 180000,
    swing_rs: 2100000 - i * 360000,
  })),
  scale: {
    plants: 1000,
    gwh_yr: 539,
    t_co2_yr: 388000,
    rs_crore_yr: 831,
    conservative: { gwh_yr: 410, t_co2_yr: 295000, rs_crore_yr: 629 },
  },
  provenance: "modelled",
};
const histogramTotal = impact.monte_carlo.histogram.counts.reduce(
  (s, n) => s + n,
  0,
);
impact.monte_carlo.histogram.counts = impact.monte_carlo.histogram.counts.map(
  (n) => Math.round((n / histogramTotal) * impact.monte_carlo.draws),
);
impact.monte_carlo.histogram.counts[12] +=
  impact.monte_carlo.draws -
  impact.monte_carlo.histogram.counts.reduce((s, n) => s + n, 0);
mv.verified.avoided_pct =
  (mv.verified.avoided_kwh ?? 0) /
  mv.series
    .filter((r) => r.phase === "reporting")
    .reduce((s, r) => s + (r.baseline ?? 0), 0);
export const validation: T.Validation = {
  real_data: {
    provenance: "measured",
    dataset: {
      rows: 35040,
      start: "2018-01-01",
      end: "2019-01-01",
      interval_min: 15,
      total_mwh: 3670,
      completeness: 1,
      missing_blocks: 0,
      annualisation_factor: 1,
    },
    power_factor: {
      energy_weighted_pf: 0.925,
      kwh_weighted_interval_pf: 0.931,
      share_below_0_90: 0.19,
      share_below_0_95: 0.42,
      kvah: 3967568,
      kvah_penalty_rs_yr: 1900000,
      reference_pf: 0.99,
    },
    tod: {
      peak_kwh_share: 0.22,
      shift_10pct_saving_rs_yr: 181500,
      shift_25pct_saving_rs_yr: 453750,
    },
    demand: {
      monthly_max_kw: {},
      monthly_max_kva: {},
      load_factor: 0.39,
      demand_charge_rs: 5200000,
    },
    idle_baseload: {
      night_median_kw: 46,
      weekend_median_kw: 55,
      weekday_shift_median_kw: 420,
      floor_p10_kw: 28,
      always_on_kwh_yr: 245280,
      always_on_share: 0.067,
    },
    load_type_mix: {},
    series: {
      daily_profiles: Array.from({ length: 24 }, (_, hour) => ({
        hour,
        weekday_kw: hour > 6 && hour < 22 ? 430 + Math.sin(hour) * 70 : 46,
        weekend_kw: hour > 8 && hour < 18 ? 170 : 55,
      })),
      monthly_kwh: [],
    },
    assumptions: [
      "Measured Korean steel-plant data; Indian ToD/kVAh costs are illustrative tariff counterfactuals, not actual bills.",
    ],
    mv: {
      r2: 0.88,
      cv_rmse: 0.19,
      nmbe: 0.012,
      ashrae: {
        cv_rmse_ok: true,
        nmbe_ok: true,
        limits: { cv_rmse: 0.25, nmbe: 0.1 },
        resolution: "daily",
      },
    },
  },
  heat_detection: {
    precision: 0.986,
    recall: 0.978,
    f1: 0.982,
    median_abs_kwh_err_pct: 0.018,
    median_abs_hold_err_min: 1,
    n_true: 1224,
  },
  detectives: {
    by_type: Object.fromEntries(
      (
        [
          ["sunday_compressor", 17, 17],
          ["air_leaks", 12, 11],
          ["long_holding", 80, 76],
          ["peak_melting", 41, 41],
          ["apfc_failure", 6, 6],
          ["compressor_slippage", 9, 8],
          ["office_anomaly", 10, 9],
          ["cooling_overnight", 32, 31],
          ["demand_spike", 14, 13],
        ] as const
      ).map(([k, total, detected]) => [
        k,
        { total, detected, rate: detected / total },
      ]),
    ),
    overall: 212 / 221,
  },
  scheduler: {
    milp_equals_dp: true,
    cases_checked: 24,
    production_solve_ms: 19,
  },
  round1_reproduced: true,
  tests: null,
  assumptions: [
    {
      group: "Plant",
      name: "Furnace power",
      value: 1200,
      unit: "kW",
      provenance: "assumption",
      source: "engine/urjalens/config.py · plant",
    },
    {
      group: "Tariff",
      name: "Peak multiplier",
      value: 1.2,
      unit: "×",
      provenance: "assumption",
      source: "engine/urjalens/config.py · tariff",
    },
    {
      group: "Carbon",
      name: "Grid emissions factor",
      value: 0.72,
      unit: "t CO₂/MWh",
      provenance: "assumption",
      source: "CEA baseline database · configured factor",
    },
    {
      group: "Twin",
      name: "Reporting SEC",
      value: 1402,
      unit: "kWh/t good",
      provenance: "simulated",
      source: "Digital twin reporting period",
    },
    ...(
      [
        ["Plant", "Furnace power supplies", 1, ""],
        ["Plant", "Tonnes per heat", 1.5, "t"],
        ["Plant", "Heats per production day", 12, "heats"],
        ["Plant", "Shift start", 6, "h"],
        ["Plant", "Shift end", 22, "h"],
        ["Plant", "Production days per year", 300, "days"],
        ["Plant", "Casting yield", 0.78, ""],
        ["Plant", "Contract demand", 1900, "kVA"],
        ["Tariff", "Energy charge", 7.5, "₹/kVAh"],
        ["Tariff", "Demand charge", 550, "₹/kVA·month"],
        ["Tariff", "Solar-hours multiplier", 0.9, "×"],
        ["Tariff", "Peak window start", 18, "h"],
        ["Tariff", "Peak window end", 22, "h"],
        ["Tariff", "Solar window start", 9, "h"],
        ["Tariff", "Solar window end", 17, "h"],
        ["Furnace", "Holding power", 320, "kW"],
        ["Furnace", "Grey iron SEC benchmark", 650, "kWh/t liquid"],
        ["Furnace", "SG iron SEC benchmark", 670, "kWh/t liquid"],
        ["Furnace", "Excess hold threshold", 5, "min"],
        ["Compressor", "Rated power", 75, "kW"],
        ["Compressor", "Leak share before repair", 0.3, ""],
        ["Cooling", "Pump power", 45, "kW"],
        ["Cooling", "Safe after-run", 30, "min"],
        ["Carbon", "LPG emission factor", 2.983, "t CO₂/t"],
        ["Carbon", "Precursor default · pig iron", 1.9, "t CO₂/t"],
        ["Solar", "Specific yield", 1500, "kWh/kWp·yr"],
        ["Solar", "Capital cost", 45000, "₹/kWp"],
        ["Solar", "Export value", 2.5, "₹/kWh"],
        ["Solar", "Roof limit", 500, "kWp"],
        ["Finance", "Discount rate", 0.1, ""],
        ["Finance", "UrjaLens Zero share of savings", 0.3, ""],
        ["M&V", "ASHRAE CV(RMSE) limit, daily", 0.25, ""],
        ["M&V", "ASHRAE NMBE limit, daily", 0.1, ""],
        ["M&V", "Confidence level", 0.9, ""],
      ] as const
    ).map(([group, name, value, unit]) => ({
      group,
      name,
      value,
      unit,
      provenance: "assumption" as const,
      source: `engine/urjalens/config.py · ${group.toLowerCase()}`,
    })),
  ],
};
let messages: T.BotMessage[] = [
  {
    id: "welcome",
    direction: "out",
    ts: ts(7.5),
    lang: "en",
    text: "*Good morning, Ravi.*\nToday’s plan: *12 heats*, finish melting by *18:00*.\nCheapest window: *09:00–17:00* (solar tariff).",
    buttons: [
      { id: "plan", title: "View plan" },
      { id: "brief", title: "Daily brief" },
    ],
  },
  {
    id: "alert",
    direction: "out",
    ts: ts(7.55),
    lang: "en",
    text: "*Action needed · compressor*\nThe compressor ran overnight with no production. Assign maintenance to check isolation.",
    buttons: [
      { id: "done", title: "Done" },
      { id: "assign", title: "Assign" },
    ],
  },
];
export async function fixtureRequest(
  path: string,
  body?: unknown,
): Promise<unknown> {
  await new Promise((resolve) => setTimeout(resolve, 180));
  const [route] = path.split("?");
  if (route === "/health")
    return {
      status: "ok",
      version: "1.0.0",
      data_start: pastDate(0),
      data_end: day,
      now: new Date().toISOString(),
      readings_rows: 172800,
      dataset: "twin-v1",
    } satisfies T.Health;
  if (route === "/plant") return plant;
  if (route === "/overview") return overview();
  if (route === "/heats") return heats;
  if (route.startsWith("/heats/"))
    return heatDetail(decodeURIComponent(route.split("/")[2]));
  if (route === "/actions") return actions();
  if (route.startsWith("/actions/")) {
    const id = decodeURIComponent(route.split("/")[2]);
    findings = findings.map((f) =>
      f.id === id ? { ...f, ...(body as T.ActionUpdate) } : f,
    );
    return findings.find((f) => f.id === id);
  }
  if (route.startsWith("/schedule/"))
    return schedule(body as T.OptimiseRequest);
  if (route === "/mv") return mv;
  if (route === "/carbon/passport") return carbon;
  if (route.startsWith("/renewables"))
    return renewables((body as { kwp?: number } | undefined)?.kwp);
  if (route === "/impact") return impact;
  if (route === "/validation") return validation;
  if (route === "/timeseries") {
    const q = new URLSearchParams(path.split("?")[1]);
    const start = new Date(q.get("start") ?? ts(0)).getTime();
    const end = new Date(q.get("end") ?? ts(24)).getTime();
    const channel = q.get("channels") ?? "incomer_kw";
    return {
      resolution: "15min",
      columns: [channel],
      points: Array.from(
        {
          length: Math.min(96, Math.max(2, Math.floor((end - start) / 900000))),
        },
        (_, i) => ({
          ts: new Date(start + i * 900000).toISOString(),
          [channel]:
            channel === "compressor"
              ? 25
              : channel === "cooling"
                ? 45
                : 320 + Math.sin(i) * 30,
        }),
      ),
      provenance: "simulated",
    } satisfies T.Timeseries;
  }
  if (route === "/whatsapp/messages") return { messages };
  if (route === "/whatsapp/simulate") {
    const b = body as T.SimulateRequest;
    const input = b.text ?? b.button_id ?? "help";
    const lang = b.lang ?? "en";
    const greetings: Record<string, string> = {
      en: "Plan ready.",
      ta: "திட்டம் தயார்.",
      hi: "योजना तैयार है।",
      kn: "ಯೋಜನೆ ಸಿದ್ಧವಾಗಿದೆ.",
      te: "ప్రణాళిక సిద్ధంగా ఉంది.",
    };
    const reply: T.BotMessage = {
      id: `reply-${Date.now()}`,
      direction: "out",
      ts: new Date().toISOString(),
      lang,
      text: /plan/i.test(input)
        ? `${greetings[lang]}\n*12 heats · 06:00–18:00*\nAvoid the evening peak. Supervisor approval is required.`
        : /log|^h /i.test(input)
          ? "Heat *H7 · SG · 1.45 t* logged against the detected heat."
          : /done|assign/i.test(input)
            ? "Acknowledged. Open Actions to confirm the current workflow status."
            : "*Daily brief*\nSEC: *1,402 kWh/t good* vs baseline 1,538.\nPriorities: compressor isolation, mould readiness, cooling interlock.",
      buttons: [
        { id: "plan", title: "Tomorrow’s plan" },
        { id: "help", title: "Help" },
      ],
    };
    messages = [
      ...messages,
      { ...reply, id: `in-${Date.now()}`, direction: "in", text: input },
      reply,
    ];
    return { replies: [reply], lang } satisfies T.SimulateResponse;
  }
  if (route === "/demo/reset") {
    findings = findings.map((f) => ({ ...f, status: "open", assignee: null }));
    messages = [];
    return { status: "ok" };
  }
  if (route === "/ingest")
    return {
      accepted: (body as T.IngestRequest).readings.length,
      rejected: 0,
      latest_ts: null,
    };
  throw new Error(`No development fixture for ${path}`);
}
