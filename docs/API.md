# UrjaLens API contract (v1)

This is the binding contract between `api/` (FastAPI) and `web/` (React). Every path is under `/api`, and every response is JSON unless noted.

The TypeScript types in `web/src/api/types.ts` and the pydantic models in `api/urjalens_api/schemas.py` must mirror this file. Change all three together.

## Conventions

- **Timestamps:** ISO-8601 with offset, in IST (`2026-11-03T14:30:00+05:30`). Dates are `YYYY-MM-DD`.
- **Units:** in the field name: `_kw`, `_kwh`, `_kva`, `_rs`, `_t`, `_pct` (a fraction, 0.154 = 15.4%), `_min`, `_h`.
- **Non-finite numbers:** sent as `null`, never `NaN` or `Infinity`.
- **Provenance:** every numeric block carries `"provenance": "simulated" | "measured" | "modelled" | "assumption"`. The UI shows it as a tag. Plain name → number maps are never tagged, so their keys can be iterated: `coef`, `vif`, `by_phase`, `by_reason`, `by_check`, `kwh_by_band`, `band_multipliers`, `multipliers`, `shares`, `ef_t_co2_per_t`, `peak_starts`, `count_by_severity` and the two inner maps of `furnace_kwh_by_band`.
- **Money basis:** the twin estimate is measured in ₹ and kWh over the **usable reporting days** (16 at `DEMO_AT`), always labelled with that count. The run-rate is the value per usable day × 30 (the **30-day equivalent**); it drives the Pro and Zero cash flows. The yearly figure on the savings ladder is weighted by the plant calendar instead: 300 production and 65 idle days a year. The conservative sensitivity treats the usable-day sum as a month ("excluded days earn nothing"). The 90% band is on kWh only (absolute, relative, range); no response carries a rupee band. Zero invoices its share of savings on usable days only. See `GET /api/mv` → `money` and `commercials`.
- **One PF assumption:** kW ↔ kVA conversions (the contract-demand line on the Overview, the scheduler's per-slot demand limit, the open-access kW proxy) use `cfg.urjalens.power_factor` (0.985), exposed as `plant.pf_assumption`, `overview.load.contract_demand_pf` and `schedule.inputs.power_factor`. Clients must not hard-code a PF.
- **Demo clock:** the twin dataset ends on the snapshot day (IST). The default `now` depends on the clock mode, reported by `GET /api/health` as `clock.mode`:
  - `frozen` (`DEMO_AT` set, e.g. `2026-11-28T20:05:00+05:30`): `now` is exactly `DEMO_AT` for every route, the PDF, the simulator and bot replies, plan expiry and share links. The public demo runs in this mode.
  - `date` (`DEMO_TODAY` set, no `DEMO_AT`): the snapshot day is fixed; `now` is the current IST minute, capped at that day's 23:59.
  - `live`: the snapshot day is today; `now` is the current IST minute and the snapshot rolls over at midnight.

  Readings after `now` are never returned. With `?at=<iso with offset>`, any endpoint is evaluated at an earlier instant inside the data range; in `frozen` mode an `at` later than `DEMO_AT` is a 422.
- **Data revision:** `data_revision` (`"r"` + 15 hex) identifies the data a response came from: a hash of the dataset generation inputs (snapshot day, config, engine sources, cache version), the heat-log state, the readings (ingest) and the app version. Health, plans, the carbon passport and the PDF (`X-UrjaLens-Revision` and `X-UrjaLens-At` headers) carry it. A share link should carry `at` and `data_revision`.
- **Demo sessions (server-issued):** `POST /api/demo/session` returns an opaque `token`. Send it as **`X-UrjaLens-Session: <token>`**.
  - Mutations require it: `POST /actions/{id}`, `POST /whatsapp/simulate` (this includes bot heat logs and bot plan approvals), `POST /schedule/approve` and `POST /demo/reset`. A missing token is **401** `{"detail", "error": "session_required", "header": "X-UrjaLens-Session", "issue": "POST /api/demo/session"}`; a forged, tampered or pre-restart token is 401 with `"error": "invalid_session"`. There is no shared fallback namespace.
  - Reads stay open. With a valid token, `/actions`, `/overview`, `/whatsapp/messages` and plans show that session's state; without one they show the read-only anonymous view (all actions open, no messages, public plans). An invalid token is 401 on reads too, so the client knows to request a new one.
  - Session state (action states, bot memory, heat-log previews, messages, the session's plans and approvals) lives under `"{session_id}|…"` keys. Real WhatsApp users share the server-side `whatsapp` session, which no token can name.
  - The token is `"<session_id>.<mac>"` with `session_id = "demo-" + 24 hex` (random) and `mac` = the first 32 hex of HMAC-SHA256(`SESSION_SECRET`, `session_id`). Clients treat it as opaque. Without `SESSION_SECRET` a random per-process secret is used, so tokens stop verifying when the process restarts (Cloud Run scale-to-zero); session data in the instance's SQLite is lost then anyway. The old `X-Demo-Session` header is ignored.
- **Public demo (`PUBLIC_DEMO=1`):** ingest and both WhatsApp webhook routes return 403 `{"detail": "… is disabled on the public demo"}`; bot heat logs are always previews.
- **Body size:** request bodies above 2 MiB are rejected with 413 `{"detail", "error": "payload_too_large"}`; the WhatsApp webhook limit is 128 KiB.
- **Tariff:** the live product uses "TNERC HT Tariff I (T.O. 7 of 2026)" (same rates as T.O. 6 of 2025; symbol `TN_HT_2025_26`, kWh billing, tiered PF rule). The proposed peak bands are a named scenario only (`impact.proposed_bands`, the sensitivity row `proposed_bands`); the live preset is unchanged. The Round-1 illustrative kVAh tariff (`ROUND1_TARIFF`) is used only for the legacy reproduction (`impact.round1`, the `round1` scenario and ladder rung).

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
  evidence: { start: string; end: string; channel: string; kwh: number | null; detail: string;
              heat_id: string | null; meta: Record<string, unknown> }[];   // heat_id/meta: holding evidence (heat's own SEC vs target)
  status: ActionStatus; assignee: string | null;
  kind: "opportunity" | "risk" | "question";  // risks and questions are never added to open totals
  to_confirm_rs: number;              // questions only (else 0): that day's amount, in no total until the plant confirms it
  provenance: Provenance;
}

interface ActionCard extends Finding {  // /api/actions: one card per root cause
  occurrences: number;                  // findings merged into this card (in the window)
  first_seen: string; last_seen: string;  // ISO dates
  group_ids: string[];                  // every finding id in the card; POST on any of them updates all
  occurrences_28d: number | null;       // recurrence behind the Rs/month estimate
  price_basis: string;                  // "latest occurrence's trailing 28-day estimate"
}

interface SeriesPoint { ts: string; [column: string]: number | string | null; }

interface Band { start: string; end: string; band: "peak" | "night" | "solar" | "normal"; multiplier: number; label: string; }
// labels: "Peak ×1.25", "Night ×0.95", "Normal" (TN); "Solar ×0.90", "Peak ×1.20" (Round-1)
```

## Endpoints

### `GET /api/health`
```
{ status: "ok", version, data_start, data_end, now, readings_rows, dataset: "twin-v1",
  clock: { mode: "frozen" | "date" | "live", at, demo_at: string | null, demo_today: string | null },
  data_revision, public_demo: boolean, heat_log_mode: "preview" | "commit", warm_start: boolean, startup_ms }
```
It takes the request lock (it waits behind a running solve).

### `GET /api/health/live`
`{ status: "ok" }`. Liveness only: no request lock, no snapshot access. The Docker `HEALTHCHECK` uses it.

### `POST /api/demo/session`
No body, no token needed. → `{ token, session_id, header: "X-UrjaLens-Session", clock, data_revision, heat_log_mode }`. Stateless (nothing is written). The web app keeps `token` (for example in sessionStorage), sends it on every request, uses `session_id` as the simulator phone, and requests a new token after a 401.

### `GET /api/plant`
```
{ name, city, state, description, timezone,
  channels: [{ id, label, rated_kw | null }],
  tariff: { name: "TNERC HT Tariff I (T.O. 7 of 2026)", billing_unit: "kWh" | "kVAh", energy_rs_per_unit,
            energy_rs_per_kvah,              // alias of energy_rs_per_unit, for older clients
            demand_rs_per_kva_month,         // 608
            demand_floor_share,              // 0.90: billable kVA = max(recorded MD, 90% of sanctioned)
            demand_floor_kva,                // 1,710 for 1,900 kVA sanctioned
            pf_penalty_below,                // 0.90
            pf_penalty_tiers: [{ pf_at_or_above, rs_share_per_point }],   // NEW: [0.85, 0.01], [0.75, 0.015], [0, 0.02]
            pf_rule: string | null,          // NEW: plain text of the tiered rule (whole deficit from 0.90)
            green_energy_premium_share,      // NEW: 0.10 (para 3.1.1.12 green energy certificate)
            status,                          // NEW: "In force: T.O. 7 of 2026"
            md_interval_min, source, note,   // source cites the order's paras; note: CPI clause, "confirm the billed rate"
            bands: [{ band, start_hour, end_hour, multiplier, label }],   // covers 0-24
            provenance },
  contract_demand_kva, shift: { start_hour, end_hour }, languages: ["ta","en","hi","kn","te"],
  furnace: { power_kw, power_supplies, tonnes_per_heat }, casting_yield,
  pf_assumption: { power_factor /* 0.985 */, contract_demand_kw /* 1,871.5 */, basis } }   // NEW
```
TN bands: 22:00–05:00 night ×0.95, 06:00–10:00 and 18:00–22:00 peak ×1.25, other hours ×1.00.

### `GET /api/overview`
This is the wireframe's data.
```
{ now, date,
  kpis: Kpi[5],                                             // sec tile is whole reporting period vs baseline; secondary_value is last 7 days
  sec_comparison: { primary: { window, value, baseline_value, improvement_pct, days, baseline_days },
                    last_7d: { window, value, baseline_value, improvement_pct, days, baseline_days }, provenance },
  uncounted_days: UncountedDay[],                           // recent/reporting excluded days with missing heats and prompt
  lead_heat: LeadHeat | null,                               // NEW: the scripted long-hold heat, once it has ended
  load: { resolution: "15min", points: SeriesPoint[],      // ts, incomer_kw, furnace_kw, other_kw (≤ now)
          plan: SeriesPoint[],                              // ts, plan_kw, furnace_plan_kw: rest of today, from today's MILP plan
          plan_source, bands: Band[], contract_demand_kw,   // = contract kVA x contract_demand_pf
          contract_demand_pf, contract_demand_basis,        // NEW: the one PF assumption (0.985)
          provenance },
  annotations: [{ ts, label, kind: "waste" | "risk" | "heat" | "info" }],
  heats_today: { done: number, planned: number, in_peak: number },
  actions: Finding[3],                                      // ranked top 3 (this session's states)
  machine_health: [{ channel, label, status: "ok"|"warning"|"critical", note }],
  schedule: { plan_id, day, day_label, is_today, baseline: string[], optimised: string[], reference_feasible,
              saving_rs_day,                                // null when the reference is infeasible
              heats_moved_out_of_peak, heat_minutes, slot_minutes,
              napkin },                                     // NEW: explanation.napkin of today's plan, or null
  passport: { actual_t_co2_per_t, cbam_embedded_t_co2_per_t, other_upstream_t_co2_per_t, indirect_t_co2_per_t, product, status_label, provenance },
  action_totals: <GET /api/actions totals for this session, 24 h> }   // NEW: "4 opportunity root causes, 1 risk, ..."

interface LeadHeat {
  heat_id, heat_no, grade, start, hold_start, hold_end,   // H2 "20261128-02": 07:13, hold 08:07–08:43 at DEMO_AT
  hold_min /* 36 */, practice_hold_min /* 7 */, kwh /* 924 */, tonnes, sec_kwh_per_t /* 625 */, target_sec_kwh_per_t /* 600 */,
  excess_kwh, excess_rs /* ₹455: furnace kW in the holding-excess windows x each minute's ToD rate */,
  excess_windows: [{ start, end, kwh }], cause_rs_per_month /* ₹2,367: the grouped card's trailing 28-day price */,
  action_id, owner_role: "production", site_sec_kwh_per_t_good, baseline_site_sec_kwh_per_t_good,
  excess_basis, cause_basis, text, scenario_note /* "In this scenario the twin injected a mould delay; ..." */, provenance }
```
The savings tile is `id: "savings_month"`. **Changed in N3:** label "Estimated savings on twin, {N} usable days"; `value` = `mv.money.measured_rs` in lakh; `context` gives the 30-day equivalent and the exclusion sentence; `delta_label` is kWh only ("17,546 kWh; 90% range 17,007–18,086 kWh"), with no ± and no rupee band. The carbon tile reads the canonical worksheet ("Last 30 full days"). Its value is `null` when M&V has insufficient data. SEC and peak share use complete production days that pass the M&V data gate, as a ratio of sums on both sides. Peak share is kWh in the tariff's peak bands.

### `GET /api/timeseries?channels=a,b&start=&end=&res=1min|15min|1h|1d`
`{ resolution, columns: string[], points: SeriesPoint[], provenance }`. There is a 5,000-point cap; the server coarsens resolution if needed and says so in `resolution`.

### `GET /api/heats?start=&end=` (default: the last 7 days)
```
{ heats: [{ heat_id, heat_no, start, melt_end, end, kwh, kwh_melt, kwh_hold, hold_min, peak_kw,
            grade, tonnes, sec_kwh_per_t, in_peak: boolean, shift: "A"|"B",
            flag: null | "possible_merged" | "possible_split" | "implausible_tonnage" | "missing_log" | "long_hold" | "high_sec",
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
`long_hold`: hold > 15 min. `high_sec`: SEC > 1.05 × the practice target. `possible_merged`: SEC > 1.6 × the melt benchmark. `possible_split`: SEC < 0.70 × the melt benchmark, which suggests one heat was detected as two.

### `GET /api/heats/{heat_id}`
`{ heat, trace: SeriesPoint[] /* ts, furnace_kw, 1-min */, phases: [{ name: "ramp"|"melt"|"hold"|"tap", start, end }], benchmark_sec_kwh_per_t /* practice target */, melt_benchmark_kwh_per_t, waste_kwh, waste_rs, waste_basis, provenance }`

### `GET /api/actions?status=open,assigned&window=today|24h|7d|30d` (default `24h`)
`{ actions: ActionCard[], totals: { open_rs_per_month, risk_rs_per_month, done_rs_per_month, open_root_causes, opportunity_root_causes, risk_root_causes, information_items, questions, to_confirm_rs, open_cards, text, count_by_severity, basis }, window, provenance }`

**Peak melting is a question (23 Dec 2026).** `peak_melting` findings have `kind: "question"`, `rs_per_month: 0` and `params.rs_per_occurrence: 0`. `title` names the heats that ran in peak hours; `body` and `params.question` ask the supervisor whether they could have moved. The meter cannot tell. `to_confirm_rs` is that day's amount: the gap to a simplified plan for the whole day, not a checked saving for one heat. `params.moved_heats` lists the heats that plan would move. The amount is never in open, done, wasted, monthly or annual figures. `totals.questions` counts the open question cards and `totals.to_confirm_rs` adds their latest day's amounts.

**Changed in N3:** `open_root_causes` now counts opportunity root causes with a positive estimate only (it equals `opportunity_root_causes`); `risk_root_causes` and `information_items` (₹0 cards) are separate; `open_cards` is the number of open cards of every kind; `text` is the display sentence ("4 opportunity root causes, 1 risk, 1 Rs 0 information item"). Cards are grouped by `root_cause`. A card's `rs_per_month` is the **latest occurrence's trailing 28-day estimate** (`price_basis`), so the 24 h and 30 d views show the same price; the price, reason text and params come from one occurrence. Holding evidence carries `heat_id` and `meta` (the heat's own SEC vs its grade practice target). `open_rs_per_month` adds distinct opportunity root causes only; `risk_rs_per_month` carries the risks. A daily occurrence is priced once over its full-day evidence, even when the window starts mid-day.

- The demand spike is a risk: `(spike − max(other-day MD this month, 1,710 kVA floor)) × ₹608`, labelled "demand-charge risk if repeated".
- Cooling has one finding only (`cooling_after_run`): "Cooling ran X h after the last heat. Ask maintenance to check the after-run interlock against the furnace OEM's coil-cooling requirement." Nothing advises isolating cooling.
- Compressor leaks are priced during production-shift minutes only; night idle running is the `off_shift_idle` finding.
- On the TN tariff the PF finding is info-level, ₹0 while PF ≥ 0.90 ("no TN charge until PF < 0.90; raises kVA and losses").

### `POST /api/actions/{id}` with body `{ status, assignee?, note? }` (session token required)
Updates every finding with the same root cause in the last 30 days (the whole group) for this session. Returns the updated `Finding` with `group_ids`.

### `GET /api/schedule/tomorrow`
### `GET /api/schedule/approval?plan_id=<16 hex>` (NEW)
Read-only approval state of one exact plan in the caller's session scope, so the Scheduler can show an approval made on the supervisor's phone: `{ plan_id, approved, status: "approved"|"not_approved"|"unknown_plan", day, approved_at, approved_by /* the phone (simulator: the session id) or the dashboard's approved_by */, other_plan_approved, expires_at, data_revision, reason?, message?, provenance }`. 422 for a malformed id.

### `POST /api/schedule/optimise` with body `{ n_heats?, buffer_max?, mould_stock0?, contract_demand_kva?, solar_kwp?, power_supplies?, peak_multiplier?, night_multiplier?, solar_multiplier? }`
`GET /schedule/tomorrow` is open; its default plan is stored in the public scope, or the caller's scope when a token is sent. `POST /schedule/optimise` runs the solver and needs the session token (401 without it); its plan is stored in that session's scope. A session sees its own plans and public plans.
```
{ plan_id,                 // 16 hex: hash of day, data_revision, every displayed input, the base load, PV,
                           // the full heat cycle, the reference plan, the chosen starts and the valuation
  data_revision,           // the revision the plan was computed from
  expires_at,              // the first planned start; approval after it fails ("expired")
  input_key,               // hash of day + displayed inputs: plans sharing it supersede each other
  day, day_label: "Mon 30 Nov", next_production_day: "Next production day · Mon 30 Nov",
  rolled_from: string | null,   // the requested day, when it was a Sunday
  custom: boolean,
  inputs: { n_heats, heat_minutes /* 75 */, slot_minutes /* 5 */, buffer_max, mould_stock0, mould_rate_per_hour,
            mould_sets_per_hour,                 // NEW, = mould_rate_per_hour
            mould_supply: "fixed" | "matched_to_heat_count",   // NEW: matched whenever the request sets n_heats
            mould_basis,                         // NEW: disclosure text, e.g. "Mould supply matched to the heat count: 10 sets over 16 h = 0.625 sets/h."
            contract_demand_kva, power_factor /* 0.985 */, contract_demand_kw, pf_basis,   // NEW: the one PF assumption
            solar_kwp, power_supplies, tariff, multipliers },
  heat_cycle: { minutes /* 75 */, slots /* 15 */, melt_kw, hold_kw, profile_kw: number[],
                quantile, quantile_minutes /* 71 */, kwh_per_heat /* 905.25 */,
                melt_slots, hold_slots, tap_slots, rounding: "up", rounding_policy,   // NEW: "p75 71.0 min rounded up to 15 x 5 min = 75 min"
                basis },
  explanation: {           // NEW, null when there is no feasible plan and reference
    heats_moved_out_of_peak, peak_starts: { reference, optimised },
    furnace_kwh_by_band: { reference: { peak, normal, ... }, optimised: {...} },
    peak_kwh_moved /* 580 */, heat_equivalents_moved, kwh_per_heat, rs_per_kwh,
    terms: [{ band, kwh_moved_out, multiplier, rs, text }], band_terms_rs, other_rs, saving_rs,
    napkin,                // "0 heat start(s) moved out of peak; 580.0 kWh ... = Rs 1,088/day"
    text, provenance } | null,
  infeasible: { status, n_heats, heat_minutes, shift_minutes, reason, mould_basis, provenance } | null,   // NEW
                           // e.g. 13 heats: "13 heats x 75 min = 975 min of furnace time exceeds the 960-minute shift on 1 supply"
  reference: { method: "tariff-blind feasible plan nearest the usual start hours", feasible: boolean, status,
               violations: string[], configured_starts: string[], configured_violations: string[] },
  result: ScheduleResult,  // engine; NaN → null; saving_rs null when the reference is infeasible;
                           // + reference_feasible, reference_violations, configured_violations, heat_slots, peak_furnace_kwh
  baseline_slots: [{ start, end, band, overlaps_peak }], optimised_slots: [{ start, end, band, overlaps_peak, ps }],
  load: SeriesPoint[],     // ts (5-min), base_kw, furnace_baseline_kw, furnace_optimised_kw, pv_kw
  bands: Band[],
  annual_saving_rs,        // null when the reference is infeasible
  provenance: "modelled" }
```
**Mould supply.** `GET /schedule/tomorrow` and an optimise request without `n_heats` use the configured fixed supply (0.75 sets/h). A request that sets `n_heats` plans the mould line matched to that count (n / 16 h) and says so in `inputs.mould_supply` and `inputs.mould_basis`, so the heats control never silently changes a fixed line. A count that cannot be planned returns `result.status: "infeasible"`, `result.cost_rs: null`, `annual_saving_rs: null` and an `infeasible.reason`; nothing is stored. The status code is still 200.

Each heat draws its per-slot profile (melt kW, hold kW, 0 kW for the tap). The contract-demand constraint and the cost use it. `baseline_*` is the reference ("Before") plan: a MILP under the same constraints with a flat tariff, minimising the distance of its sorted starts to the usual start hours. `configured_violations` lists why the raw configured hours are not a valid plan.

Stored plans: the exact plan summary, its revision, expiry, scope and the clock instant it was computed at. Among plans with the same scope, day and `input_key`, the one computed at the latest instant is current and the others are superseded (a replay at an earlier `at` never supersedes a newer plan). Plans are purged 3 days (wall clock) after they were last served, and at most 2,000 are kept; serving a plan again re-stores it.

### `GET /api/schedule/sensitivity`  (NEW)
The ₹/day sensitivity of the default next-day plan, one input changed at a time against each case's own feasible reference (engine `scheduler.sensitivity`, static after-practice base-load forecast):
```
{ status: "ok" | "pending", day /* plan day, e.g. "2026-11-30" */, slot_minutes, reference, basis, base_load,
  rows: [{ group: "default" | "cycle" | "heats" | "heats_matched" | "mould_stock" | "proposed_bands",
           label, value, status, feasible, reference_feasible, saving_rs_day: number | null,
           heats_moved_out_of_peak, peak_kwh_moved, cycle_min, n_heats, mould_stock0, mould_sets_per_hour, solve_ms, note }],
  cache_key, computed_ms, cache: "computed" | "stored", data_revision, provenance: "modelled" }
```
It takes several seconds (8.5 s in the saved evidence, field `computed_ms`) and is computed **once per snapshot** (the key hashes the config, engine sources and day; readings and heat-log edits do not change its inputs), then kept in memory and in the store. `python -m urjalens_api.demo` (the Docker prebuild) bakes it in; `SENSITIVITY_WARMUP=1` computes it in a background thread at startup. The route never holds the request lock, so other requests are served while it computes; concurrent first callers wait for one run. `/api/validation` reports `sensitivity.status: "pending"` until it exists. At `DEMO_AT`: default ₹1,088; cycle 70/75/80 ₹1,682 / ₹1,088 / ₹0; fixed supply 10–13 heats infeasible / ₹1,088 / ₹1,088 / infeasible; matched ₹3,545 / ₹2,604 / ₹1,088 / infeasible; stock 1–4 ₹1,119 ×3 / ₹1,088; proposed bands ₹1,257.

### `POST /api/schedule/approve` with body `{ plan_id, approved_by? }` (session token required)
Approves one exact plan for this session, judged by the dispatch clock (`DEMO_AT` when frozen).
- 200 `{ status: "approved" | "already_approved", approved: true, plan_id, day, approved_at, approved_by, replaces: string | null, data_revision, expires_at }`. Approving the approved plan again changes nothing (idempotent); approving another plan for the same day replaces it (`replaces`).
- 404 `{ detail, status: "unknown_plan", reason: "unknown", approved: false }` for an id this session cannot see.
- 409 `{ detail, status: "unknown_plan", reason: "stale" | "expired" | "superseded", superseded_by, approved: false }`. `stale`: the data revision changed. `expired`: the first planned start has passed. `superseded`: a newer plan for the same day and inputs exists.

### `GET /api/mv`
```
{ status: "ok" | "insufficient_data", insufficient_reason: string | null,
  excluded_days: [{ date, reason, code, check: "meter" | "heat-data", phase, unresolved_minutes, missing_weight_count }],
  uncounted_days: UncountedDay[],   // reporting excluded days (or last 7 completed if none), newest first
  exclusions: { total, by_phase: { baseline, adoption, reporting }, by_reason: { [code]: n }, by_check, text },
                                       // text: "39 days excluded by meter or heat-data checks (13 in reporting)"
  model: { features, coef, intercept, n, r2, adj_r2, cv_rmse, nmbe, rho, n_effective, ashrae: { ..., label },
           vif: { [driver]: number }, lag1_pairs, rho_method: "calendar-adjacent days" } | null,   // vif/lag1_pairs/rho_method NEW
  fit_label: "Meets prototype daily fit criteria (CV(RMSE) ≤ 25%, NMBE ±10%)",
  labels: { result: "Estimated on twin", fit, rs_tile: "Estimated value of avoided electricity", kwh_band, method,
            rs_basis /* "Rs 144,361 over 16 usable reporting days" */, kwh_range, exclusions, twin },   // last four NEW
  baseline_period: { start, end, days }, reporting_period: { start, end, days },
  verified: { avoided_kwh, avoided_pct, avoided_rs, fractional_uncertainty_90, absolute_uncertainty_kwh_90, meets_50pct_rule,
              kwh_band_90: { absolute_kwh, relative }, kwh_range_90: { low, high }, days, uncertainty_basis },   // last four NEW
  holdout: { status, train_days, test_days, features, training_cv_rmse, out_of_sample_cv, out_of_sample_bias,
             train_period, test_period, formulas } | null,                                       // NEW: twin chronological holdout
  money: Money | null,                                                                          // NEW
  commercials: Commercials,                                                                     // NEW
  series: [{ date, phase, baseline, actual, saving, cum_saving, cum_lo, cum_hi }],    // usable complete days
  scatter: [{ date, liquid_t, kwh, phase }],
  by_measure: [{ measure, kwh_month, kwh_30d /* NEW, same value */, rs_month, method: "Sub-meter engineering estimate",
                 normalisation /* NEW */, days_before, days_after, note }],
  zero_capex: { share, invoice_rs_month, plant_keeps_rs_month, financed_capex_rs /* 15,00,000 */, recovery_months,
                cash_36m: { months: 36, plant_saving_rs, financier_receipts_rs, financier_net_rs, plant_keeps_rs },
                saving_rs_month, basis_label: "30-day equivalent", conservative: <same shape>, lender_downside, invoice_rule, basis },
  phase_statistics: { phases: { baseline | adoption | reporting: { days, production_days, heats, heats_per_day, liquid_t_per_day,
                      good_t_per_day, starts_before_shift, ends_after_shift, mean_hold_min, heats_over_nominal_cycle } },
                      nominal_cycle_min, casting_yield, yield_label, shift, over_cycle_rule, wording },   // NEW
  verified_saving_rs_month,            // = money.measured_rs (the bot brief keeps this name); null when insufficient
  verified_window: { start, end, days, avoided_kwh, kwh_30d_equivalent, rs_30d_equivalent /* NEW */, uncertainty_pct_90 },
  reconciliation: Reconciliation | null,
  real_data: { dataset, r2, cv_rmse, nmbe, ashrae, holdout, wording, cv_rmse_label, provenance: "measured" },   // holdout/wording/cv_rmse_label NEW
  provenance: "simulated" }

interface Money {          // all over the usable reporting days (verified.days)
  days /* 16 */, measured_rs /* 1,44,361 */, measured_kwh /* 17,546 */, measured_label,
  kwh_band_90: { absolute_kwh, relative }, kwh_range_90: { low, high }, kwh_range_label,
  run_rate_rs_30d /* 2,70,676 */, run_rate_kwh_30d, run_rate_label: "Unweighted 30-day equivalent (12 prod + 4 idle usable days)", run_rate_formula,
  annual_rs_yr /* 31.8 L */, annual_kwh_yr, annualisation: "Calendar-weighted: 300 production + 65 idle days/yr (17.8% idle, plant calendar mix)",
  unweighted_annual_rs_yr /* 32.9 L: 30-day equivalent x 365/30 */, unweighted_annual_kwh_yr, calendar_weighted_rs_30d,
  sample_mix, production_only /* 12 days, 5.86% */, idle_only /* 4 days */, calendar_mix,
  conservative_rs_month /* = measured_rs */, conservative_rs_yr, conservative_change /* -46.7% */, conservative_label,
  rupee_band: null, band_note, invoice_rule, basis, scope, provenance }

interface Commercials {    // twin energy savings only; identical in /api/mv and /api/impact
  status: "ok" | "insufficient_data", basis_label: "30-day equivalent", run_rate_rs_month, conservative_rs_month,
  capex: { all_in_rs /* 32 L */, savings_bundle_plus_full_kit_rs /* 15 L */, zero_financed_rs /* 15 L */, kit_installed_rs, savings_bundle_rs, compliance_rs, label },
  pro: { run_rate: ProCase, conservative: ProCase, headline: "payback_months_all_in", basis },
  zero: { run_rate: ZeroCase, conservative: ZeroCase, principal_rs, funds: ["kit", "savings_bundle"], basis },
  lender_downside: { run_rate: <annual.lender_downside>, conservative: <same>, shortfall: 0.2 },
  invoice_rule, scope, provenance }
ProCase  = { saving_rs_month, saas_rs_month, net_rs_month, payback_months_all_in, payback_months_savings_bundle,
             cash_36m: { months, net_saving_rs, net_after_all_in_rs, net_after_savings_bundle_rs } }
ZeroCase = { saving_rs_month, share, invoice_rs_month, plant_keeps_rs_month, financed_capex_rs, recovery_months,
             cash_36m: { months, plant_saving_rs, financier_receipts_rs, financier_net_rs, plant_keeps_rs } }
// annual.lender_downside: { principal_rs, funds, share_of_savings, months, saving_rs_month,
//   base: { shortfall, receipts_rs_month, receipts_rs_total, recovery_months, surplus_rs, recovers_principal },
//   downside: <same, 20% shortfall>, break_even_shortfall, basis }

interface Reconciliation { // one convention: per 30 days (annual model x 30/365; twin per usable day x 30)
  scenario: "tn_ht", period, days,
  modelled_kwh_30d, modelled_operational_kwh_30d, modelled_scheduling_cooling_kwh_30d,   // NEW split (annual.scheduler_bridge)
  verified_kwh_30d, verified_share, verified_share_of_operational,
  energy_measures_rs_30d_modelled, verified_rs_30d,
  modelled_kwh_month, verified_kwh_month, energy_measures_rs_month_modelled, verified_rs_month,   // legacy names, same per-30-day values
  scheduling_cooling_interaction_kwh_yr: { round1, tn_ht }, scheduling_cooling_interaction_rs_yr,
  tariff_measures: [{ measure, rs_30d_modelled, rs_month_modelled, verified_by }], note }
```
**Changed in N3:** `verified_saving_rs_month` and `verified_rs_month` no longer mix bases: the first is the measured usable-day value, the second the 30-day equivalent. `zero_capex` now uses the 30-day equivalent and the ₹15 L principal (was the sum over the usable days, and kit + retrofit). `by_measure` is normalised: furnace = (baseline − reporting furnace kWh/t liquid) × reporting liquid t per 30 days; other channels by production / non-production day type. Boot and route share one guarded path (`demo.gated_mv_fit` → engine `mv.gated_savings`), and production status comes from the calendar and the heat log (`aggregate.daily_summary(..., heat_log=)`). The UI labels `verified_*` "Estimated on twin". The uncertainty uses the ASHRAE autocorrelated form `(n/n′)(1 + 2/n′)`.

### `GET /api/carbon/products`
`[{ key: "sg_fitting" | "grey_fitting", product, cn_code, grade, cbam_covered, cn_note, provenance }]`. SG500-7 → "Ductile-iron pipe fitting (EN-GJS-500-7)", CN **7307 19 90** (why: [SOURCES_R2.md](submission/SOURCES_R2.md) section 2). FG260 → "Grey-iron pipe fitting", CN **7307 11 90** (8-digit; classification to be confirmed by a customs broker, `cn_note`).

### `GET /api/carbon/passport?period=last_30d|reporting|baseline&product=sg_fitting|grey_fitting&data_revision=` (default `sg_fitting`)
**Changed in N3:** every period is full closed days. `last_30d` is `carbon.closed_day_period(now, 30)`: the 30 days ending at local midnight on or before the clock (29 Oct–28 Nov 00:00 at `DEMO_AT`); `baseline` and `reporting` end at the earlier of the phase end and today's midnight. The page, the PDF and the share link therefore show the same numbers for one clock and revision. New fields: `period`, `period_label` ("Last 30 full days: 29 Oct 2026 00:00 to 28 Nov 2026 00:00 IST (end exclusive)"), `share: { pdf_url, json_url, at, data_revision, period, product, note }` (links carry `at` and `data_revision`), and from the engine `passport_id` (includes the revision), `data_revision`, `cn_note`, `charge_mix: { grade, label, shares, ef_t_co2_per_t, pig_iron_ef_note }`, `pig_iron_lever: { text, formula, ... }`, `default_comparison: { cn_code, year, markup, default_t_co2e_per_t, default_with_markup_t_co2e_per_t, ratio_default_to_worksheet, difference_t_co2e_per_t, source, jurisdiction, free_allocation_adjustment, importer_threshold_t_per_year, certificate_sales_from, first_declaration_by, caveat, ... }`, `direct_inventory: [{ source, included, t_co2, t_co2_per_t_good, basis }]`, and `coverage.aux_kwh_unallocated`, `unallocated_months`, `lpg_t_co2_unallocated`. A `data_revision` that differs from the current one is 409.
`CarbonPassport` (engine) + `{ heats: [{ heat_id, grade, t_co2_per_t_good }], monthly: [...], trend: [...], cbam: { covered, cn_code, note }, buyer_scope3_t_co2_per_t }`.

- The engine passport adds `other_upstream_t_co2_per_t`, `product_key`, `grade`, `title: "Illustrative supplier emissions worksheet"`, `coverage: { heats_matched, heats_detected, furnace_kwh, furnace_kwh_matched, furnace_kwh_unmatched, share_furnace_kwh_matched }` and `grid_ef_source`.
- **Heats left out (23 Dec 2026):** a heat flagged `possible_split` or `possible_merged` (the meter and the pour log disagree) gets no product emissions: it is not in `heats`, `monthly`, `trend`, `good_t`, the averages or the PDF. Auxiliary energy and LPG are allocated first, so other heats' figures do not move. `coverage` adds `heats_unreconciled`, `furnace_kwh_unreconciled`, `tonnes_unreconciled`, `aux_kwh_unreconciled`, `lpg_t_co2_unreconciled` and `excluded_heats: [{ heat_id, start, start_time, grade, flag, kwh, tonnes, kwh_per_t, unweighed_neighbours, reason }]`, for all grades. `heats_matched` and `furnace_kwh_matched` count reconciled heats only; `furnace_kwh_unmatched` is the rest of the furnace energy and includes `furnace_kwh_unreconciled`. `data_quality.heats_unreconciled` counts this grade. The other half of a split has no weight, so it never had a figure; it is listed in `unweighed_neighbours`.
- `monthly: [{ month, t_co2_per_t_good, cbam_embedded_t_co2_per_t, other_upstream_t_co2_per_t, kwh_per_t, heats }]`; `trend: [{ week_start, phase, t_co2_per_t_good, cbam_embedded_t_co2_per_t, other_upstream_t_co2_per_t, kwh_per_t, heats, partial }]`.
- Heats are filtered to the product's grade. Auxiliary energy and LPG are allocated within each month across all matched heats by tonnes.
- CBAM precursors are CBAM goods only (pig iron). FeSi/FeSiMg are `other_upstream`: in the total, not in CBAM embedded. The heading screen excludes 7204 (scrap).
- Grid EF 0.675 t/MWh, "CEA CO2 Baseline Database v22.0, Table S (FY2025-26 weighted average 0.675 t CO2/MWh)".
- An unknown product is 422.
- The response also carries `at` (the clock it was computed at) and `data_revision`.

### `GET /api/carbon/passport.pdf?period=…&product=…&data_revision=`
`application/pdf`: one page, deterministic, inline, named `UrjaLens_Carbon_Passport_<period>.pdf` (`UrjaLens_Carbon_Passport_<product>_<period>.pdf` for a non-default product). Headers `X-UrjaLens-At`, `X-UrjaLens-Revision`, `X-UrjaLens-Passport-Id` (NEW, equals the JSON `passport_id`) and `X-UrjaLens-Period` (NEW, `"<period_start>/<period_end>"`) pin it to the clock, revision and period. A stale `data_revision` is 409.

### `GET /api/renewables` and `POST /api/renewables/plan` with body `{ kwp?, solar_share? }`
```
{ solar: { rows: [...solar_sweep rows], recommended_kwp, roof_limit_kwp, assumptions, provenance },
  selected: { kwp, gen_kwh, self_share, saving_rs_yr, payback_yr, npv_rs, t_co2_yr, at_roof_limit,
              zero_export: { saving_rs_yr, payback_yr },
              label?: "best tested size at the assumed roof limit" },
  day_profile: SeriesPoint[] /* ts, load_kw, pv_kw, 15-min, typical production day */,
  schedule_with_solar: { saving_rs_day_extra: number | null, optimised: string[], plan_id, status: "ok" | "unavailable", note },
  open_access: { eligible /* contract kVA x PF >= 100 kW */, supply: "solar", supply_hours: [9, 17], coverage_share,
                 dispatch: "residual",           // NEW: dispatched against the residual reporting load (no rooftop here)
                 rooftop_kwp, residual_note, covered_kwh_yr, grid_rs_per_kwh /* load-weighted, 7.714 */, avoided_rate_basis,
                 wheeling_rs_per_kwh /* 1.04 */, css_rs_per_kwh /* 1.99 */, additional_surcharge_rs_per_kwh /* 0.63 */,
                 break_even_generator_rs_per_kwh /* 4.68 */, break_even_generator_with_as_rs_per_kwh /* 4.05 */, break_even_note,
                 co2: { attributes_retired_t_yr, attributes_not_retired_t_yr: 0, note },
                 landed_rs_per_kwh_note: "quote needed", charges: [{ name, rs_per_kwh, source }], t_co2_avoided_yr,
                 green_attributes_note, assumptions, ... },
                 // REMOVED: annual_saving_rs, annual_delta_rs, potential_saving_rs (no saving without a generator quote)
  open_access_after_rooftop: { rooftop_kwp /* recommended, 350 */, covered_kwh_yr, grid_rs_per_kwh, break_even_generator_rs_per_kwh,
                 break_even_generator_with_as_rs_per_kwh, co2, residual_note, coverage_share, dispatch },   // NEW
  green_tariff: { premium_share, extra_rs_per_kwh /* 0.75 */, rs_per_t_co2 /* 1,111 */, annual_kwh, annual_extra_rs,
                  annual_t_co2_market_based, scope, source, in_headline: false },   // NEW owner option (TNPDCL green energy certificate)
  full_green_supply_note,                                                          // NEW
  fuel_switch: { ..., cupola_vs_induction: { ..., break_even_grid_ef, break_even_coke_ratio, break_even_coke_note } },
  water: {...}, provenance: "modelled" }
```

### `GET /api/impact`
```
{ scenarios: [{ key: "tn_ht" | "round1", label, bill_rs, bill_saved_rs, bill_saved_pct, kwh_saved, kwh_saved_pct,
                 t_co2_saved, payback_months /* all-in */, conservative_bill_saved_rs, grid_ef_t_per_mwh, tariff, provenance,
                 payback_months_all_in?, payback_months_savings_bundle? }],   // NEW on tn_ht
                 // labels: "TNERC HT Tariff I (T.O. 7 of 2026), if every fix is kept up", "Legacy Round-1 reproduction (illustrative tariff)"
  tn: { summary, conservative, measures, baseline, urjalens, notes, tariff, grid_ef_t_per_mwh, capex },   // primary
       // summary: payback_months_all_capex (Rs 32 L, meters+repairs+compliance), payback_months_savings_bundle (Rs 15 L), payback_basis;
       // REMOVED from TN: payback_months_kit_only (kept only inside round1, the legacy reproduction)
  capex: <Commercials.capex_table()>,          // NEW: { price_list, kits: { starter | full: { label, mrp_rs, installed_planning_rs,
                                               //   installed_range_rs, installed_label, components: [{ key, qty, ref, item, mrp_rs, line_mrp_rs }] } },
                                               //   savings_bundle: [{ item, rs, measure, label }], savings_bundle_rs,
                                               //   compliance_items: [{ item, rs, measure, note, label, credited_to_tn_savings: false }], compliance_rs,
                                               //   payback_basis: { savings_bundle_plus_full_kit_rs, all_in_rs }, zero_financed_rs }
  paybacks: { all_in_months, savings_bundle_months, conservative_all_in_months, basis, headline: "all_in_months" },   // NEW
  largest_measure: { key, measure, label, rs_saved, kwh_saved, share_of_bill_saved, basis, provenance } | null,
  furnace_physics: { hold_kw_low, hold_kw_mean, hold_kw_high, hold_mean_min_baseline, hold_mean_min_after,
                     avoided_hold_min_per_heat, avoided_hold_kwh_per_heat, avoided_hold_kwh_per_yr,
                     lid_turnaround_kwh_per_heat, lid_turnaround_kwh_per_yr, total_reduction_kwh_per_heat,
                     total_reduction_kwh_per_t_liquid, total_reduction_kwh_per_yr,
                     baseline_sec_kwh_per_t_liquid, after_sec_kwh_per_t_liquid, sources, note, provenance } | null,
  payback_scenarios: { base_case_formula, saas_rs_per_month, saas_rs_per_year,
                       capex_cases: { all_in_rs, savings_bundle_rs, compliance_rs, full_kit_installed_rs, savings_retrofit_rs, label, exclusions },
                       inputs: { furnace_sec_baseline_kwh_per_t_liquid, furnace_sec_after_kwh_per_t_liquid, furnace_sec_delta_kwh_per_t_liquid,
                                 furnace_sec_input_note, avoided_hold_min_per_heat, hold_kw_mean, avoided_hold_kwh_per_yr, lid_turnaround_kwh_per_yr,
                                 annual_liquid_t, annual_good_t, casting_yield, furnace_sec_kwh_saved, furnace_sec_rs_saved },
                       cases: [{ key: "full_adoption" | "half_gross_saving" | "without_furnace_sec_assumption", label, realisation_share,
                                 furnace_sec_after_kwh_per_t_liquid, gross_saving_rs_yr, saas_rs_yr, net_saving_after_saas_rs_yr,
                                 payback_months_all_in, payback_months_savings_bundle, provenance }],
                       provenance },
  commercials: Commercials,                    // NEW: same object as /api/mv (pro.basis names meters, repairs and compliance equipment together)
  bridge: { daily_saving_rs, production_days, daily_x_days_rs, annual_tod_measure_rs, annual_tod_measure_kwh,
            items: [{ item, rs_yr, basis }], reconciles, reference_hours, optimised_hours },   // NEW: annual.scheduler_bridge
  cooling_after_run: [{ after_run_h, cooling_measure_rs, cooling_measure_kwh, tod_measure_rs, bill_saved_rs, kwh_saved }],   // NEW
  proposed_bands: { tariff, status: "Proposed, not ordered (The Hindu, 28 Nov 2026)", summary, measures, bill_saved_rs, tod_measure_rs, label },   // NEW scenario
  owner_options: { in_headline: false,         // NEW
                   contract_demand: { current_cd_kva, current_floor_kva, months, rows: [{ contract_demand_kva, floor_kva, saving_rs_yr,
                                      months_md_above_cd, max_md_kva, headroom_kva, levy_risk, verdict }], basis,
                                      months_used /* complete months */, monthly_md: [{ month, md_kva, md_at, complete }],
                                      including_current_month: <same shape, incl. the incomplete month>, current_month_note },
                   green_tariff: <as in /api/renewables> },
  round1: { summary, conservative, measures, tod_sensitivity, baseline, urjalens },                // legacy, reproducible
  measures: <tn measures, each carrying key, label, basis (one sentence), parts: [{ label, how, kwh }] that add up to kwh_saved, and breakdown on the furnace line>, scenarios_measures: { tn_ht: [...], round1: [...] },
  monte_carlo: { label: "5,000 of 5,000 assumed draws", tariff, basis, draws,
                 p10/p50/p90 per metric, histogram, prob_payback_under_12_months, inputs, plan_buckets,
                 peak_multiplier_note },                                                     // NEW note: the 1.15 low end is a policy scenario
  tornado: [...],
  ladder: [{ key: "round1_modelled" | "monte_carlo" | "tn_modelled" | "twin_estimated",
             label, value_rs_yr, low_rs_yr: number | null, high_rs_yr: number | null, basis, provenance }],
             // twin_estimated (CHANGED): value = money.annual_rs_yr (weighted by production and idle days, ₹31.8 L);
             //   low = money.conservative_rs_yr (excluded days earn nothing, ₹17.6 L); high = null (no rupee band);
             //   + sensitivity_rs_yr, sensitivity_label, kwh_range_90
  scale: { plants: 1000, avg_plant_gwh: 2, gwh_yr, t_co2_yr, rs_crore_yr, kwh_saved_pct, bill_saved_pct,
           presentation: { gwh_saved, kt_co2_saved, rs_crore_saved, per_site_mwh_saved, per_10_sites_gwh_saved, text },   // NEW: rounded
           label: "1,000 similar hypothetical adopters",   // NEW
           method, conservative: {..., presentation}, provenance },
  provenance: "modelled" }
```
Scale-up: 1,000 similar hypothetical adopters × an average 2 GWh/yr cluster plant (assumption) × the TN model's % saving. Show `presentation` (rounded), not the raw figures.

### `GET /api/validation`
```
{ real_data: <analyse_uci output, PF re-priced on the T.O. 7 of 2026 tiers: power_factor.pf_penalty_share_at_billing_pf, pf_penalty_rule_text, pf_penalty_rs_yr>
             + { mv: <realdata.uci_mv>: { features, r2, cv_rmse, nmbe, ashrae, verified,
                      holdout: { out_of_sample_cv, out_of_sample_bias, train_days, test_days, ... },   // NEW chronological holdout
                      wording, cv_rmse_label: "Training CV(RMSE) 37.9% (in-sample, first 270 days)", note } },
  heat_detection: { precision, recall, f1, median_abs_kwh_err_pct, median_abs_hold_err_min, n_true },
  detectives: { by_type: { [type]: { total, detected, rate } }, overall },
  scheduler: { milp_equals_dp: boolean, cases_checked, production_solve_ms, production_status,
               reference_feasible, heat_cycle_minutes, slot_minutes },
  twin_phase_statistics: <as mv.phase_statistics>,          // NEW
  demo_heat: LeadHeat | null,                               // NEW
  sensitivity: <GET /api/schedule/sensitivity, never computed here> ,   // NEW: status "pending" until computed
  round1_reproduced: boolean,
  tests: { passed, total, failed, run_at, python, base_commit, branch, dirty, label, suites: { engine | api | bot: { total, passed, failed, skipped, seconds, command } } } | null,
          // the newer of data/test_report.json and docs/test_report.json
  assumptions: [{ group, name, value, unit, provenance, source }] }
```

### `POST /api/ingest` with header `X-Api-Key`
Body `{ gateway_id, readings: [{ ts, <channel>: kW, … }] }` → `{ accepted, rejected, latest_ts, gateway_id, provenance }`. `provenance` is the `INGEST_PROVENANCE` setting (default `simulated`, because the demo simulator posts twin rows). It returns 403 `"Ingest is disabled on the public demo"` when `PUBLIC_DEMO=1` (whatever key is set), 403 when no key is configured, 401 without a valid key, and 422 on a schema error. It validates channel names against `config.ALL_COLUMNS`.

### `GET /api/whatsapp/webhook`
Meta verification: `hub.mode`, `hub.verify_token`, `hub.challenge`. 403 on the public demo.

### `POST /api/whatsapp/webhook`
Meta inbound messages → bot → replies sent via the Graph API when `WHATSAPP_TOKEN` is set.

- 403 on the public demo. It fails closed: 503 when `WHATSAPP_APP_SECRET` is not configured, and 401 unless `X-Hub-Signature-256` verifies with the bot package's `verify_signature`. Bodies above 128 KiB are 413.
- Each provider message ID is claimed as `processing` and moves to `done` only after the bot reply and the send step return. A dispatch failure releases the claim, so Meta's retry is processed; a claim stuck in `processing` for 5 minutes (a crashed worker) can be reclaimed. A retry of a `done` or in-progress message counts as a duplicate. The response is `{ status, duplicates }`.
- Real users share the server-side `whatsapp` session. The background dispatch uses the current snapshot under the request lock.

### `POST /api/whatsapp/simulate` (session token required)
Body `{ phone, text?, button_id?, lang? }` → `{ replies: BotMessage[], lang }`. This is the same bot code path as the webhook, in the caller's session, at the request clock (`DEMO_AT` when frozen).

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
`{ messages: BotMessage[] }`: only this session's messages for that phone (empty without a token). In the web app, phone = `session_id`.

### `POST /api/demo/reset` (session token required)
Resets only the caller's session: action states, bot memory, heat-log previews, simulator messages, the session's plans and its approvals → `{ status: "ok", session }`.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `DEMO_AT` | unset | Frozen demo clock, ISO 8601 with offset (`2026-11-28T20:05:00+05:30`). Wins over `DEMO_TODAY`. |
| `DEMO_TODAY` | unset | Fixed snapshot day (`YYYY-MM-DD`) when `DEMO_AT` is unset; the time of day still moves. |
| `PUBLIC_DEMO` | `0` | `1` disables ingest and the WhatsApp webhook (403) and forces heat-log previews. |
| `HEAT_LOG_WRITES` | `0` | `1` (operator mode, ignored when `PUBLIC_DEMO=1`) lets bot heat logs write the plant heat log. |
| `SESSION_SECRET` | random per process | HMAC key for session tokens. Set it so tokens survive restarts; keep it secret. |
| `PORT` | `7860` | Listen port of the container (Cloud Run sets `8080`). |
| `DATA_DIR` | `./data` | Writable directory for the SQLite store and engine caches. |
| `DB_PATH` | `$DATA_DIR/urjalens_demo.db` | Explicit database path (overrides `DATA_DIR`). |
| `SENSITIVITY_WARMUP` | `0` | `1` computes the scheduler sensitivity table in a background thread at startup when the store has no copy. |

The Docker image accepts `--build-arg DEMO_AT=…` (and `PREBUILD_CACHE=0` to skip) to bake the snapshot and engine cache for that clock; the same `DEMO_AT` becomes the image default.

## BotData (Python, `api/urjalens_api/bot_data.py`)

The bot package codes against this protocol. `DemoBotData(state, now, session)` implements it.

- `tomorrow_plan(plan_id=None)` → `{ plan_id, day, day_label, rolled_from, starts, baseline_starts, saving_rs_day | None, heats_moved_out_of_peak, status, n_heats, heat_minutes, custom, reference_feasible, mould_ready: { initial_heats, per_hour, supply, basis }, napkin, data_revision, expires_at, provenance }` (`supply`, `basis`, `napkin` NEW). Without an id it returns (and stores, public scope) the default next-production-day plan. With an id it returns exactly that stored plan if this session can see it; an unknown, stale, expired or superseded id returns `{ status: "unknown_plan", plan_id, reason: "unknown" | "stale" | "expired" | "superseded", message, superseded_by }`.
- `approve_plan(plan_id, approved_by=None)` → the `POST /api/schedule/approve` body (`approved: true`, `status: "approved" | "already_approved"`), or the `unknown_plan` dict above with `approved: false`. Idempotent; scoped to the session.
- `daily_brief(day=None)`: `date` is the last complete production day, so a Monday brief covers Saturday. `target_sec` = twin baseline SEC × (1357/1510), with `target_basis: "Annual-model practice ratio (1,357 / 1,510 kWh/t good) applied to the twin baseline; the owner sets the plant target in a pilot"`. `furnace_targets_kwh_per_t: { "FG260": 600.0, "SG500-7": 625.0 }` (from `config.HeatTargets.practice_sec_kwh_per_t`) and `furnace_kwh_per_t_liquid` (matched heats on that day, kWh ÷ tonnes tapped, or null). `wasted_rs` excludes risks. `verified_saving_rs_month` keeps its name: it is `mv.money.measured_rs` (the usable reporting days, all inside the last 30 calendar days) and null when M&V has insufficient data.
- `bill(month=None)` → month-to-date `{ month, status: "ok" | "partial" | "no_observations", days, kwh, kvah, md_kva, billable_kva, floor_kva, pf, energy_rs, demand_rs, pf_penalty_rs, pf_penalty_share, total_rs, kwh_by_band: { peak, normal, night }, band_multipliers, electricity_tax_included: false, observed_minutes, expected_minutes, coverage, coverage_detail, engine_note, tariff_name, billing_unit, basis, provenance: "simulated" }` (`pf_penalty_share`, `coverage_detail`, `engine_note` NEW). **Changed in N3:** every amount, kWh by band, `coverage` and `status` come from the engine's `tariff.monthly_bill` (60 s cadence; MD only from complete 15-minute blocks; tiered PF); `coverage_detail` is its `coverage` block. The demand charge is the full monthly charge on max(MD, floor). `partial`: any elapsed minute missing (was: below 95%); `ok`: every minute present. `no_observations` (a future month, or one before the data): every amount, kWh and `kwh_by_band` value is null, so nothing is overstated.
- `actions(k)`: items carry `kind`.
- `live_status()` → `{ ts, incomer_kw, furnace_kw, furnace_state, furnace_phase, state_basis, today_kwh, heats_today, provenance }`. `furnace_state` ∈ `melting | holding | tapping | idle | unknown`, from power bands and the heat phase over the last hour: melting at ≥ 80% of the lowest melt kW (896 kW); between the hold band and that, a melt pause (`furnace_phase: "melt_pause"`) when the furnace melted just before, else the ramp of a new heat (`"ramping"`); holding in the hold band (≤ 253 kW) after a melt with no tap since; tapping below 40 kW within 10 minutes of activity after a melt; idle otherwise (`"standby"` for 40–253 kW without a melt); unknown when the last 3 minutes have no reading. Example: a minute at 300–400 kW right after a 1,150 kW minute is `melting` / `melt_pause`.
- `log_heat(heat_no, grade, tonnes)` → `{ ok, heat_id, kwh, sec_kwh_per_t, hold_min, message, saved_to_plant_log, preview, provenance }`. Default and public demo: a preview computed against the session's own overlay (`saved_to_plant_log: false, preview: true`, message "Demo preview, not written to the plant log."); the shared dataset, heat log, store tables and data revision never change, and the session's later logs see its earlier previews. Operator mode (`HEAT_LOG_WRITES=1`, not public): written to the plant log (`saved_to_plant_log: true, preview: false`).
- `store()` returns a view whose `get_meta`/`set_meta` keys are prefixed with the session.
