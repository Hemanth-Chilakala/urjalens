# UrjaLens web dashboard

React + strict TypeScript dashboard for Sri Murugan Castings. All authored files for Work Package 5 are contained in `web/`. No repository state is changed by the web scripts.

## Run

Use Node 24+ and npm 11+. All dependencies are pinned; commit `package-lock.json` with the source.

```sh
cd web
npm ci
npm run dev
```

Vite serves `http://127.0.0.1:5173`. `/api` is proxied to `http://127.0.0.1:8000`. The default always calls the real API. An unavailable backend produces a retryable error card; it never substitutes development data.

For frontend-only development in Git Bash:

```sh
VITE_USE_FIXTURES=1 npm run dev
```

PowerShell (use `npm.cmd` if execution policy blocks `npm.ps1`):

```powershell
$env:VITE_USE_FIXTURES='1'
npm.cmd run dev
```

The explicit **Fixture data** badge appears in the header. Fixtures simulate delays, updates, scheduler and solar requests, heat traces, timeseries, all dashboard JSON endpoints, conversation history, ingest acknowledgement, reset and a clearly stamped development passport PDF. Fixture messages stay in browser memory. Fixture calculations are illustrative response examples, not replacements for engine outputs. Even the response tagged Measured is an example in this mode; the Evidence page explains this explicitly.

## Build and check

```sh
npm run typecheck
npm run build
```

`dist/` is the production artifact. FastAPI must serve the assets and return `dist/index.html` for non-API client routes such as `/scheduler`. API and PDF URLs remain same-origin `/api/...`. Do not set `VITE_USE_FIXTURES=1` in production. To ensure a real-API build after using fixtures in PowerShell:

```powershell
Remove-Item Env:VITE_USE_FIXTURES -ErrorAction SilentlyContinue
npm.cmd run build
```

Route components are lazy-loaded. Recharts is in a shared chunk. Development fixture modules are omitted from the default production build. There are no CDN fonts, external images or runtime illustration requests.

Run fixture-mode Vite in one terminal, then in another:

```sh
npm run verify
```

The Playwright script uses installed Chrome or Edge on Windows, or bundled Chromium elsewhere. Set `BROWSER_PATH` for another installation; alternatively `npx playwright install chromium`. It checks all routes at 1440×900, assignment and completion, expandable evidence, sorting and heat traces, debounced optimisation, solar changes, the guided tour, mobile navigation and multilingual bot replies. It fails on browser errors or warnings. It saves viewport and full-page PNGs and `verification.json` to the ignored `screenshots/` directory. Mobile captures use 390×844. `npm run format` formats the source.

## Structure

```text
src/
  api/
    types.ts              API v1 and engine-defined nested response types
    client.ts             Typed fetch, query hooks, mutation/rollback logic
    fixtures/             Explicitly gated development data and PDF
  components/
    ui.tsx                Cards, metrics, query states, provenance, drawers
    charts.tsx            Shared Recharts plots, ToD shading and SVG Gantt
    ActionList.tsx        Assignment/status workflows and evidence windows
    WhatsApp.tsx          Phone drawer, markup, buttons, lists and languages
  pages/                  Nine lazy route modules
  lib/
    format.ts             Indian numbers/currency, null-safe formatting, IST
    useModalFocus.ts      Focus containment and trigger restoration
  App.tsx                 Shell, responsive navigation and seven-step tour
  styles.css              Palette, typography and responsive layouts
scripts/verify.mjs        Reproducible browser checks and screenshot capture
public/lens.svg           Local brand favicon
```

## Contract decisions requiring backend alignment

`docs/API.md` supplies several abbreviated objects rather than full schemas. No contract or engine files were edited. The following choices are explicit in `src/api/types.ts`:

1. **`ScheduleResult` and `CarbonPassport`:** use the exact fields from `engine/urjalens/model.py`, including schedule `saving_rs`, `solve_ms`, `binding_constraints`, and separate direct/precursor/CBAM-embedded/indirect/total carbon fields. The Overview passport's `actual_t_co2_per_t` is not treated as CBAM embedded. CD on Overview uses the API's `contract_demand_kw`; Scheduler converts kVA with a visibly stated PF 0.982 assumption because no PF input is in that request.
2. **M&V `coef` and `ashrae`:** use engine `mv.py` shapes: `coef: Record<string, number | null>` keyed by feature, and `ashrae: { cv_rmse_ok, nmbe_ok, limits: {cv_rmse, nmbe}, resolution }`. The same check object is expected in `mv.real_data` and `validation.real_data.mv`. A boolean `ashrae` or positional coefficient array is not the chosen schema. Limits and statistics are fractions. The scatter's regression slice uses the liquid-tonnes coefficient plus intercept, explicitly holding other feature terms at zero.
3. **Heat phases:** `/heats.trend` has no phase or boundaries. The page uses the baseline and reporting periods from `/mv` and labels intervening dates adoption, rather than inventing fixed day-index boundaries.
4. **Renewables:** use `renewables.py` fields for `SolarRow`, `open_access`, `fuel_switch.ladle_preheat`, `fuel_switch.cupola_vs_induction` and `water`, including `break_even_grid_ef`, `water_m3_yr`, and assumptions arrays. Water savings mean avoided idle drift/blowdown; no evaporation saving is claimed. `selected` requires the seven metrics listed in API.md; the extra sweep-only fields are optional.
5. **Monte Carlo and tornado:** use `uncertainty.py`: per-metric objects such as `bill_saved_rs: {p10,p50,p90}`, histogram `{bin_edges,counts}`, and tornado fields `saving_low_rs`, `saving_high_rs`, `swing_rs`. Additional engine keys such as `mean`/`seed` are tolerated by JSON consumers but not required by the abbreviated API contract.
6. **Scale-up:** use the **flat API contract** `{plants,gwh_yr,t_co2_yr,rs_crore_yr,conservative:{...same metrics}}`. The engine's `scale_up()` currently returns nested `base`/`conservative` with `gwh_saved`, `t_co2_saved`, `rs_crore_saved`; the API needs to adapt that object. The frontend does not silently reinterpret shapes.
7. **Real-data validation:** use the full `realdata.analyse_uci()` shape: dataset object, `power_factor`, `tod`, `demand`, `idle_baseload`, `series.daily_profiles` and assumptions. Its period and profile clock remain those of the source dataset. Indian tariff savings on Korean readings are explicitly counterfactuals.
8. **WhatsApp:** use API.md's `phone` request field, not DESIGN.md's older `from`. `lang` uses `ta/en/hi/kn/te`. `direction: out` means bot-to-user and renders on the left; `in` means user-to-bot and renders on the right. Bot messages have no provenance field in the contract; the panel is labelled as the simulator, without inventing measured provenance.
9. **Reset:** the contract defines the action but not its response. The typed development acknowledgement is `{status: string}`, fixture value `ok`. The dashboard does not depend on it. Webhook verification is Meta's text challenge and POST webhook delivery belongs to the backend, not the dashboard; those transport flows are not simulated as browser JSON endpoints.
10. **Nulls:** engine result numbers allow null wherever sanitisation may remove non-finite values. Unknown text/grade is rendered honestly; numeric formatters display `—`. `Finding` preserves its binding numeric field types; optional `params.basis` is shown only when it is a string.

Round-1 fixed scenarios (₹83.1 lakh base, ₹62.9 lakh conservative; 1,510→1,357 kWh/t) are kept separate from the live twin (about 1,538→1,402 kWh/t) and Monte Carlo P10/P50/P90 (₹64/72/79 lakh). These represent different models and must not be substituted for one another. Action opportunities, schedule benefits and solar benefits are not automatically added to M&V savings.

## Integration limits

The backend was being built concurrently and was unavailable during frontend verification. Real-API deployment, PDF generation, actual solver output and Meta webhook delivery require end-to-end verification against that service. The frontend does not claim those integration tests passed. Development translations exercise the interface; production language templates and native-speaker review belong to the bot package. Buyer sharing copies a period-specific dashboard URL; it does not publish a new public report or send a message.

`Evidence` shows the repository's documented Docker/test commands; the frontend does not build the root Docker image. ASHRAE daily acceptance limits displayed here follow the supplied project/API criterion, and do not replace a site-specific M&V plan.

## Review fixes (work package W): contract assumptions

Built against the API contract in `reviews/CONSOLIDATED.md`. Every new field is optional in `src/api/types.ts` and has a fallback; fixtures carry realistic TN HT values.

- **Session (D10):** `demo-<12 hex>` in `localStorage["urjalens-demo-session"]`, sent as `X-Demo-Session` on every `/api` fetch. The PDF link is a plain `<a href>`, so it cannot carry the header. The PDF is not session-scoped in the contract.
- **Bands:** a band whose `end` is at or before its `start` (for example night 22:00 → next-day 00:00) is drawn to 24:00.
- **Plan handoff (D9):** sends `{phone: session, button_id: "plan:<plan_id>"}`. The button is disabled while a re-solve is pending, when the displayed result is stale (inputs changed or the last solve failed), when the result is infeasible, or when it has no `plan_id`.
- **Null saving:** a saving is shown only if `saving_rs` is non-null and `reference.feasible !== false` (Overview: `reference_feasible !== false` and `saving_rs_day != null`).
- **Melting break-even (D7):** read from `fuel_switch.melting`, merged over the older `fuel_switch.cupola_vs_induction`. Shown in `break_even_coke_ratio_unit` when sent, otherwise as "t coke/t liquid metal".
- **Open access:** `landed_rs_per_kwh_note` takes precedence over a numeric `landed_rs_per_kwh`. A charge with `rs_per_kwh: null` renders "Quote".
- **Actions:** `kind` absent means opportunity. Risk cards POST `{status: "done", note: "noted"}`. Optimistic updates apply to every card whose `id` or `group_ids` contains the posted id.
- **Heats:** "longest hold today" is the longest `hold_min` on the latest date present in `/heats`.
- **Fixture caveat:** fixture conversations live in page memory, so a reload empties them. The auto-brief is sent once per session (`localStorage["urjalens-auto-brief:<session>"]`). With the real API, history persists on the server.
- `scripts/verify-production.mjs` defaults to port 4173. Where that port is blocked, set `PRODUCTION_URL` and start `vite preview` on another port.
