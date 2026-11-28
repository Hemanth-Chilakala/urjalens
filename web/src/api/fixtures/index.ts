import type * as T from "../types";
/* Development fixtures. They follow the API contract in
 * reviews/CONSOLIDATED.md (TN HT tariff, D1-D11) so the dashboard can be
 * built before the API ships the new fields. Values are illustrative. */
const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
export const ts = (h: number, d = day) =>
  `${d}T${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}:00+05:30`;
/** Minutes after midnight -> ISO timestamp on day d. */
const at = (min: number, d = day): string =>
  min >= 1440
    ? at(min - 1440, addDays(d, 1))
    : `${d}T${String(Math.floor(min / 60)).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}:00+05:30`;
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
const shortDay = (d: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${d}T12:00:00Z`));

/* ---------- Tariff: TN HT-I A (D1) ---------- */
const PEAK = 1.25;
const TN_BANDS: T.TariffBand[] = [
  { band: "night", start_hour: 0, end_hour: 5, multiplier: 0.95 },
  { band: "normal", start_hour: 5, end_hour: 6, multiplier: 1 },
  { band: "peak", start_hour: 6, end_hour: 10, multiplier: PEAK },
  { band: "normal", start_hour: 10, end_hour: 18, multiplier: 1 },
  { band: "peak", start_hour: 18, end_hour: 22, multiplier: PEAK },
  { band: "night", start_hour: 22, end_hour: 24, multiplier: 0.95 },
];
const bandsFor = (d: string, peak = PEAK): T.Band[] =>
  TN_BANDS.map((b) => ({
    start: ts(b.start_hour, d),
    end: b.end_hour === 24 ? ts(0, addDays(d, 1)) : ts(b.end_hour, d),
    band: b.band,
    multiplier: b.band === "peak" ? peak : b.multiplier,
  }));
const multiplierAt = (h: number, peak = PEAK) => {
  const b = TN_BANDS.find((x) => h >= x.start_hour && h < x.end_hour);
  return b?.band === "peak" ? peak : (b?.multiplier ?? 1);
};
const inPeak = (h: number) =>
  TN_BANDS.some((b) => b.band === "peak" && h >= b.start_hour && h < b.end_hour);
const ENERGY = 7.5;
export const plant: T.Plant = {
  name: "Sri Murugan Castings",
  city: "Coimbatore",
  state: "Tamil Nadu",
  description:
    "Grey/SG-iron foundry · 1.5 t induction furnace · 2 shifts (06:00–22:00)",
  timezone: "Asia/Kolkata",
  channels: [
    { id: "furnace", label: "Induction furnace", rated_kw: 1200 },
    { id: "compressor", label: "Air compressor", rated_kw: 75 },
    { id: "cooling", label: "Cooling tower & pumps", rated_kw: 45 },
  ],
  tariff: {
    name: "TN HT-I A (FY2025-26)",
    billing_unit: "kWh",
    energy_rs_per_unit: ENERGY,
    energy_rs_per_kvah: ENERGY,
    demand_rs_per_kva_month: 608,
    demand_floor_share: 0.9,
    demand_floor_kva: 1710,
    pf_penalty_below: 0.9,
    md_interval_min: 15,
    source: "TNERC tariff order effective 1 Jul 2025",
    note: "Confirm against the current TNERC order.",
    provenance: "assumption",
    bands: TN_BANDS,
  },
  contract_demand_kva: 1900,
  shift: { start_hour: 6, end_hour: 22 },
  languages: ["ta", "en", "hi", "kn", "te"],
  furnace: { power_kw: 1200, power_supplies: 1, tonnes_per_heat: 1.5 },
  casting_yield: 0.65,
};

/* ---------- Scheduler model (D2, D9) ---------- */
const CYCLE: T.HeatCycle = {
  minutes: 70,
  slots: 7,
  melt_kw: 1150,
  hold_kw: 170,
  profile_kw: [1150, 1150, 1150, 1150, 1150, 170, 0],
};
const SLOT = 10;
const SHIFT_START = 360,
  SHIFT_END = 1320;
const BASE_KW = 330;
/** Usual configured start hours: day heats from 07:00, four from 17:00. */
const configured = (n: number) => [
  ...Array.from({ length: n - 4 }, (_, i) => (7 + i) * 60),
  17 * 60,
  18 * 60,
  19 * 60,
  20 * 60,
];
/** Tariff-blind reference: the nearest plan that never starts a heat before
 * its usual hour (heats are delayed until the supply is free). */
function referencePlan(n: number) {
  const starts: number[] = [];
  let free = 0;
  for (const c of configured(n)) {
    const s = Math.max(c, free);
    starts.push(s);
    free = s + CYCLE.minutes;
  }
  const violations: string[] = [];
  const end = free;
  if (end > SHIFT_END)
    violations.push(
      `Heat ${n} would finish at ${hhmm(end)}, after the 22:00 shift end`,
    );
  return { starts, feasible: violations.length === 0, violations };
}
/** Cheapest fit: seven heats 10:00–17:00, the rest split across both peaks. */
function optimisedPlan(n: number) {
  const mid = Array.from({ length: Math.min(n, 7) }, (_, i) => 600 + i * 70);
  const rest = n - mid.length;
  const morning = Math.min(3, Math.ceil(rest / 2));
  const evening = rest - morning;
  if (evening > 3) return null;
  const am = Array.from({ length: morning }, (_, i) => 600 - (i + 1) * 70);
  const pm = Array.from({ length: evening }, (_, i) => 1090 + i * 70);
  const starts = [...am.reverse(), ...mid, ...pm];
  if (starts[0] < SHIFT_START || starts.at(-1)! + CYCLE.minutes > SHIFT_END)
    return null;
  return starts;
}
const hhmm = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** Furnace kW at minute m for a set of heat starts (per-slot profile). */
const furnaceKw = (starts: number[], m: number) => {
  for (const s of starts) {
    if (m >= s && m < s + CYCLE.minutes)
      return CYCLE.profile_kw[Math.floor((m - s) / SLOT)] ?? 0;
  }
  return 0;
};
const cost = (starts: number[], peak: number) =>
  starts.reduce(
    (sum, s) =>
      sum +
      CYCLE.profile_kw.reduce(
        (acc, kw, j) =>
          acc +
          ((kw * SLOT) / 60) * ENERGY * multiplierAt((s + j * SLOT) / 60, peak),
        0,
      ),
    0,
  );
const baseCost = (peak: number) =>
  Array.from({ length: 96 }, (_, i) => i * 15).reduce(
    (s, m) =>
      s +
      ((m >= SHIFT_START && m < SHIFT_END ? BASE_KW : 44) / 4) *
        ENERGY *
        multiplierAt(m / 60, peak),
    0,
  );
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
};
/** Every solve is stored by id so the simulator can send exactly that plan. */
const plans = new Map<string, T.Schedule>();
export function schedule(
  p: T.OptimiseRequest = {},
  planDay = nextProductionDay(addDays(day, 1)),
  requested = addDays(day, 1),
): T.Schedule {
  const n = p.n_heats ?? 12;
  const peak = p.peak_multiplier ?? PEAK;
  const cd = p.contract_demand_kva ?? 1900;
  const solar = p.solar_kwp ?? 0;
  const inputs: T.ScheduleInputs = {
    n_heats: n,
    heat_minutes: CYCLE.minutes,
    slot_minutes: SLOT,
    buffer_max: p.buffer_max ?? 5,
    mould_stock0: p.mould_stock0 ?? 4,
    contract_demand_kva: cd,
    solar_kwp: solar,
    power_supplies: 1,
  };
  const demandOk = cd * 0.98 >= CYCLE.melt_kw! + BASE_KW;
  const demandViolation = `Melt ${CYCLE.melt_kw} kW + base ${BASE_KW} kW exceeds ${cd} kVA contract demand`;
  const opt = demandOk ? optimisedPlan(n) : null;
  const ref = referencePlan(n);
  const refFeasible = ref.feasible && demandOk;
  const refViolations = [
    ...ref.violations,
    ...(demandOk ? [] : [demandViolation]),
  ];
  const usual = configured(n);
  const configuredViolations = [
    `Usual hourly starts overlap on one power supply: a ${CYCLE.minutes}-min heat cycle needs ${CYCLE.minutes}-min spacing`,
    ...(usual.at(-1)! + CYCLE.minutes > SHIFT_END
      ? [`The usual ${hhmm(usual.at(-1)!)} start ends after 22:00`]
      : []),
  ];
  const base = baseCost(peak);
  const optCost = opt ? cost(opt, peak) + base : null;
  const refCost = cost(ref.starts, peak) + base;
  const saving =
    opt && refFeasible && optCost != null ? Math.round(refCost - optCost) : null;
  const peakStarts = (s: number[]) => s.filter((m) => inPeak(m / 60)).length;
  const moved = opt ? Math.max(0, peakStarts(ref.starts) - peakStarts(opt)) : 0;
  const slots = (s: number[]) =>
    s.map((m) => ({
      start: at(m, planDay),
      end: at(m + CYCLE.minutes, planDay),
      band: inPeak(m / 60) ? "peak" : "normal",
    }));
  const optStarts = opt ?? [];
  const planId = opt
    ? `p-${hash(`${planDay}|${JSON.stringify(inputs)}|${peak}|${optStarts.join(",")}`)}`
    : undefined;
  const result: T.Schedule = {
    day: planDay,
    rolled_from: planDay === requested ? null : requested,
    plan_id: planId,
    inputs,
    heat_cycle: CYCLE,
    reference: {
      method: "tariff-blind feasible plan nearest the usual start hours",
      feasible: refFeasible,
      violations: refViolations,
      configured_violations: configuredViolations,
    },
    result: {
      status: opt ? "optimal" : "infeasible",
      slot_minutes: SLOT,
      starts: optStarts.map((m) => at(m, planDay)),
      power_supply: optStarts.map(() => 0),
      cost_rs: optCost,
      baseline_starts: ref.starts.map((m) => at(m, planDay)),
      baseline_cost_rs: refFeasible ? refCost : null,
      saving_rs: saving,
      heats_moved_out_of_peak: moved,
      binding_constraints: opt
        ? [
            "One power supply: no overlapping heats",
            "Mould availability and buffer capacity",
            "Production completes within 06:00–22:00",
          ]
        : [],
      solve_ms: 21,
      provenance: "modelled",
    },
    baseline_slots: slots(ref.starts),
    optimised_slots: slots(optStarts).map((s) => ({ ...s, ps: 0 })),
    load: Array.from({ length: 96 }, (_, i) => {
      const m = i * 15;
      const h = m / 60;
      const onShift = m >= SHIFT_START && m < SHIFT_END;
      return {
        ts: at(m, planDay),
        base_kw: onShift ? BASE_KW - 20 + Math.round(Math.sin(h) * 12) : 44,
        furnace_baseline_kw: furnaceKw(ref.starts, m),
        furnace_optimised_kw: furnaceKw(optStarts, m),
        pv_kw:
          solar && h > 6.5 && h < 18
            ? Math.round(solar * 0.82 * Math.sin(((h - 6.5) / 11.5) * Math.PI))
            : 0,
      };
    }),
    bands: bandsFor(planDay, peak),
    annual_saving_rs: saving == null ? null : saving * 300,
    provenance: "modelled",
  };
  if (planId) plans.set(planId, result);
  return result;
}
const todayPlan = () => schedule({}, nextProductionDay(day), day);

/* ---------- Actions (D3, D4) ---------- */
const d = (offset: number) => addDays(day, offset);
let findings: T.Finding[] = [
  {
    id: `max_demand:coincident_starts:${day}`,
    detective: "max_demand",
    severity: "critical",
    kind: "risk",
    title: "15-min demand reached 1,821 kVA",
    body: "Demand-charge risk if repeated: about ₹67,500 a month above the 1,710 kVA billing floor. Stagger sand-plant and furnace starts.",
    key: "finding.coincident_starts",
    params: {
      basis:
        "(1,821 kVA spike − max(typical MD 1,657, floor 90% × 1,900 = 1,710 kVA)) × ₹608/kVA·month. A recorded maximum cannot be undone this month.",
    },
    root_cause: "coincident_starts",
    channel: "incomer_kw",
    rs_per_month: 67488,
    kwh_per_month: 0,
    confidence: 0.9,
    owner_role: "electrical",
    occurrences: 1,
    first_seen: day,
    last_seen: day,
    group_ids: [`max_demand:coincident_starts:${day}`],
    evidence: [
      {
        start: ts(6.25),
        end: ts(6.5),
        channel: "incomer_kw",
        kwh: 455,
        detail: "Sand plant and furnace started in the same 15-min block.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
  {
    id: "compressor-night",
    detective: "off_shift_idle",
    severity: "critical",
    kind: "opportunity",
    title: "Compressor running with no production",
    body: "25 kW overnight load. Switch off after the shift and check the isolation valve.",
    key: "off_shift_idle",
    params: {
      basis:
        "Twin channel power integrated over 22:00–06:00, at the TN night rate (×0.95), 26 production nights a month.",
    },
    root_cause: "compressor_night",
    channel: "compressor",
    rs_per_month: 37050,
    kwh_per_month: 5200,
    confidence: 0.98,
    owner_role: "maintenance",
    occurrences: 6,
    first_seen: d(-7),
    last_seen: day,
    group_ids: ["compressor-night", "compressor-night-2", "compressor-night-3"],
    evidence: [
      {
        start: ts(0),
        end: ts(5.5),
        channel: "compressor",
        kwh: 137,
        detail: "Constant 25 kW draw with furnace power at zero.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
  {
    id: "hold-h2",
    detective: "excess_hold",
    severity: "warning",
    kind: "opportunity",
    title: "Heat H2 held 36 min before tapping",
    body: "Mould readiness delayed the tap. Coordinate the next mould before the melt ends.",
    key: "excess_hold",
    params: {
      basis:
        "Holding energy above the 15-min practice limit, summed over matched heats. Not additive with the whole-facility estimate on Savings.",
    },
    root_cause: "mould_delay",
    channel: "furnace",
    rs_per_month: 18720,
    kwh_per_month: 2496,
    confidence: 0.94,
    owner_role: "production",
    occurrences: 3,
    first_seen: d(-27),
    last_seen: day,
    group_ids: ["hold-h2", "hold-h7-a", "hold-h9-b"],
    evidence: [
      {
        start: ts(7.75),
        end: ts(8.35),
        channel: "furnace",
        kwh: 102,
        detail: "36-minute hold at 170 kW.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
  {
    id: "air-leaks",
    detective: "air_leaks",
    severity: "warning",
    kind: "opportunity",
    title: "Air leaks use about 30% of compressor output",
    body: "Load/unload cycling during production with no air demand. Tag and repair leaks on the moulding line.",
    key: "air_leaks",
    params: {
      basis:
        "Unloaded-duty share during production-shift minutes only; night idle is counted in the compressor finding.",
    },
    root_cause: "air_leaks",
    channel: "compressor",
    rs_per_month: 11400,
    kwh_per_month: 1520,
    confidence: 0.82,
    owner_role: "maintenance",
    occurrences: 1,
    first_seen: day,
    last_seen: day,
    group_ids: ["air-leaks"],
    evidence: [
      {
        start: ts(12),
        end: ts(14),
        channel: "compressor",
        kwh: 64,
        detail: "3.0 cycles/h at no demand.",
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
    kind: "opportunity",
    title: "Cooling ran 2.5 h after the last heat",
    body: "Cooling ran 2.5 h after the last heat. Ask maintenance to check the after-run interlock against the furnace OEM's coil-cooling requirement.",
    key: "cooling_after_run",
    params: {
      basis:
        "Pump and fan energy beyond the configured after-run, priced once over the full event.",
    },
    root_cause: "interlock",
    channel: "cooling",
    rs_per_month: 8290,
    kwh_per_month: 1165,
    confidence: 0.91,
    owner_role: "maintenance",
    occurrences: 5,
    first_seen: d(-6),
    last_seen: d(-1),
    group_ids: ["cooling-after", "cooling-after-2"],
    evidence: [
      {
        start: ts(0),
        end: ts(2.5),
        channel: "cooling",
        kwh: 112,
        detail: "45 kW after the last heat, beyond the configured after-run.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
  {
    id: "pf-low",
    detective: "power_factor",
    severity: "info",
    kind: "opportunity",
    title: "Power factor dipped to 0.94",
    body: "No charge in TN until monthly PF < 0.90; a low PF still raises kVA and losses. Check the APFC steps.",
    key: "power_factor",
    params: {
      basis: "TN bills kWh; the PF penalty applies only below 0.90.",
    },
    root_cause: "apfc",
    channel: "incomer_kw",
    rs_per_month: 0,
    kwh_per_month: 0,
    confidence: 0.88,
    owner_role: "electrical",
    occurrences: 2,
    first_seen: d(-3),
    last_seen: d(-1),
    group_ids: ["pf-low"],
    evidence: [
      {
        start: ts(15),
        end: ts(17),
        channel: "incomer_kw",
        kwh: null,
        detail: "Energy-weighted PF 0.94 over the window.",
      },
    ],
    status: "open",
    assignee: null,
    provenance: "simulated",
  },
];
export function actions(): T.Actions {
  const open = (f: T.Finding) => ["open", "assigned"].includes(f.status);
  const distinct = (rows: T.Finding[]) =>
    [...new Map(rows.map((f) => [f.root_cause, f])).values()].reduce(
      (s, f) => s + f.rs_per_month,
      0,
    );
  return {
    actions: findings,
    totals: {
      open_rs_per_month: distinct(
        findings.filter((f) => open(f) && f.kind !== "risk"),
      ),
      risk_rs_per_month: distinct(
        findings.filter((f) => open(f) && f.kind === "risk"),
      ),
      done_rs_per_month: distinct(
        findings.filter((f) => f.status === "done" && f.kind !== "risk"),
      ),
      count_by_severity: {
        critical: findings.filter((f) => f.severity === "critical").length,
        warning: findings.filter((f) => f.severity === "warning").length,
        info: findings.filter((f) => f.severity === "info").length,
      },
    },
    provenance: "simulated",
  };
}

/* ---------- Overview ---------- */
export function overview(): T.Overview {
  const now = new Date().toISOString();
  // The load plan follows today's plan (D2), so both use the same starts.
  const plan = todayPlan();
  const optMin = optimisedPlan(12) ?? [];
  const load = Array.from({ length: 96 }, (_, i) => {
    const m = i * 15;
    const h = m / 60;
    const on = m >= SHIFT_START && m < SHIFT_END;
    const base = on ? BASE_KW - 20 + Math.sin(h) * 14 : 44;
    const f = furnaceKw(optMin, m + 5);
    const spike = m === 375 ? 140 : 0;
    return {
      ts: ts(h),
      incomer_kw: Math.round(base + f + spike),
      furnace_kw: f,
      other_kw: Math.round(base + spike),
      plan_kw: Math.round(base + f),
    };
  });
  return {
    now,
    date: day,
    kpis: [
      {
        id: "sec",
        label: "Energy per tonne good castings",
        value: 1421,
        display: "1,421",
        unit: "kWh/t",
        delta_label: "8.2% better",
        delta_good: true,
        context:
          "Last 7 full production days, ratio of sums. Baseline 1,548 kWh/t.",
        provenance: "simulated",
      },
      {
        id: "savings_month",
        label: "Estimated savings on twin, last 30 days",
        value: 2.703,
        display: "2.70",
        unit: "₹ lakh",
        delta_label: "±14% (90%, regression)",
        delta_good: null,
        context: `Energy only · 29 completed days to ${shortDay(addDays(day, -1))}; today excluded.`,
        provenance: "simulated",
      },
      {
        id: "peak_share",
        label: "Peak-band energy share (kWh)",
        value: 38.6,
        display: "38.6",
        unit: "%",
        delta_label: "2.6 pp lower",
        delta_good: true,
        context: "Production days, last 7; peaks 06–10 and 18–22. Baseline 41.2%.",
        provenance: "simulated",
      },
      {
        id: "carbon",
        label: "Carbon intensity",
        value: 1.486,
        display: "1.486",
        unit: "tCO₂/t",
        delta_label: "was 1.581",
        delta_good: true,
        context:
          "SG fitting, last 30 days: CBAM embedded 0.445 + other upstream 0.088 + electricity 0.953.",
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
        context: "Energy-weighted, last 7 days. TN penalty only below 0.90.",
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
      bands: bandsFor(day),
      contract_demand_kw: 1871.5,
      provenance: "simulated",
    },
    // Deliberately unsorted with repeats, as the pre-dedupe API sent them.
    annotations: [
      {
        ts: ts(6.25),
        label: "15-min demand reached 1,821 kVA",
        kind: "waste",
      },
      { ts: ts(7.75), label: "Furnace holding reached 36 min", kind: "heat" },
      { ts: ts(13.9), label: "Furnace holding reached 36 min", kind: "heat" },
      {
        ts: ts(0),
        label: "Compressor ran 00:00–05:30 without production",
        kind: "waste",
      },
      {
        ts: ts(12),
        label: "Air leaks use about 30% of compressor output",
        kind: "waste",
      },
      {
        ts: ts(15),
        label: "Air leaks use about 30% of compressor output",
        kind: "waste",
      },
    ],
    heats_today: {
      done: Math.floor(
        Math.max(0, Math.min(12, ((new Date().getUTCHours() + 5.5 - 6) * 60) / 70)),
      ),
      planned: 12,
      in_peak: 5,
    },
    actions: findings.slice(0, 3),
    machine_health: [
      ["furnace", "Induction furnace", "ok", "Melt 1,148/1,200 kW; same-grade SEC trend −2.1%"],
      ["sand_plant", "Sand plant & moulding", "ok", "109.8 kW vs 109.8; 0 unusual weekly-profile min"],
      ["fettling", "Fettling & shot blast", "ok", "60.0 kW vs 59.9; 0 unusual weekly-profile min"],
      ["dust_collector", "Dust collector", "warning", "Fan power +11% vs 4-week normal; check filter bags"],
      ["compressor", "Air compressor", "warning", "No-demand duty 47% vs 21%; 3.0 cycles/h; check leaks"],
      ["cooling", "Cooling tower & pumps", "warning", "Pump 19.4 h; furnace 14.0 h; after-run 2.5 h"],
      ["lighting", "Lighting & fans", "ok", "24.4 kW vs 24.1; 0 unusual weekly-profile min"],
      ["office", "Office & misc", "ok", "10.0 kW vs 10.0; 0 unusual weekly-profile min"],
      ["incomer", "Incomer / APFC", "ok", "PF 0.982 vs 0.980; normalised kvar step 108"],
    ].map(([channel, label, status, note]) => ({
      channel,
      label,
      status: status as "ok" | "warning",
      note,
    })),
    schedule: {
      baseline: plan.result.baseline_starts,
      optimised: plan.result.starts,
      saving_rs_day: plan.result.saving_rs,
      heats_moved_out_of_peak: plan.result.heats_moved_out_of_peak,
      heat_minutes: CYCLE.minutes,
      slot_minutes: SLOT,
      day: plan.day,
      is_today: plan.day === day,
      plan_id: plan.plan_id,
      reference_feasible: plan.reference?.feasible,
    },
    passport: {
      actual_t_co2_per_t: 1.486,
      cbam_embedded_t_co2_per_t: 0.445,
      indirect_t_co2_per_t: 0.953,
      status_label: "Simulated · unverified",
      provenance: "simulated",
    },
  };
}

/* ---------- Heats (D11) ---------- */
const GRADES = {
  FG260: { target: 600, melt: 560, kw: 1150 },
  "SG500-7": { target: 625, melt: 585, kw: 1180 },
} as const;
export const heats: T.Heats = {
  // Seven full days of 12 heats plus three today: 87, newest last.
  heats: Array.from({ length: 87 }, (_, i) => {
    const n = i % 12;
    const fixtureDay = pastDate(112 + Math.floor(i / 12));
    const base =
      i % 29 === 11
        ? "possible_merged"
        : i % 23 === 5
          ? "missing_log"
          : i === 52
            ? "implausible_tonnage"
            : null;
    const tonnes =
      base === "missing_log" ? null : base === "implausible_tonnage" ? 2.6 : 1.5;
    const gradeKey = n % 2 ? "SG500-7" : "FG260";
    const g = GRADES[gradeKey];
    const hold = i === 85 ? 36 : n === 6 ? 18 : 8;
    const meltMin = i % 17 === 9 ? 52 : 46;
    const kwhMelt = (g.kw * meltMin) / 60;
    const kwhHold = (hold * 170) / 60;
    const kwh = kwhMelt + kwhHold + (4 * 60) / 60;
    const sec = tonnes == null ? null : kwh / tonnes;
    const flag =
      base ??
      (hold > 15
        ? "long_hold"
        : sec != null && sec > 1.05 * g.target
          ? "high_sec"
          : null);
    const startMin = SHIFT_START + n * CYCLE.minutes;
    return {
      heat_id: `heat-${i + 1}`,
      heat_no: n + 1,
      start: at(startMin, fixtureDay),
      melt_end: at(startMin + meltMin + 2, fixtureDay),
      end: at(startMin + meltMin + 2 + hold + 4, fixtureDay),
      kwh,
      kwh_melt: kwhMelt,
      kwh_hold: kwhHold,
      hold_min: hold,
      peak_kw: g.kw,
      grade: base === "missing_log" ? null : gradeKey,
      tonnes,
      sec_kwh_per_t: sec,
      in_peak: inPeak(startMin / 60),
      shift: startMin < 840 ? "A" : "B",
      flag,
    };
  }),
  by_grade: (["FG260", "SG500-7"] as const).map((grade) => ({
    grade,
    heats: 0,
    mean_sec_kwh_per_t: null,
    target_sec_kwh_per_t: GRADES[grade].target,
    melt_benchmark_kwh_per_t: GRADES[grade].melt,
  })),
  by_shift: [
    { shift: "A", heats: 0, mean_sec_kwh_per_t: null, mean_hold_min: null },
    { shift: "B", heats: 0, mean_sec_kwh_per_t: null, mean_hold_min: null },
  ],
  trend: Array.from({ length: 119 }, (_, i) => ({
    date: pastDate(i),
    mean_sec_kwh_per_t:
      (i < 60 ? 652 : i < 90 ? 652 - (i - 60) * 1.2 : 616) +
      Math.sin(i * 1.7) * 9,
    mean_hold_min: i < 60 ? 14 : 8,
    heats: 12,
  })),
  detection: {
    precision: 0.994,
    recall: 0.998,
    median_abs_kwh_err_pct: 0.0006,
    provenance: "simulated",
  },
  provenance: "simulated",
};
// Derive summaries from the same heats shown in the table and drill-down.
heats.by_grade = heats.by_grade.map((row) => {
  const matching = heats.heats.filter(
    (h) => h.grade === row.grade && h.sec_kwh_per_t != null,
  );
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
  const atMin = (m: number) => new Date(start + m * 60000).toISOString();
  const minutes = Math.round((new Date(heat.end).getTime() - start) / 60000);
  const meltEnd = Math.round(
    (new Date(heat.melt_end).getTime() - start) / 60000,
  );
  const holdEnd = minutes - 4;
  const power = heat.peak_kw ?? 1150;
  const waste = (Math.max(0, (heat.hold_min ?? 0) - 15) * 170) / 60;
  const g = GRADES[(heat.grade ?? "FG260") as keyof typeof GRADES] ?? GRADES.FG260;
  return {
    heat,
    trace: Array.from({ length: minutes + 1 }, (_, m) => ({
      ts: atMin(m),
      furnace_kw:
        m === minutes
          ? 0
          : m < 2
            ? power * [0.5, 0.85][m]
            : m < meltEnd
              ? power
              : m < holdEnd
                ? 170
                : 60,
    })),
    phases: [
      { name: "ramp", start: atMin(0), end: atMin(2) },
      { name: "melt", start: atMin(2), end: atMin(meltEnd) },
      { name: "hold", start: atMin(meltEnd), end: atMin(holdEnd) },
      { name: "tap", start: atMin(holdEnd), end: atMin(minutes) },
    ],
    benchmark_sec_kwh_per_t: g.target,
    waste_kwh: waste,
    waste_rs: waste * ENERGY,
    provenance: "simulated",
  };
}

/* ---------- M&V (D5) ---------- */
const EXCLUDED = pastDate(23);
const REPORT_DAYS = 29;
const AVOIDED = 36589;
let cum = 0;
const mvSeries: T.MV["series"] = Array.from({ length: 119 }, (_, i) => {
  const base = 17200 + Math.sin(i * 1.2) * 1500;
  const phase: T.Phase =
    i < 60 ? "baseline" : i < 90 ? "adoption" : "reporting";
  const full = AVOIDED / REPORT_DAYS;
  const saving =
    phase === "reporting"
      ? full + Math.sin(i * 2.1) * 180
      : phase === "adoption"
        ? ((i - 60) / 30) * full
        : Math.sin(i * 3.3) * 300;
  if (phase === "reporting") cum += saving;
  return {
    date: pastDate(i),
    phase,
    baseline: base,
    actual: base - saving,
    saving,
    cum_saving: phase === "reporting" ? cum : null,
    cum_lo: phase === "reporting" ? cum * (1 - 0.138) : null,
    cum_hi: phase === "reporting" ? cum * (1 + 0.138) : null,
  };
}).filter((r) => r.date !== EXCLUDED);
// Scale the cumulative series to exactly the headline avoided energy.
{
  const k = AVOIDED / cum;
  for (const r of mvSeries)
    if (r.phase === "reporting") {
      r.saving = (r.saving ?? 0) * k;
      r.actual = (r.baseline ?? 0) - r.saving;
      r.cum_saving = (r.cum_saving ?? 0) * k;
      r.cum_lo = (r.cum_lo ?? 0) * k;
      r.cum_hi = (r.cum_hi ?? 0) * k;
    }
}
export const mv: T.MV = {
  status: "ok",
  excluded_days: [
    { date: EXCLUDED, reason: "Meter coverage 91.4% of minutes (below 95%)" },
  ],
  model: {
    features: ["liquid_t", "production_day"],
    coef: { liquid_t: 532.6, production_day: 6309.9 },
    intercept: 1645.1,
    n: 59,
    r2: 0.994,
    adj_r2: 0.994,
    cv_rmse: 0.0286,
    nmbe: 0,
    rho: 0.0275,
    n_effective: 55.8,
    ashrae: {
      cv_rmse_ok: true,
      nmbe_ok: true,
      limits: { cv_rmse: 0.25, nmbe: 0.1 },
      resolution: "daily",
    },
  },
  baseline_period: { start: pastDate(0), end: pastDate(59) },
  reporting_period: { start: pastDate(90), end: pastDate(118) },
  verified: {
    avoided_kwh: AVOIDED,
    avoided_pct: 0.085,
    avoided_rs: 270320,
    fractional_uncertainty_90: 0.138,
    absolute_uncertainty_kwh_90: 5047,
    meets_50pct_rule: true,
  },
  verified_window: { start: pastDate(90), end: pastDate(118), days: 29 },
  verified_saving_rs_month: 270320,
  reconciliation: {
    modelled_kwh_month: 44937,
    verified_kwh_month: 37851,
    verified_share: 37851 / 44937,
    verified_rs_month: 279641,
    energy_measures_rs_month_modelled: 337000,
    tariff_measures: [
      {
        measure: "ToD-aware heat scheduling",
        rs_month_modelled: 45000,
        verified_by:
          "Bill ToD split: peak-band kWh share (06–10, 18–22) before vs after, at the same production",
      },
      {
        measure: "Power factor (APFC tuning)",
        rs_month_modelled: 0,
        verified_by:
          "No PF charge on a TN bill while monthly PF stays at or above 0.90",
      },
    ],
    note: "The annual model is the TN-tariff scenario at full, sustained adoption. The twin estimate covers kWh only. Scheduling also cuts cooling run-hours (about 21,600 kWh/yr), which the energy measures already count, so it is not added twice. ToD and PF effects are checked on the bill.",
    provenance: "modelled",
  },
  series: mvSeries,
  scatter: mvSeries.map((r, i) => {
    const liquid = i % 7 === 6 ? 0 : 17 + Math.sin(i * 1.2) * 1.6;
    return { date: r.date, liquid_t: liquid, kwh: r.actual, phase: r.phase };
  }),
  by_measure: (
    [
      ["furnace", 3898],
      ["compressor", 7100],
      ["cooling", 4300],
      ["lighting", 1300],
    ] as const
  ).map(([measure, kwh]) => ({
    measure,
    kwh_month: kwh,
    rs_month: Math.round(kwh * ENERGY),
    method: "Sub-meter engineering estimate",
  })),
  zero_capex: {
    share: 0.3,
    invoice_rs_month: 81096,
    plant_keeps_rs_month: 189224,
  },
  real_data: {
    dataset: "UCI Steel Industry Energy Consumption (Korea, 2018)",
    r2: 0.574,
    cv_rmse: 0.379,
    nmbe: 0,
    ashrae: {
      cv_rmse_ok: false,
      nmbe_ok: true,
      limits: { cv_rmse: 0.25, nmbe: 0.1 },
      resolution: "daily",
    },
    provenance: "measured",
  },
  provenance: "simulated",
};

/* ---------- Carbon (D6) ---------- */
export const products: T.CarbonProduct[] = [
  {
    key: "sg_fitting",
    product: "Ductile-iron pipe fitting (EN-GJS-500-7), CN 7307 19",
    cn_code: "7307 19",
    grade: "SG500-7",
    cbam_covered: true,
  },
  {
    key: "grey_fitting",
    product: "Grey-iron pipe fitting, CN 7307 11",
    cn_code: "7307 11",
    grade: "FG260",
    cbam_covered: true,
  },
];
const GRID_EF = 0.675;
export function passport(
  productKey = "sg_fitting",
  period = "last_30d",
): T.CarbonPassport {
  const p = products.find((x) => x.key === productKey) ?? products[0];
  const sg = p.key === "sg_fitting";
  const kwh =
    (period === "baseline" ? 1560 : 1405) + (sg ? 7 : -24);
  const direct = sg ? 0.014 : 0.013;
  const precursor = sg ? 0.431 : 0.452;
  const other = sg ? 0.088 : 0.021;
  const indirect = (kwh * GRID_EF) / 1000;
  const cbamEmb = direct + precursor;
  const total = cbamEmb + other + indirect;
  const matched = sg ? 131 : 175;
  const detected = sg ? 134 : 177;
  const start =
    period === "baseline"
      ? pastDate(0)
      : period === "reporting"
        ? pastDate(90)
        : pastDate(89);
  const end = period === "baseline" ? pastDate(59) : day;
  return {
    title: "Illustrative supplier emissions worksheet",
    product: p.product,
    product_key: p.key,
    grade: p.grade,
    cn_code: p.cn_code,
    cbam_covered: p.cbam_covered,
    installation: "Sri Murugan Castings, Coimbatore, Tamil Nadu",
    period_start: start,
    period_end: end,
    good_t: sg ? 127.4 : 168.9,
    electricity_kwh_per_t: kwh,
    direct_t_co2_per_t: direct,
    precursor_t_co2_per_t: precursor,
    cbam_embedded_t_co2_per_t: cbamEmb,
    other_upstream_t_co2_per_t: other,
    indirect_t_co2_per_t: indirect,
    total_t_co2_per_t: total,
    grid_ef_t_per_mwh: GRID_EF,
    grid_ef_source: "CEA CO₂ Baseline Database v22.0, FY2025-26 (verify)",
    method:
      "Metered furnace energy per heat of this grade + auxiliary energy allocated by good tonnes within each month.",
    coverage: {
      heats_matched: matched,
      heats_detected: detected,
      furnace_kwh_unmatched: sg ? 2810 : 1870,
      share_furnace_kwh_matched: sg ? 0.978 : 0.989,
    },
    data_quality: { share_minutes_with_data: 0.996 },
    notes: [
      "Simulated period data on a digital twin; not verified and not a CBAM declaration.",
      "CBAM embedded = direct + precursor (pig iron only). FeSi/FeSiMg are reported as other upstream: in the total footprint, not in CBAM embedded.",
      "Indirect electricity uses the CEA grid factor shown; electricity is disclosed separately for the buyer's Scope 3.",
      "Actual embedded values need a CBAM-methodology determination and verification.",
      "Per tonne of good castings; rejects and returns are excluded from the denominator.",
    ],
    provenance: "simulated",
    heats: Array.from({ length: matched }, (_, i) => ({
      heat_id: `heat-c${i + 1}`,
      grade: p.grade,
      t_co2_per_t_good:
        total +
        Math.sin(i * 0.7) * 0.05 +
        Math.sin(i * 2.3) * 0.035 +
        (i % 37 === 0 ? 0.14 : 0),
    })),
    monthly: [
      { month: "Oct", t_co2_per_t_good: total + 0.012, kwh_per_t: kwh + 18 },
      { month: "Nov", t_co2_per_t_good: total - 0.006, kwh_per_t: kwh - 9 },
    ],
    trend: Array.from({ length: 17 }, (_, w) => {
      const dd = w * 7;
      const phase: T.Phase =
        dd < 60 ? "baseline" : dd < 90 ? "adoption" : "reporting";
      const progress =
        phase === "baseline" ? 0 : phase === "adoption" ? (dd - 60) / 30 : 1;
      const k = 1560 - 155 * progress + Math.sin(w * 1.9) * 12;
      const cbam = cbamEmb + Math.sin(w * 1.3) * 0.004;
      return {
        week_start: pastDate(dd),
        phase,
        t_co2_per_t_good: cbam + other + (k * GRID_EF) / 1000,
        cbam_embedded_t_co2_per_t: cbam,
        other_upstream_t_co2_per_t: other,
        kwh_per_t: k,
        heats: 34,
        provenance: "simulated" as const,
      };
    }),
    cbam: {
      covered: p.cbam_covered,
      cn_code: p.cn_code,
      note: "Direct + precursor only; electricity is reported separately. The CN heading match is illustrative: confirm the classification with the buyer.",
    },
    buyer_scope3_t_co2_per_t: total,
  };
}
export const carbon = passport();

/* ---------- Renewables (D7) ---------- */
const ROOF = 350;
const rows: T.SolarRow[] = Array.from({ length: ROOF / 50 + 1 }, (_, i) => {
  const kwp = i * 50;
  const gen = kwp * 1430;
  const self = 1 - i * 0.02;
  const saving = gen * (self * 7.6 + (1 - self) * 2.5);
  const capex = kwp * 42000;
  return {
    kwp,
    gen_kwh: gen,
    self_kwh: gen * self,
    export_kwh: gen * (1 - self),
    self_share: gen ? self : 0,
    saving_rs_yr: saving,
    capex_rs: capex,
    payback_yr: saving ? capex / saving : null,
    npv_rs: saving * 8.2 - capex,
    t_co2_yr: gen * self * (GRID_EF / 1000),
  };
});
export function renewables(kwp = ROOF): T.Renewables {
  const row = rows.reduce((a, b) =>
    Math.abs(a.kwp - kwp) < Math.abs(b.kwp - kwp) ? a : b,
  );
  const zeroSaving = (row.self_kwh ?? 0) * 7.6;
  const selected: T.SelectedSolar = {
    ...row,
    zero_export: {
      saving_rs_yr: zeroSaving,
      payback_yr: zeroSaving ? (row.capex_rs ?? 0) / zeroSaving : null,
    },
    ...(row.kwp === ROOF
      ? { label: "best tested size at the assumed roof limit" }
      : {}),
  };
  const fuel = (cost: number, t: number): T.FuelCase => ({
    cost_rs_yr: cost,
    t_co2_yr: t,
    saving_rs_yr: 1425000 - cost,
    t_co2_saved_yr: 44.7 - t,
  });
  return {
    solar: {
      rows,
      recommended_kwp: rows.reduce((a, b) =>
        (a.npv_rs ?? 0) > (b.npv_rs ?? 0) ? a : b,
      ).kwp,
      roof_limit_kwp: ROOF,
      assumptions: [
        "1,430 kWh/kWp/year illustrative Coimbatore yield; no battery.",
        "Self-used energy valued at the TN energy rate with ToD bands; export at ₹2.50/kWh.",
        "The sweep stops at the assumed 350 kWp roof limit; a larger roof was not tested.",
      ],
      provenance: "modelled",
    },
    selected,
    day_profile: Array.from({ length: 96 }, (_, i) => {
      const m = i * 15,
        h = m / 60;
      const on = m >= SHIFT_START && m < SHIFT_END;
      return {
        ts: ts(h),
        load_kw: Math.round(
          (on ? BASE_KW : 44) + furnaceKw(optimisedPlan(12) ?? [], m + 5),
        ),
        pv_kw:
          h > 6.5 && h < 18
            ? Math.round(
                row.kwp * 0.82 * Math.sin(((h - 6.5) / 11.5) * Math.PI),
              )
            : 0,
      };
    }),
    schedule_with_solar: {
      saving_rs_day_extra: 0,
      optimised: (optimisedPlan(12) ?? []).map((m) => at(m)),
      note: "No extra scheduling value: under the TN bands the cheapest hours (10:00–18:00) already hold the day's melts, and solar falls in the same window.",
    },
    open_access: {
      eligible: true,
      contract_demand_kw_proxy: 1871.5,
      eligible_using_kw_proxy: true,
      threshold_kw: 100,
      grid_rs_per_kwh: 7.62,
      landed_rs_per_kwh: null,
      annual_saving_rs: null,
      annual_delta_rs: null,
      potential_saving_rs: null,
      t_co2_avoided_yr: 1420,
      coverage_share: 0.41,
      charges: [
        { name: "Solar generation (PPA)", rs_per_kwh: null, source: "Developer quote needed" },
        { name: "Cross-subsidy surcharge", rs_per_kwh: 1.67, source: "TNERC order (confirm)" },
        { name: "Wheeling charge", rs_per_kwh: 1.04, source: "TNERC order (confirm)" },
        { name: "Transmission charge", rs_per_kwh: 0.36, source: "TNERC order (confirm)" },
        { name: "Banking charge", rs_per_kwh: 0.27, source: "GEOA Rules 2022 (confirm)" },
      ],
      landed_rs_per_kwh_note: "quote needed",
      green_attributes_note:
        "CO₂ avoided counts only if the green attributes (RECs or green-tariff certificates) are retired for this plant.",
      provenance: "modelled",
      assumptions: [
        "Solar OA covers daytime hours only; night and evening-peak load stays on the grid.",
        "Eligibility screening only. Confirm sanctioned demand, charges and permissions with TANGEDCO.",
      ],
    },
    fuel_switch: {
      ladle_preheat: {
        lpg_cost_rs_yr: 1425000,
        lpg_t_co2_yr: 44.7,
        electric_kwh_yr: 126000,
        grid: fuel(945000, 85.1),
        solar_mix: {
          ...fuel(905000, 77.6),
          solar_share: 0.088,
          solar_lcoe_rs_per_kwh: 3.62,
        },
        green_open_access: fuel(820000, 0),
      },
      cupola_vs_induction: {
        cupola_t_co2_per_t: 0.3972,
        induction_grid_t_co2_per_t: 0.4151,
        induction_solar_mix_t_co2_per_t: 0.3786,
        induction_green_t_co2_per_t: 0,
        solar_share: 0.088,
        break_even_grid_ef: 0.6459,
        break_even_grid_ef_unit: "t CO₂/MWh",
        verdict:
          "Induction on the current grid is not lower-carbon than the cupola under these assumptions.",
        annual_t_co2_saved_grid: -63,
        cupola_cost_rs_per_t: 4826,
        induction_grid_cost_rs_per_t: 4612,
        induction_solar_mix_cost_rs_per_t: 4410,
        induction_green_cost_rs_per_t: 3936,
      },
      melting: { break_even_coke_ratio: 0.125 },
      provenance: "modelled",
      assumptions: [
        "Operating emissions only. Solar and green power are zero operating EF, not zero lifecycle carbon.",
        "Cupola at an assumed 0.12 t coke per t liquid metal; charge mix and yield held equal.",
      ],
    },
    water: {
      water_m3_yr: 216,
      drift_blowdown_m3_yr: 216,
      evaporation_saved_m3_yr: 0,
      cooling_kwh_saved_yr: 54000,
      cooling_hours_saved_per_day: 6,
      production_days: 300,
      provenance: "modelled",
      assumptions: [
        "Idle drift and blowdown only. Process heat rejection and evaporation remain unchanged.",
      ],
    },
    provenance: "modelled",
  };
}

/* ---------- Impact (D8) ---------- */
const summary: T.AnnualSummary = {
  kwh_saved: 539238,
  kwh_saved_pct: 0.1017,
  bill_saved_rs: 8310478,
  bill_saved_pct: 0.1542,
  t_co2_saved: 388,
  net_saving_after_saas_rs: 8238478,
  payback_months_all_capex: 3.86,
  payback_months_kit_only: 0.22,
};
const annualPlant: T.AnnualPlant = {
  annual_kwh: 5301171,
  annual_kvah: 5580180,
  energy_cost_rs: 42237406,
  demand_cost_rs: 11649925,
  total_cost_rs: 53887331,
  max_demand_kva: 1618,
  peak_window_kwh_share: 0.294,
  sec_site_kwh_per_t_good: 1510,
  scope1_t: 45,
  scope2_t: 3817,
  co2_t_per_t_good: 1.1,
  good_castings_t: 3510,
  kwh_by_load: {},
};
const quant = (p10: number, p50: number, p90: number): T.Quantiles => ({
  p10,
  p50,
  p90,
});
const tnMeasures = [
  ["Switch off idle loads after shift", 127286, 905000, 86],
  ["Repair compressed-air leaks", 98000, 735000, 66],
  ["Cooling after-run interlock + VFD", 162000, 1215000, 109],
  ["Holding-time control", 151952, 1140000, 103],
  ["ToD-aware heat scheduling", 0, 540000, 0],
  ["APFC tuning", 0, 0, 0],
].map(([measure, kwh, rs, t]) => ({
  measure: String(measure),
  kwh_saved: Number(kwh),
  rs_saved: Number(rs),
  t_co2_saved: Number(t),
}));
const round1Measures = [
  ["Switch off idle loads after shift", 127286, 1004887, 92],
  ["Repair compressed-air leaks", 98000, 1000000, 71],
  ["Cooling after-run interlock + VFD", 162000, 1250000, 117],
  ["Holding-time control", 151952, 2600000, 109],
  ["ToD-aware heat scheduling", 0, 1680000, 0],
  ["APFC tuning", 0, 775591, 0],
].map(([measure, kwh, rs, t]) => ({
  measure: String(measure),
  kwh_saved: Number(kwh),
  rs_saved: Number(rs),
  t_co2_saved: Number(t),
}));
export const impact: T.Impact = {
  scenarios: [
    {
      key: "tn_ht",
      label: "TN HT-I A tariff (primary)",
      bill_rs: 52350000,
      bill_saved_rs: 4535000,
      bill_saved_pct: 0.0866,
      kwh_saved: 539238,
      t_co2_saved: 364,
      payback_months: 7.1,
      provenance: "modelled",
    },
    {
      key: "round1",
      label: "Round-1 illustrative tariff (legacy, reproducible)",
      bill_rs: 53887331,
      bill_saved_rs: 8310478,
      bill_saved_pct: 0.1542,
      kwh_saved: 539238,
      t_co2_saved: 388,
      payback_months: 3.86,
      provenance: "modelled",
    },
  ],
  scenarios_measures: { tn_ht: tnMeasures, round1: round1Measures },
  ladder: [
    {
      key: "round1",
      label: "Round-1 modelled",
      value_rs_yr: 8310478,
      low_rs_yr: null,
      high_rs_yr: null,
      basis: "Illustrative kVAh tariff with solar ×0.90 and peak ×1.20; full sustained adoption",
      provenance: "modelled",
    },
    {
      key: "tn_ht",
      label: "TN-tariff modelled",
      value_rs_yr: 4535000,
      low_rs_yr: null,
      high_rs_yr: null,
      basis: "Same measures on the TN HT-I A tariff: kWh billing, 1,710 kVA demand floor, two peaks",
      provenance: "modelled",
    },
    {
      key: "monte_carlo",
      label: "Monte Carlo P10–P90 (TN)",
      value_rs_yr: 4410000,
      low_rs_yr: 3860000,
      high_rs_yr: 4880000,
      basis: "5,000 assumed draws over measure performance and adoption",
      provenance: "modelled",
    },
    {
      key: "twin",
      label: "Estimated on twin (annualised)",
      value_rs_yr: 3402000,
      low_rs_yr: 2933000,
      high_rs_yr: 3871000,
      basis: "29-day whole-facility regression estimate × 365/29; energy only, ±13.8% at 90%",
      provenance: "simulated",
    },
  ],
  round1: {
    summary,
    conservative: {
      ...summary,
      bill_saved_rs: 6294960,
      bill_saved_pct: 0.1168,
      payback_months_all_capex: 5.11,
    },
    measures: round1Measures,
    tod_sensitivity: [
      { solar_mult: 0.95, peak_mult: 1.1, saving_rs: 7227046, saving_pct: 0.1346 },
      { solar_mult: 0.9, peak_mult: 1.2, saving_rs: 8310478, saving_pct: 0.1542 },
      { solar_mult: 0.85, peak_mult: 1.3, saving_rs: 9300000, saving_pct: 0.1726 },
    ],
    baseline: annualPlant,
    urjalens: {
      ...annualPlant,
      annual_kwh: 4761933,
      sec_site_kwh_per_t_good: 1357,
      total_cost_rs: 45576853,
    },
  },
  monte_carlo: {
    draws: 5000,
    label: "5,000 of 5,000 assumed draws",
    bill_saved_rs: quant(3860000, 4410000, 4880000),
    bill_saved_pct: quant(0.0737, 0.0842, 0.0932),
    kwh_saved: quant(430095, 475123, 520596),
    t_co2_saved: quant(290, 321, 351),
    payback_months_all_capex: quant(6.6, 7.3, 8.3),
    histogram: {
      bin_edges: Array.from({ length: 25 }, (_, i) => 3300000 + i * 85000),
      counts: Array.from({ length: 24 }, (_, i) =>
        Math.round(630 * Math.exp(-(((i - 13) / 4.2) ** 2))),
      ),
    },
    prob_payback_under_12_months: 1,
    inputs: {},
  },
  tornado: [
    "Sustained operational adoption",
    "Furnace SEC after",
    "Peak-hours tariff multiplier",
    "Cooling power after",
    "Compressed-air leak share after",
  ].map((label, i) => ({
    param: label,
    label,
    low_value: 0.6,
    high_value: 1,
    saving_low_rs: 3550000 + i * 160000,
    saving_high_rs: 4950000 - i * 150000,
    swing_rs: 1400000 - i * 310000,
  })),
  scale: {
    plants: 1000,
    avg_plant_gwh: 2,
    gwh_yr: 203,
    t_co2_yr: 137000,
    rs_crore_yr: 165,
    method:
      "Round-1 method: 1,000 cluster plants × 2 GWh/yr average × the TN scenario's 10.2% kWh saving. Assumption, not a fleet forecast.",
    provenance: "modelled",
    conservative: { gwh_yr: 140, t_co2_yr: 94500, rs_crore_yr: 114 },
  },
  provenance: "modelled",
};
{
  const h = impact.monte_carlo.histogram;
  const total = h.counts.reduce((s, n) => s + n, 0);
  h.counts = h.counts.map((n) => Math.round((n / total) * impact.monte_carlo.draws));
  h.counts[13] += impact.monte_carlo.draws - h.counts.reduce((s, n) => s + n, 0);
}

/* ---------- Validation ---------- */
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
      pf_penalty_rs_yr: 650000,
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
      "No production or heat log is available, so the daily M&V fit uses calendar features only. This is one plausible reason for the failed fit.",
    ],
    mv: {
      r2: 0.574,
      cv_rmse: 0.379,
      nmbe: 0,
      ashrae: {
        cv_rmse_ok: false,
        nmbe_ok: true,
        limits: { cv_rmse: 0.25, nmbe: 0.1 },
        resolution: "daily",
      },
    },
  },
  heat_detection: {
    precision: 0.994,
    recall: 0.998,
    f1: 0.996,
    median_abs_kwh_err_pct: 0.0006,
    median_abs_hold_err_min: 0,
    n_true: 1231,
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
    production_solve_ms: 21,
  },
  round1_reproduced: true,
  tests: null,
  assumptions: [
    {
      group: "Tariff",
      name: "Tariff",
      value: "TN HT-I A (FY2025-26)",
      unit: "",
      provenance: "assumption",
      source: "TNERC order effective 1 Jul 2025 (confirm)",
    },
    {
      group: "Carbon",
      name: "Grid emissions factor",
      value: GRID_EF,
      unit: "t CO₂/MWh",
      provenance: "assumption",
      source: "CEA CO₂ Baseline Database v22.0, FY2025-26 (verify)",
    },
    {
      group: "Twin",
      name: "Reporting SEC",
      value: 1421,
      unit: "kWh/t good",
      provenance: "simulated",
      source: "Digital twin reporting period",
    },
    ...(
      [
        ["Plant", "Furnace power", 1200, "kW"],
        ["Plant", "Furnace power supplies", 1, ""],
        ["Plant", "Tonnes per heat", 1.5, "t"],
        ["Plant", "Heat cycle incl. tap", 70, "min"],
        ["Plant", "Shift start", 6, "h"],
        ["Plant", "Shift end", 22, "h"],
        ["Plant", "Production days per year", 300, "days"],
        ["Plant", "Casting yield", 0.65, ""],
        ["Plant", "Sanctioned demand", 1900, "kVA"],
        ["Tariff", "Billing unit", "kWh", ""],
        ["Tariff", "Energy charge", 7.5, "₹/kWh"],
        ["Tariff", "Demand charge", 608, "₹/kVA·month"],
        ["Tariff", "Demand floor", 0.9, "× sanctioned"],
        ["Tariff", "Peak multiplier (06–10, 18–22)", 1.25, "×"],
        ["Tariff", "Night multiplier (22–05)", 0.95, "×"],
        ["Tariff", "PF penalty below", 0.9, ""],
        ["Furnace", "Melt power", 1150, "kW"],
        ["Furnace", "Holding power", 170, "kW"],
        ["Furnace", "FG260 practice target", 600, "kWh/t liquid"],
        ["Furnace", "SG500-7 practice target", 625, "kWh/t liquid"],
        ["Furnace", "Long-hold flag", 15, "min"],
        ["Compressor", "Leak share before repair", 0.3, ""],
        ["Cooling", "Pump power", 45, "kW"],
        ["Carbon", "Precursor default · pig iron", 1.9, "t CO₂/t"],
        ["Solar", "Specific yield", 1430, "kWh/kWp·yr"],
        ["Solar", "Capital cost", 42000, "₹/kWp"],
        ["Solar", "Export value", 2.5, "₹/kWh"],
        ["Solar", "Roof limit", 350, "kWp"],
        ["Finance", "Discount rate", 0.1, ""],
        ["Finance", "UrjaLens Zero share of savings", 0.3, ""],
        ["M&V", "Prototype daily CV(RMSE) criterion", 0.25, ""],
        ["M&V", "Prototype daily NMBE criterion", 0.1, ""],
        ["M&V", "Day coverage gate", 0.95, "of minutes"],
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

/* ---------- WhatsApp simulator (sessions, D9, D10) ---------- */
const conversations = new Map<string, T.BotMessage[]>();
const greetings: Record<string, string> = {
  en: "Plan ready.",
  ta: "திட்டம் தயார்.",
  hi: "योजना तैयार है।",
  kn: "ಯೋಜನೆ ಸಿದ್ಧವಾಗಿದೆ.",
  te: "ప్రణాళిక సిద్ధంగా ఉంది.",
};
const rsText = (v: number) => `₹${new Intl.NumberFormat("en-IN").format(v)}`;
function planReply(plan: T.Schedule, lang: string): Pick<T.BotMessage, "text" | "buttons"> {
  const starts = plan.result.starts
    .map((s) =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(s)),
    )
    .join(", ");
  const saving =
    plan.result.saving_rs == null
      ? "Saving not shown: the reference plan breaks a constraint."
      : `Saving vs reference: *${rsText(plan.result.saving_rs)}/day*.`;
  return {
    text: `${greetings[lang] ?? greetings.en}\n*Next production day · ${shortDay(plan.day)}*\n*${plan.inputs.n_heats} heats* · ${plan.inputs.heat_minutes}-min cycle\nStarts: ${starts}\n${saving}\nPlan ${plan.plan_id}. Supervisor approval is required.`,
    buttons: [
      { id: `approve:${plan.plan_id}`, title: "Approve" },
      { id: "help", title: "Help" },
    ],
  };
}
function botReply(input: string, lang: string): Pick<T.BotMessage, "text" | "buttons"> {
  if (input.startsWith("plan:")) {
    const plan = plans.get(input.slice(5));
    return plan
      ? planReply(plan, lang)
      : { text: "That plan has expired. Send *plan* for the latest plan." };
  }
  if (input.startsWith("approve:")) {
    const plan = plans.get(input.slice(8));
    return {
      text: plan
        ? `Approved plan ${plan.plan_id} for ${shortDay(plan.day)}: ${plan.inputs.n_heats} heats. The melting crew has been told.`
        : "That plan has expired. Send *plan* for the latest plan.",
    };
  }
  if (/^plan$/i.test(input) || /plan/i.test(input))
    return planReply(schedule(), lang);
  if (/log|^h /i.test(input))
    return { text: "Heat *H7 · SG500-7 · 1.45 t* logged against the detected heat." };
  if (/done|assign|noted/i.test(input))
    return { text: "Acknowledged. Open Actions to confirm the current workflow status." };
  if (/brief/i.test(input))
    return {
      text: `*Daily brief · ${shortDay(addDays(day, -1))}* (last complete production day)\nSEC: *1,421 kWh/t good* vs baseline 1,548.\nWaste found: *₹4,200* (risks excluded).\nTop actions: compressor night isolation, mould readiness for H2, cooling after-run check.`,
      buttons: [
        { id: "plan", title: "Tomorrow’s plan" },
        { id: "actions", title: "Actions" },
      ],
    };
  return {
    text: "Send *brief*, *plan*, or log a heat like *H 7 SG 1.45*.",
    buttons: [
      { id: "brief", title: "Daily brief" },
      { id: "plan", title: "Tomorrow’s plan" },
    ],
  };
}

export async function fixtureRequest(
  path: string,
  body?: unknown,
  sessionPhone = "demo-000000000000",
): Promise<unknown> {
  await new Promise((resolve) => setTimeout(resolve, 180));
  const [route, search = ""] = path.split("?");
  const q = new URLSearchParams(search);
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
      f.id === id || f.group_ids?.includes(id)
        ? { ...f, ...(body as T.ActionUpdate) }
        : f,
    );
    return findings.find((f) => f.id === id || f.group_ids?.includes(id));
  }
  if (route.startsWith("/schedule/"))
    return schedule(body as T.OptimiseRequest);
  if (route === "/mv") return mv;
  if (route === "/carbon/products") return products;
  if (route === "/carbon/passport")
    return passport(q.get("product") ?? undefined, q.get("period") ?? undefined);
  if (route.startsWith("/renewables"))
    return renewables((body as { kwp?: number } | undefined)?.kwp);
  if (route === "/impact") return impact;
  if (route === "/validation") return validation;
  if (route === "/timeseries") {
    const start = new Date(q.get("start") ?? ts(0)).getTime();
    const end = new Date(q.get("end") ?? ts(23.75)).getTime();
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
  if (route === "/whatsapp/messages") {
    const phone = q.get("phone") ?? sessionPhone;
    return { messages: conversations.get(phone) ?? [] } satisfies T.Messages;
  }
  if (route === "/whatsapp/simulate") {
    const b = body as T.SimulateRequest;
    const input = (b.button_id ?? b.text ?? "help").trim();
    const lang = b.lang ?? "en";
    const now = Date.now();
    const reply: T.BotMessage = {
      id: `reply-${now}`,
      direction: "out",
      ts: new Date(now).toISOString(),
      lang,
      ...botReply(input, lang),
    };
    const shown = input.startsWith("plan:")
      ? "Send this plan"
      : input.startsWith("approve:")
        ? "Approve"
        : input;
    conversations.set(b.phone, [
      ...(conversations.get(b.phone) ?? []),
      { id: `in-${now}`, direction: "in", ts: reply.ts, lang, text: shown },
      reply,
    ]);
    return { replies: [reply], lang } satisfies T.SimulateResponse;
  }
  if (route === "/demo/reset") {
    findings = findings.map((f) => ({ ...f, status: "open", assignee: null }));
    conversations.delete(sessionPhone);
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
