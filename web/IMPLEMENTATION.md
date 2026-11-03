# Work Package 5 delivery

Implemented entirely within `web/`; no git state-changing commands were run. The nine dashboard routes, shell, responsive navigation, provenance tags/tooltips, shared charts and ToD bands, SVG Gantt, heat drawer, optimistic action workflow, scheduler/solar POSTs, Carbon Passport actions, WhatsApp simulator and remembered seven-step tour are implemented.

`src/api/types.ts` contains the contract types. `src/api/client.ts` owns real relative `/api` requests, query caching, 60-second Overview refresh, mutations and rollback. Fixtures require exactly `VITE_USE_FIXTURES=1`, show the header badge, and are omitted from the default build. `README.md` documents development, production hosting, browser verification, folder structure and ten concrete contract decisions.

## Final verification

```text
npm run build
  tsc --noEmit && vite build
  Vite 8.3.5: built successfully; no warnings

npm run typecheck
  tsc --noEmit: exit 0; no diagnostics

npm run verify
  Nine desktop routes at 1440 x 900
  Nine phone routes at 390 x 844
  Action assignment, evidence expansion, completion
  Heat sorting and phase-coloured one-minute drill-down
  Debounced scheduler and solar POST recalculation
  Plan-to-WhatsApp, quick replies, Tamil selection, heat logging
  Seven-screen guided tour and localStorage dismissal
  Explicit fixture PDF download
  No horizontal page overflow; browser errors: 0; warnings: 0

node scripts/verify-production.mjs
  Default build requests relative /api/plant and /api/overview
  No fixture badge or fixture modules in default build
  API 503 error body displayed; retry recovers
  Null KPI displays an em dash
```

Production verification supplies intercepted HTTP responses to check the real fetch path. It is not an end-to-end test of the concurrently developed FastAPI service. Machine-readable results are saved in `screenshots/verification.json` and `screenshots/production-verification.json`.

## Bundles

Vite-reported gzip sizes: entry **86.09 kB**, chart vendor **124.11 kB**, shared utilities/query code **14.11 kB**, chart components **2.87 kB**, Overview **1.56 kB**, ActionList **1.43 kB**, runtime **0.42 kB**. Initial Overview JavaScript is approximately **231 kB gzip**; CSS is **8.45 kB gzip**. Other route chunks range from about **1.14–3.06 kB gzip**. The complete per-file byte and gzip inventory is in `screenshots/production-verification.json`.

## Screenshot index

All PNGs are in `web/screenshots/`, ignored by `web/.gitignore`. Final screenshots were opened and inspected. Each desktop route also has a `*-desktop-full.png` capture and each route has a `*-390x844.png` phone capture.

- [Overview · 1440×900](screenshots/overview-1440x900.png)
- [Heats · 1440×900](screenshots/heats-1440x900.png)
- [Actions · 1440×900](screenshots/actions-1440x900.png)
- [Scheduler · 1440×900](screenshots/scheduler-1440x900.png)
- [Savings · 1440×900](screenshots/savings-1440x900.png)
- [Carbon · 1440×900](screenshots/carbon-1440x900.png)
- [Decarbonise · 1440×900](screenshots/decarbonise-1440x900.png)
- [Impact · 1440×900](screenshots/impact-1440x900.png)
- [Evidence · 1440×900](screenshots/evidence-1440x900.png)
- [Overview · 390×844](screenshots/overview-390x844.png)
- [Overview · full phone page](screenshots/overview-mobile-full.png)
- [WhatsApp panel · 390×844](screenshots/whatsapp-390x844.png)
- [Heat drill-down](screenshots/heat-drilldown-1440x900.png)

## Backend alignment and remaining integration work

See README's full contract decisions. The most consequential are:

- M&V uses engine-style `coef` keyed by feature and an ASHRAE checks object (`cv_rmse_ok`, `nmbe_ok`, `limits`, `resolution`), not a coefficient array or boolean.
- Scheduler and passport fields follow `engine/urjalens/model.py`; renewables and real-data validation follow their engine output structures.
- `/impact.scale` follows the flat **API.md** fields. The API must adapt the engine's nested `base`/`conservative` result and different metric names.
- Heat trend phase boundaries come from `/mv`, because `/heats.trend` does not include them.
- Bot simulation sends `phone`, with canonical `brief`, `plan`, `help` and `H 7 SG 1.45` commands. It does not use the older DESIGN `from` field.
- Reset's unspecified acknowledgement is typed `{status: string}`. Numeric engine outputs permit null.

Live FastAPI integration, server-generated PDF validation, real solver responses, Meta webhook delivery and native-speaker review of backend templates remain to be verified with the other work packages. Buyer share copies a period-specific dashboard URL; there is no separate public-report publishing service. Fixture calculations and translations are explicitly development examples. The default build never substitutes them for failed API requests.
