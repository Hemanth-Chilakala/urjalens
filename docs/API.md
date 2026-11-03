# UrjaLens API contract (v1)

This is the binding contract between `api/` (FastAPI) and `web/` (React). Every path is under `/api`, and every response is JSON unless noted.

The TypeScript types in `web/src/api/types.ts` and the pydantic models in `api/urjalens_api/schemas.py` must mirror this file. Change all three together.

## Conventions

- **Timestamps:** ISO-8601 with offset, in IST (`2026-11-03T14:30:00+05:30`). Dates are `YYYY-MM-DD`.
- **Units:** in the field name: `_kw`, `_kwh`, `_kva`, `_rs`, `_t`, `_pct` (a fraction, 0.154 = 15.4%), `_min`, `_h`.
- **Non-finite numbers:** sent as `null`, never `NaN` or `Infinity`.
- **Provenance:** every numeric block carries `"provenance": "simulated" | "measured" | "modelled" | "assumption"`. The UI shows it as a tag.
- **Demo clock:** the server shifts the twin dataset by whole weeks so its last day is *today* (IST). `now` is the current IST minute. Readings after `now` are never returned. With `?at=<iso>`, any endpoint can be evaluated at a past instant inside the data range, which the demo video uses for reproducibility.

## Types

```ts
type Provenance = "simulated" | "measured" | "modelled" | "assumption";
type Severity = "critical" | "warning" | "info";
type ActionStatus = "open" | "assigned" | "done" | "dismissed";

interface Kpi {
  id: string;                 // "sec" | "savings_month" | "peak_share" | "carbon" | "pf"
  label: string;              // "Energy per tonne good castings"
  value: number | null;
  unit: string;               // "kWh/t", "₹ lakh", "%", "tCO₂/t", ""
  display: string;            // preformatted, e.g. "1,357"
  delta_label: string;        // "10.1% better"
  delta_good: boolean | null; // colour of the delta chip
  context: string;            // "baseline 1,510 kWh/t"
  provenance: Provenance;
}

interface Finding {           // = engine model.Finding (+ live status)
  id: string; detective: string; severity: Severity;
  title: string; body: string; key: string; params: Record<string, unknown>;
  root_cause: string; channel: string;
  rs_per_month: number; kwh_per_month: number; confidence: number;
  owner_role: string;
  evidence: { start: string; end: string; channel: string; kwh: number | null; detail: string }[];
  status: ActionStatus; assignee: string | null;
  provenance: Provenance;
}

interface SeriesPoint { ts: string; [column: string]: number | string | null; }

interface Band { start: string; end: string; band: "solar" | "peak" | "normal"; multiplier: number; }
```

## Endpoints

### `GET /api/health`
`{ status: "ok", version, data_start, data_end, now, readings_rows, dataset: "twin-v1" }`

### `GET /api/plant`
```
{ name, city, state, description, timezone,
  channels: [{ id, label, rated_kw | null }],
  tariff: { energy_rs_per_kvah, bands: [{band, start_hour, end_hour, multiplier}], demand_rs_per_kva_month },
  contract_demand_kva, shift: { start_hour, end_hour }, languages: ["ta","en","hi","kn","te"],
  furnace: { power_kw, power_supplies, tonnes_per_heat }, casting_yield }
```

### `GET /api/overview`
This is the wireframe's data.
```
{ now, date,
  kpis: Kpi[5],
  load: { resolution: "15min", points: SeriesPoint[],      // ts, incomer_kw, furnace_kw, other_kw (≤ now)
          plan: SeriesPoint[],                              // ts, plan_kw for the rest of today (after now)
          bands: Band[], contract_demand_kw, provenance },
  annotations: [{ ts, label, kind: "waste" | "heat" | "info" }],
  heats_today: { done: number, planned: number, in_peak: number },
  actions: Finding[3],                                      // ranked top 3
  machine_health: [{ channel, label, status: "ok"|"warning"|"critical", note }],
  schedule: { baseline: string[], optimised: string[], saving_rs_day, heats_moved_out_of_peak, heat_minutes },
  passport: { actual_t_co2_per_t, cbam_embedded_t_co2_per_t, indirect_t_co2_per_t, status_label, provenance } }
```

### `GET /api/timeseries?channels=a,b&start=&end=&res=1min|15min|1h|1d`
`{ resolution, columns: string[], points: SeriesPoint[], provenance }`. There is a 5,000-point cap; the server coarsens resolution if needed and says so in `resolution`.

### `GET /api/heats?start=&end=` (default: the last 7 days)
```
{ heats: [{ heat_id, heat_no, start, melt_end, end, kwh, kwh_melt, kwh_hold, hold_min, peak_kw,
            grade, tonnes, sec_kwh_per_t, in_peak: boolean, shift: "A"|"B", flag: string | null }],
  by_grade: [{ grade, heats, mean_sec_kwh_per_t, target_sec_kwh_per_t }],
  by_shift: [{ shift, heats, mean_sec_kwh_per_t, mean_hold_min }],
  trend: [{ date, mean_sec_kwh_per_t, mean_hold_min, heats }],         // the last 120 days, for the before/after chart
  detection: { precision, recall, median_abs_kwh_err_pct, provenance: "simulated" },
  provenance }
```

### `GET /api/heats/{heat_id}`
`{ heat, trace: SeriesPoint[] /* ts, furnace_kw, 1-min */, phases: [{ name: "ramp"|"melt"|"hold"|"tap", start, end }], benchmark_sec_kwh_per_t, waste_kwh, waste_rs, provenance }`

### `GET /api/actions?status=open,assigned&window=today|7d|30d`
`{ actions: Finding[], totals: { open_rs_per_month, done_rs_per_month, count_by_severity }, provenance }`

### `POST /api/actions/{id}` with body `{ status, assignee?, note? }`
Returns the updated `Finding`.

### `GET /api/schedule/tomorrow`
### `POST /api/schedule/optimise` with body `{ n_heats?, buffer_max?, mould_stock0?, contract_demand_kva?, solar_kwp?, power_supplies?, peak_multiplier?, solar_multiplier? }`
```
{ day, inputs: { n_heats, heat_minutes, slot_minutes, buffer_max, mould_stock0, contract_demand_kva, solar_kwp, power_supplies },
  result: ScheduleResult (engine; NaN → null),
  baseline_slots: [{ start, end, band }], optimised_slots: [{ start, end, band, ps }],
  load: SeriesPoint[] /* ts, base_kw, furnace_baseline_kw, furnace_optimised_kw, pv_kw */,
  bands: Band[], annual_saving_rs, provenance: "modelled" }
```

### `GET /api/mv`
```
{ model: { features, coef, intercept, n, r2, adj_r2, cv_rmse, nmbe, rho, n_effective, ashrae },
  baseline_period: { start, end }, reporting_period: { start, end },
  verified: { avoided_kwh, avoided_pct, avoided_rs, fractional_uncertainty_90, absolute_uncertainty_kwh_90, meets_50pct_rule },
  series: [{ date, phase, baseline, actual, saving, cum_saving, cum_lo, cum_hi }],    // baseline + adoption + reporting days
  scatter: [{ date, liquid_t, kwh, phase }],
  by_measure: [{ measure, kwh_month, rs_month, method: "Option B sub-meter" | "Option C whole-facility" }],
  zero_capex: { share, invoice_rs_month, plant_keeps_rs_month },
  real_data: { dataset, r2, cv_rmse, nmbe, ashrae, provenance: "measured" },
  provenance: "simulated" }
```

### `GET /api/carbon/passport?period=last_30d|reporting|baseline&product=default`
`CarbonPassport` (engine) + `{ heats: [{ heat_id, grade, t_co2_per_t_good }], monthly: [{ month, t_co2_per_t_good, kwh_per_t }], cbam: { covered, cn_code, note }, buyer_scope3_t_co2_per_t }`

### `GET /api/carbon/passport.pdf?period=…`
`application/pdf`, inline, named `UrjaLens_Carbon_Passport_<period>.pdf`.

### `GET /api/renewables` and `POST /api/renewables/plan` with body `{ kwp?, solar_share? }`
```
{ solar: { rows: [...solar_sweep rows], recommended_kwp, roof_limit_kwp, assumptions, provenance },
  selected: { kwp, gen_kwh, self_share, saving_rs_yr, payback_yr, npv_rs, t_co2_yr },
  day_profile: SeriesPoint[] /* ts, load_kw, pv_kw, 15-min, typical production day */,
  schedule_with_solar: { saving_rs_day_extra, optimised: string[] },
  open_access: {...}, fuel_switch: {...}, water: {...}, provenance: "modelled" }
```

### `GET /api/impact`
```
{ round1: { summary, conservative, measures, tod_sensitivity, baseline, urjalens },
  monte_carlo: { draws, p10/p50/p90 per metric, histogram, prob_payback_under_12_months, inputs },
  tornado: [...],
  scale: { plants: 1000, gwh_yr, t_co2_yr, rs_crore_yr, conservative: {...} },
  provenance: "modelled" }
```

### `GET /api/validation`
```
{ real_data: <analyse_uci output> + { mv: { r2, cv_rmse, nmbe, ashrae } },
  heat_detection: { precision, recall, f1, median_abs_kwh_err_pct, median_abs_hold_err_min, n_true },
  detectives: { by_type: { [type]: { total, detected, rate } }, overall },
  scheduler: { milp_equals_dp: boolean, cases_checked, production_solve_ms },
  round1_reproduced: boolean,
  tests: { passed, total, run_at } | null,
  assumptions: [{ group, name, value, unit, provenance, source }] }
```

### `POST /api/ingest` with header `X-Api-Key`
Body `{ gateway_id, readings: [{ ts, <channel>: kW, … }] }` → `{ accepted, rejected, latest_ts }`. It returns 401 without a valid key, and 422 on a schema error. It validates channel names against `config.ALL_COLUMNS`.

### `GET /api/whatsapp/webhook`
Meta verification: `hub.mode`, `hub.verify_token`, `hub.challenge`.

### `POST /api/whatsapp/webhook`
Meta inbound messages → bot → replies sent via the Graph API when `WHATSAPP_TOKEN` is set. Otherwise it logs only.

### `POST /api/whatsapp/simulate`
Body `{ phone, text?, button_id?, lang? }` → `{ replies: BotMessage[], lang }`. This is the same bot code path as the webhook.

```ts
interface BotMessage {
  id: string; direction: "in" | "out"; ts: string; lang: string;
  text: string;                                   // may contain *bold* (WhatsApp markup)
  buttons?: { id: string; title: string }[];      // max 3, title ≤ 20 chars (WhatsApp limit)
  list?: { title: string; rows: { id: string; title: string; description?: string }[] };
  voice_note?: { url: string; duration_s: number } | null;
}
```

### `GET /api/whatsapp/messages?phone=`
`{ messages: BotMessage[] }`, the conversation history for the simulator.

### `POST /api/demo/reset`
This resets action statuses and the simulator conversation, and needs no key; the demo has no user data.
