# UrjaLens experiments · 19 December 2026

A foundry supervisor sees a delay on the moulding line. Is it worth postponing a furnace start? These experiments test that decision on a simulation. No supervisor has used the prototype in a working foundry, and no machine receives commands.

## One-minute walkthrough

1. Open **Factory Lab** in the server build or the standalone HTML. Select **Replay a mould delay**. The seed is 7. The incident starts at 07:25 and the clock pauses at 08:42. A 400-sample forecast estimates the hold risk for heat 3.
2. Switch the supervisor chat to Tamil, then back to English. Select **Yes, will delay**. The operator accepts a 45-minute delay before power-on. The forecast for one heat and the final shift comparison cover different time periods.
3. Select **Whole day**. Both branches pour 12 heats and finish at 21:23. The intervention uses 90.2 kWh less. The simulated energy charge falls by ₹1,404, including the effect of time-of-day pricing. The model estimates 60.9 kg less CO₂. The calculation excludes demand charges. Do not sum overlapping action estimates.
4. Open **Evidence** (or **Public evidence** offline). Change the delay from 60 to 90 minutes. Fifteen pairs now fail the production or quality checks. No savings are credited for them. Select the no-delay control and all 30 pairs show no difference.
5. Return to the lab and inject a different disruption. Try a compressor fault, missing meter data or an urgent order. Verify what happened in the action history. Compare the same seed and incident timeline across branches.

## What survives a repeat test?

[Paired replay](paired_holds.json) covers seeds 101–130, repeated across four incident lengths at 07:25. The policy accepts the first pre-start advisory at or after the incident. Every other decision is left unanswered. The model cannot see the actual repair time in advance. The intervention must finish by 22:00 with both branches delivering their scheduled heat count, at least as much good output, no increase in rejects and all intervention tap readings in range.

| Delay | Advised | Passed checks | Used less energy and passed | Median reduction among passing pairs |
|---|---:|---:|---:|---:|
| None | 0 | 30 | 0 | 0 kWh |
| 30 min | 2 | 30 | 2 | 0 kWh |
| 60 min | 29 | 30 | 29 | 68.33 kWh |
| 90 min | 6 | 15 | 6 | 0 kWh |

The table includes ties. It measures the model under one incident policy. Reject sensitivity, temperatures, repair time and operator response need calibration. These experiments must stay separate from the [reference twin's production-adjusted estimate](VALIDATION.md). The 90.2 kWh example cannot be added to the 34,913 kWh reference estimate.

The [independent synthetic stress test](STRESS_V2.md) uses a second generator. It met 27 of 28 targets. Peak melting flagged 13 of 18 standard positive cases. All five misses involved a single shifted heat. The test labels a deliberately shifted heat as positive, whereas the product requires at least ₹500 of avoidable cost against a feasible optimum. We retained the misses. In 144 clean simulated days there were zero scored false alerts and 32 peak findings left unscored because the optimum was unknown. Large gaps during a fault hid several incidents. Field false-alert rates remain unknown.

## Other things to try

- **Energy X-Ray** processes a 15- or 30-minute CSV in the browser. Use the sample, inspect missing intervals and billing assumptions, then change the capital budget. Uploaded files start with zero assumed savings. The investment scenarios and their overlap adjustments are planning inputs. The browser can print a report.
- **Portfolio** compares local sites, their energy flows, operating trends and completed actions. The Sankey is an energy balance. Equipment trends screen for changes and cannot predict a failure date. Sample sites are fictional. Export any entered data before clearing local storage.
- **Energy Advisor** routes supported English, Tamil and Tanglish questions to calculated evidence using a weighted vocabulary. It has no remote language model. Optional browser speech recognition may use an external speech service. Use the manual input for sensitive data. The [trial protocol](USER_TRIAL.md) has no participants yet.
- **Scheduler → Open experiment** compares tariff, solar and carbon objectives on the same production requirement. Its inputs are separate from the main sliders. The solar shape is modelled, the grid factor is flat, and the user tariff covers energy charges. Confirm all local rates before use.
- **Evidence** compares [two licensed industrial meter streams and Indian engineering benchmarks](INDEPENDENT_EVIDENCE.md). Importer agreement checks energy arithmetic. No measured dataset establishes the effectiveness of the recommendations.
- The [edge lab](EDGE_LAB.md) uses an emulator, local buffering and low-voltage sample frames. The [messaging lab](META_LAB.md) rehearses the webhook with mocks. Physical wiring, a commissioned Schneider gateway, delivery to a real WhatsApp number and operator trials remain outstanding.

## Reproduction

Use the [root setup](../README.md#run-it-with-docker), Python 3.12 and Node 22.18 or later. Run the following from the root with the project environment active. The browser scripts require Playwright Chromium and a local server running the production build in public-demo mode with the reference clock pinned. BASE_URL defaults to http://127.0.0.1:7860.

```sh
python -m pytest -q engine/tests
(cd api && python -m pytest -q)
python -m pytest -q gateway/tests
python gateway/demo.py
python scripts/meta_lab.py simulate --scenarios --demo-today 2026-11-02
python scripts/stress_v2.py --scale full --workers 6
cd web
npm ci
node --test tests/*.ts src/*/*.test.mjs src/lab/lab.test.ts
node scripts/paired-holds.mjs ../docs/paired_holds.json
npm run build
npm run portable
node scripts/check-portable.mjs dist/UrjaLens_Offline.html
npm run verify:workbench
npm run verify
```

The [December VM run](test_report.json) passed 266 engine, 1,181 API including bot, 22 gateway and 103 web tests. The [reference-route browser checks](workbench_browser_checks.json) include plan delivery, mobile navigation and tab isolation. The stress targets above measure performance under perturbations and are reported separately. The reference report in VALIDATION.md records November's earlier run.

The standalone HTML includes Factory Lab, Energy X-Ray, Portfolio and Public evidence. It runs from disk without network access. In the full production build the service worker caches the static shell only. The server's data, signed sessions and API calls still require connectivity.
