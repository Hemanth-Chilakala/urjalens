# UrjaLens API contract (v1)

This is the binding contract between `api/` (FastAPI) and `web/` (React). Every path is under `/api`, and every response is JSON unless noted.

The TypeScript types in `web/src/api/types.ts` and the pydantic models in `api/urjalens_api/schemas.py` must mirror this file. Change all three together.

## Conventions

- **Timestamps:** ISO-8601 with offset, in IST (`2026-11-03T14:30:00+05:30`). Dates are `YYYY-MM-DD`.
- **Units:** in the field name: `_kw`, `_kwh`, `_kva`, `_rs`, `_t`, `_pct` (a fraction, 0.154 = 15.4%), `_min`, `_h`.
- **Non-finite numbers:** sent as `null`, never `NaN` or `Infinity`.
- **Provenance:** every numeric block carries `"provenance": "simulated" | "measured" | "modelled" | "assumption"`. The UI shows it as a tag.
- **Demo clock:** the server shifts the twin dataset by whole weeks so its last day is *today* (IST). `now` is the current IST minute. Readings after `now` are never returned. With `?at=<iso>`, any endpoint can be evaluated at a past instant inside the data range, which the demo video uses for reproducibility.
- **Demo sessions:** every request may send `X-Demo-Session: demo-<id>`. The web app stores `demo-<12 hex>` in localStorage and uses the same id as the simulator phone. Action states, bot memory, `/whatsapp/messages` and `POST /demo/reset` are scoped to the session; store keys are `"{session}|…"`. A missing header means `demo-public`. Any other format is rejected with 422, including the server-side `whatsapp` session that real webhook users share.
- **Tariff:** the live product uses the Tamil Nadu HT-I A preset (`TN_HT_2025_26`, kWh billing). The Round-1 illustrative kVAh tariff (`ROUND1_TARIFF`) is used only for `impact.round1` and the `round1` scenario.

## Types

```ts
type Provenance = "simulated" | "measured" | "modelled" | "assumption";
type Severity = "critical" | "warning" | "info";
type ActionStatus = "open" | "assigned" | "done" | "dismissed";

interface Kpi {
  id: string;                 // "sec" | "savings_month" | "peak_share" | "carbon" | "pf"
  label: string;              // "Energy per tonne good castings"
  value: number | null;       // null when the data are insufficient (never a fake 0)
  unit: string;               // "kWh/t", "₹ lakh", "%", "tCO₂/t", ""
  display: string;            // preformatted, e.g. "1,357"; "—" when value is null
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
  kind: "opportunity" | "risk";       // risks (a demand spike) are never added to open totals
  provenance: Provenance;
}

interface ActionCard extends Finding {  // /api/actions: one card per root cause
  occurrences: number;                  // findings merged into this card (in the window)
  first_seen: string; last_seen: string;  // ISO dates
  group_ids: string[];                  // every finding id in the card; POST on any of them updates all
  occurrences_28d: number | null;       // recurrence behind the Rs/month estimate
}

interface SeriesPoint { ts: string; [column: string]: number | string | null; }

interface Band { start: string; end: string; band: "peak" | "night" | "solar" | "normal"; multiplier: number; label: string; }
// labels: "Peak ×1.25", "Night ×0.95", "Normal" (TN); "Solar ×0.90", "Peak ×1.20" (Round-1)
```

## Endpoints

### `GET /api/health`
`{ status: "ok", version, data_start, data_end, now, readings_rows, dataset: "twin-v1" }`

### `GET /api/plant`
```
{ name, city, state, description, timezone,
  channels: [{ id, label, rated_kw | null }],
  tariff: { name: "TN HT-I A (FY2025-26)", billing_unit: "kWh" | "kVAh", energy_rs_per_unit,
            energy_rs_per_kvah,              // alias of energy_rs_per_unit, for older clients
            demand_rs_per_kva_month,         // 608
            demand_floor_share,              // 0.90: billable kVA = max(recorded MD, 90% of sanctioned)
            demand_floor_kva,                // 1,710 for 1,900 kVA sanctioned
            pf_penalty_below,                // 0.90 (assumption: 1% of the energy charge per 0.01 below)
            md_interval_min, source, note,   // note: "confirm against the current TNERC order"
            bands: [{ band, start_hour, end_hour, multiplier, label }],   // covers 0-24
            provenance },
  contract_demand_kva, shift: { start_hour, end_hour }, languages: ["ta","en","hi","kn","te"],
  furnace: { power_kw, power_supplies, tonnes_per_heat }, casting_yield }
```
TN bands: 22:00–05:00 night ×0.95, 06:00–10:00 and 18:00–22:00 peak ×1.25, other hours ×1.00.

### `GET /api/overview`
This is the wireframe's data.
```
{ now, date,
  kpis: Kpi[5],
  load: { resolution: "15min", points: SeriesPoint[],      // ts, incomer_kw, furnace_kw, other_kw (≤ now)
          plan: SeriesPoint[],                              // ts, plan_kw, furnace_plan_kw: rest of today, from today's MILP plan
          plan_source, bands: Band[], contract_demand_kw, provenance },
  annotations: [{ ts, label, kind: "waste" | "risk" | "heat" | "info" }],
  heats_today: { done: number, planned: number, in_peak: number },
  actions: Finding[3],                                      // ranked top 3 (this session's states)
  machine_health: [{ channel, label, status: "ok"|"warning"|"critical", note }],
  schedule: { plan_id, day, day_label, is_today, baseline: string[], optimised: string[], reference_feasible,
              saving_rs_day,                                // null when the reference is infeasible
              heats_moved_out_of_peak, heat_minutes, slot_minutes },
  passport: { actual_t_co2_per_t, cbam_embedded_t_co2_per_t, other_upstream_t_co2_per_t, indirect_t_co2_per_t, product, status_label, provenance } }
```
The savings tile is `id: "savings_month"`, labelled "Estimated savings on twin, last 30 days", with `delta_label` "±X% (90%, regression)". Its value is `null` when M&V has insufficient data. SEC and peak share use complete production days that pass the M&V data gate, as a ratio of sums on both sides. Peak share is kWh in the tariff's peak bands.

### `GET /api/timeseries?channels=a,b&start=&end=&res=1min|15min|1h|1d`
`{ resolution, columns: string[], points: SeriesPoint[], provenance }`. There is a 5,000-point cap; the server coarsens resolution if needed and says so in `resolution`.

### `GET /api/heats?start=&end=` (default: the last 7 days)
```
{ heats: [{ heat_id, heat_no, start, melt_end, end, kwh, kwh_melt, kwh_hold, hold_min, peak_kw,
            grade, tonnes, sec_kwh_per_t, in_peak: boolean, shift: "A"|"B",
            flag: null | "possible_merged" | "implausible_tonnage" | "missing_log" | "long_hold" | "high_sec",
            flags: string[],                 // all flags, most important first; flag = flags[0]
            target_sec_kwh_per_t, melt_benchmark_kwh_per_t }],
  by_grade: [{ grade, heats, mean_sec_kwh_per_t, sec_kwh_per_t,
               target_sec_kwh_per_t,         // practice target: FG260 600, SG500-7 625 kWh/t liquid
               melt_benchmark_kwh_per_t }],  // melting only: 560 / 585
  by_shift: [{ shift, heats, mean_sec_kwh_per_t, mean_hold_min }],
  trend: [{ date, mean_sec_kwh_per_t, mean_hold_min, heats }],         // the last 120 days, for the before/after chart
  flag_counts: { [flag]: number },
  flag_rules: { long_hold_min: 15, high_sec_ratio: 1.05, merged_sec_ratio: 1.6 },
  detection: { precision, recall, median_abs_kwh_err_pct, provenance: "simulated" },
  provenance }
```
`long_hold`: hold > 15 min. `high_sec`: SEC > 1.05 × the practice target. `possible_merged`: SEC > 1.6 × the melt benchmark.

### `GET /api/heats/{heat_id}`
`{ heat, trace: SeriesPoint[] /* ts, furnace_kw, 1-min */, phases: [{ name: "ramp"|"melt"|"hold"|"tap", start, end }], benchmark_sec_kwh_per_t /* practice target */, melt_benchmark_kwh_per_t, waste_kwh, waste_rs, waste_basis, provenance }`

### `GET /api/actions?status=open,assigned&window=today|24h|7d|30d` (default `24h`)
`{ actions: ActionCard[], totals: { open_rs_per_month, risk_rs_per_month, done_rs_per_month, open_root_causes, count_by_severity, basis }, window, provenance }`

Cards are grouped by `root_cause`. A card's `rs_per_month` is its largest occurrence estimate, not the sum. `open_rs_per_month` adds distinct opportunity root causes only; `risk_rs_per_month` carries the risks. A daily occurrence is priced once over its full-day evidence, even when the window starts mid-day.

- The demand spike is a risk: `(spike − max(other-day MD this month, 1,710 kVA floor)) × ₹608`, labelled "demand-charge risk if repeated".
- Cooling has one finding only (`cooling_after_run`): "Cooling ran X h after the last heat. Ask maintenance to check the after-run interlock against the furnace OEM's coil-cooling requirement." Nothing advises isolating cooling.
- Compressor leaks are priced during production-shift minutes only; night idle running is the `off_shift_idle` finding.
- On the TN tariff the PF finding is info-level, ₹0 while PF ≥ 0.90 ("no TN charge until PF < 0.90; raises kVA and losses").

### `POST /api/actions/{id}` with body `{ status, assignee?, note? }`
Updates every finding with the same root cause in the last 30 days (the whole group) for this session. Returns the updated `Finding` with `group_ids`.

### `GET /api/schedule/tomorrow`
### `POST /api/schedule/optimise` with body `{ n_heats?, buffer_max?, mould_stock0?, contract_demand_kva?, solar_kwp?, power_supplies?, peak_multiplier?, night_multiplier?, solar_multiplier? }`
```
{ plan_id,                 // 16 hex: hash of day + inputs + starts; stored server-side, immutable
  day, day_label: "Mon 30 Nov", next_production_day: "Next production day · Mon 30 Nov",
  rolled_from: string | null,   // the requested day, when it was a Sunday
  custom: boolean,
  inputs: { n_heats, heat_minutes, slot_minutes /* 10 */, buffer_max, mould_stock0, mould_rate_per_hour,
            contract_demand_kva, solar_kwp, power_supplies, tariff, multipliers },
  heat_cycle: { minutes /* 70 */, slots /* 7 */, melt_kw, hold_kw, profile_kw: number[],
                quantile, quantile_minutes, kwh_per_heat, basis },
  reference: { method: "tariff-blind feasible plan nearest the usual start hours", feasible: boolean, status,
               violations: string[], configured_starts: string[], configured_violations: string[] },
  result: ScheduleResult,  // engine; NaN → null; saving_rs null when the reference is infeasible;
                           // + reference_feasible, reference_violations, configured_violations, heat_slots, peak_furnace_kwh
  baseline_slots: [{ start, end, band, overlaps_peak }], optimised_slots: [{ start, end, band, overlaps_peak, ps }],
  load: SeriesPoint[],     // ts (10-min), base_kw, furnace_baseline_kw, furnace_optimised_kw, pv_kw
  bands: Band[],
  annual_saving_rs,        // null when the reference is infeasible
  provenance: "modelled" }
```
Each heat draws its per-slot profile (melt kW, hold kW, 0 kW for the tap). The contract-demand constraint and the cost use it. `baseline_*` is the reference ("Before") plan: a MILP under the same constraints with a flat tariff, minimising the distance of its sorted starts to the usual start hours. `configured_violations` lists why the raw configured hours are not a valid plan.

### `GET /api/mv`
```
{ status: "ok" | "insufficient_data", insufficient_reason: string | null,
  excluded_days: [{ date, reason }],   // < 95% meter coverage; production day without tonnage;
                                       // detected heats < 97% of furnace kWh; < 90% of heats logged
  model: { features, coef, intercept, n, r2, adj_r2, cv_rmse, nmbe, rho, n_effective, ashrae: { ..., label } } | null,
  fit_label: "Meets prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE ±10%)",
  labels: { result: "Estimated on twin", fit, rs_tile: "Estimated value of avoided electricity", kwh_band, method },
  baseline_period: { start, end, days }, reporting_period: { start, end, days },
  verified: { avoided_kwh, avoided_pct, avoided_rs, fractional_uncertainty_90, absolute_uncertainty_kwh_90, meets_50pct_rule },
  series: [{ date, phase, baseline, actual, saving, cum_saving, cum_lo, cum_hi }],    // usable complete days
  scatter: [{ date, liquid_t, kwh, phase }],
  by_measure: [{ measure, kwh_month, rs_month, method: "Sub-meter engineering estimate", days_before, days_after }],
  zero_capex: { share, invoice_rs_month, plant_keeps_rs_month, financed_capex_rs, recovery_months,
                cash_36m: { months: 36, plant_saving_rs, financier_receipts_rs, financier_net_rs, plant_keeps_rs }, basis },
  verified_saving_rs_month,            // null when insufficient
  verified_window: { start, end, days, avoided_kwh, kwh_30d_equivalent, uncertainty_pct_90 },
  reconciliation: { scenario: "tn_ht", modelled_kwh_month, verified_kwh_month, verified_share,
                    scheduling_cooling_interaction_kwh_yr: { round1, tn_ht }, tariff_measures, note } | null,
  real_data: { dataset, r2, cv_rmse, nmbe, ashrae, provenance: "measured" },
  provenance: "simulated" }
```
`verified_*` keys keep their names; the UI labels them "Estimated on twin". The uncertainty uses the ASHRAE autocorrelated form `(n/n′)(1 + 2/n′)`.

### `GET /api/carbon/products`
`[{ key: "sg_fitting" | "grey_fitting", product, cn_code, grade, cbam_covered, provenance }]`. SG500-7 → "Ductile-iron pipe fitting (EN-GJS-500-7)", CN 7307 19. FG260 → "Grey-iron pipe fitting", CN 7307 11.

### `GET /api/carbon/passport?period=last_30d|reporting|baseline&product=sg_fitting|grey_fitting` (default `sg_fitting`)
`CarbonPassport` (engine) + `{ heats: [{ heat_id, grade, t_co2_per_t_good }], monthly: [...], trend: [...], cbam: { covered, cn_code, note }, buyer_scope3_t_co2_per_t }`.

- The engine passport adds `other_upstream_t_co2_per_t`, `product_key`, `grade`, `title: "Illustrative supplier emissions worksheet"`, `coverage: { heats_matched, heats_detected, furnace_kwh, furnace_kwh_matched, furnace_kwh_unmatched, share_furnace_kwh_matched }` and `grid_ef_source`.
- `monthly: [{ month, t_co2_per_t_good, cbam_embedded_t_co2_per_t, other_upstream_t_co2_per_t, kwh_per_t, heats }]`; `trend: [{ week_start, phase, t_co2_per_t_good, cbam_embedded_t_co2_per_t, other_upstream_t_co2_per_t, kwh_per_t, heats, partial }]`.
- Heats are filtered to the product's grade. Auxiliary energy and LPG are allocated within each month across all matched heats by tonnes.
- CBAM precursors are CBAM goods only (pig iron). FeSi/FeSiMg are `other_upstream`: in the total, not in CBAM embedded. The heading screen excludes 7204 (scrap).
- Grid EF 0.675 t/MWh, "CEA CO₂ Baseline Database v22.0, FY2025-26 (verify)".
- An unknown product is 422.

### `GET /api/carbon/passport.pdf?period=…&product=…`
`application/pdf`: one page, deterministic, inline, named `UrjaLens_Carbon_Passport_<period>.pdf` (`UrjaLens_Carbon_Passport_<product>_<period>.pdf` for a non-default product).

### `GET /api/renewables` and `POST /api/renewables/plan` with body `{ kwp?, solar_share? }`
```
{ solar: { rows: [...solar_sweep rows], recommended_kwp, roof_limit_kwp, assumptions, provenance },
  selected: { kwp, gen_kwh, self_share, saving_rs_yr, payback_yr, npv_rs, t_co2_yr, at_roof_limit,
              zero_export: { saving_rs_yr, payback_yr },
              label?: "best tested size at the assumed roof limit" },
  day_profile: SeriesPoint[] /* ts, load_kw, pv_kw, 15-min, typical production day */,
  schedule_with_solar: { saving_rs_day_extra: number | null, optimised: string[], plan_id, status: "ok" | "unavailable", note },
  open_access: { eligible /* contract kVA x PF >= 100 kW */, supply: "solar", supply_hours: [9, 17], coverage_share,
                 covered_kwh_yr, grid_rs_per_kwh, landed_rs_per_kwh, landed_rs_per_kwh_note: "quote needed",
                 charges: [{ name, rs_per_kwh: number | null, source }], annual_saving_rs, t_co2_avoided_yr,
                 green_attributes_note, assumptions, ... },
  fuel_switch: { ..., cupola_vs_induction: { ..., break_even_grid_ef, break_even_coke_ratio, break_even_coke_note } },
  water: {...}, provenance: "modelled" }
```

### `GET /api/impact`
```
{ scenarios: [{ key: "tn_ht" | "round1", label, bill_rs, bill_saved_rs, bill_saved_pct, kwh_saved, kwh_saved_pct,
                 t_co2_saved, payback_months, conservative_bill_saved_rs, grid_ef_t_per_mwh, tariff, provenance }],
  tn: { summary, conservative, measures, baseline, urjalens, notes, tariff, grid_ef_t_per_mwh },   // primary
  round1: { summary, conservative, measures, tod_sensitivity, baseline, urjalens },                // legacy, reproducible
  measures: <tn measures>, scenarios_measures: { tn_ht: [...], round1: [...] },
  monte_carlo: { label: "5,000 of 5,000 assumed draws", tariff, basis, draws,
                 p10/p50/p90 per metric, histogram, prob_payback_under_12_months, inputs },   // on the TN config
  tornado: [...],
  ladder: [{ key: "round1_modelled" | "tn_modelled" | "monte_carlo" | "twin_estimated",
             label, value_rs_yr, low_rs_yr: number | null, high_rs_yr: number | null, basis, provenance }],
  scale: { plants: 1000, avg_plant_gwh: 2, gwh_yr, t_co2_yr, rs_crore_yr, kwh_saved_pct, bill_saved_pct,
           method, conservative: {...}, provenance },
  provenance: "modelled" }
```
Scale-up uses the Round-1 method: 1,000 plants × an average 2 GWh/yr cluster plant × the TN model's % saving.

### `GET /api/validation`
```
{ real_data: <analyse_uci output> + { mv: { r2, cv_rmse, nmbe, ashrae } },
  heat_detection: { precision, recall, f1, median_abs_kwh_err_pct, median_abs_hold_err_min, n_true },
  detectives: { by_type: { [type]: { total, detected, rate } }, overall },
  scheduler: { milp_equals_dp: boolean, cases_checked, production_solve_ms, production_status,
               reference_feasible, heat_cycle_minutes, slot_minutes },
  round1_reproduced: boolean,
  tests: { passed, total, run_at } | null,
  assumptions: [{ group, name, value, unit, provenance, source }] }
```

### `POST /api/ingest` with header `X-Api-Key`
Body `{ gateway_id, readings: [{ ts, <channel>: kW, … }] }` → `{ accepted, rejected, latest_ts, gateway_id, provenance }`. `provenance` is the `INGEST_PROVENANCE` setting (default `simulated`, because the demo simulator posts twin rows). It returns 403 when no key is configured, 401 without a valid key, and 422 on a schema error. It validates channel names against `config.ALL_COLUMNS`.

### `GET /api/whatsapp/webhook`
Meta verification: `hub.mode`, `hub.verify_token`, `hub.challenge`.

### `POST /api/whatsapp/webhook`
Meta inbound messages → bot → replies sent via the Graph API when `WHATSAPP_TOKEN` is set.

- It fails closed: 503 when `WHATSAPP_APP_SECRET` is not configured, and 401 unless `X-Hub-Signature-256` verifies with the bot package's `verify_signature`.
- Provider message IDs are de-duplicated, so a retried delivery is not processed twice. The response is `{ status, duplicates }`.
- Real users share the server-side `whatsapp` session.

### `POST /api/whatsapp/simulate`
Body `{ phone, text?, button_id?, lang? }` → `{ replies: BotMessage[], lang }`. This is the same bot code path as the webhook, in the caller's `X-Demo-Session`.

```ts
interface BotMessage {
  id: string; direction: "in" | "out"; ts: string; lang: string;
  text: string;                                   // may contain *bold* (WhatsApp markup)
  buttons?: { id: string; title: string }[];      // max 3, title ≤ 20 chars (WhatsApp limit)
  list?: { title: string; rows: { id: string; title: string; description?: string }[] };
  voice_note?: { url: string; duration_s: number } | null;
}
```

### `GET /api/whatsapp/messages?phone=` (`phone` required)
`{ messages: BotMessage[] }`: only this session's messages for that phone. In the web app, phone = session id.

### `POST /api/demo/reset`
Resets only this session's action states, bot memory and simulator messages → `{ status: "ok", session }`.

## BotData (Python, `api/urjalens_api/bot_data.py`)

The bot package codes against this protocol. `DemoBotData(state, now, session)` implements it.

- `tomorrow_plan(plan_id=None)` → `{ plan_id, day, day_label, rolled_from, starts, baseline_starts, saving_rs_day | None, heats_moved_out_of_peak, status, n_heats, heat_minutes, custom, reference_feasible, mould_ready: { initial_heats, per_hour }, provenance }`. Without an id it returns (and stores) the default next-production-day plan. An unknown id, or a plan for a day already past, returns `{ status: "unknown_plan", plan_id }`.
- `daily_brief(day=None)`: `date` is the last complete production day, so a Monday brief covers Saturday. `target_sec` = twin baseline SEC × (1357/1510), with `target_basis: "Round-1 furnace-practice target applied to the twin baseline"`. `wasted_rs` excludes risks. `verified_saving_rs_month` keeps its name and is null when M&V has insufficient data.
- `bill(month=None)` → month-to-date `{ month, days, kwh, kvah, md_kva, billable_kva, floor_kva, pf, energy_rs, demand_rs, pf_penalty_rs, total_rs, tariff_name, billing_unit, provenance: "simulated" }`. The demand charge is the full monthly charge on max(MD, floor).
- `actions(k)`: items carry `kind`.
- `live_status()`: `furnace_state` is "melting" above 35% of rated kW, "holding" at ≥ 40 kW, else "off". `furnace_kw` is the last 1-minute value.
- `log_heat(heat_no, grade, tonnes)`: unchanged.
- `store()` returns a view whose `get_meta`/`set_meta` keys are prefixed with the session.
