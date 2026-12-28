# UrjaLens experiments · 23 December 2026

A foundry supervisor sees a delay on the moulding line. Is it worth postponing a furnace start? These experiments test that decision on a simulation. No supervisor has used the prototype in a working foundry, and no machine receives commands.

## One-minute walkthrough

1. Open **Factory Lab** in the server build or the standalone HTML. Select **Replay a mould delay**. The seed is 7. The incident starts at 07:25 and the clock pauses at 08:42. A 400-sample forecast estimates the hold risk for heat 3. The moulding report in the lab is simulated; in a pilot it comes from the moulding lead and the supervisor ([pilot plan](submission/PILOT_PLAN_AND_LOI_TEMPLATE.md)).
2. Switch the supervisor chat to Tamil, then back to English. Select **Yes, will delay**. The operator accepts a 45-minute delay before power-on. The forecast covers this heat and the rest of the furnace shift, assuming no further advice.
3. Select **Whole day**. Both branches pour 12 heats and finish at 21:24. The later start uses 27.9 kWh less and lowers the simulated energy charge by ₹913. Most of the money (₹703) comes from moving melting out of peak hours; ₹209 comes from the energy itself. The model estimates 18.8 kg less CO₂. Demand charges are left out. This is a good case, not a usual one; the repeats below show the spread. Do not add overlapping action estimates together.
4. Open **Evidence** (or **Public evidence** offline). Change the delay from 60 to 90 minutes. Fifteen pairs now fail the production or quality checks. No savings are credited for them. Select the no-delay control and all 30 pairs show no difference.
5. Return to the lab and press **See a warning that lost**. Accept the 15-minute delay. The forecast said ₹71 less; the shift costs ₹25 more and no saving is credited.
6. Inject a different disruption. Try a 90-minute repair, a compressor fault, missing meter data or an urgent order. Verify what happened in the action history. Compare the same seed and incident timeline across branches.

## Does an empty furnace not lose heat too?

It does, and the model now charges for it. Until 23 December the simulation let a hot furnace wait for free. An outside review caught this. We chose the values below from published sources before re-running the study.

While the furnace stands empty its lining cools, and the next melt must put that heat back:

`extra kWh = cold lining kWh × (1 − exp(−idle minutes ÷ time constant))`, with time constant = cold lining kWh ÷ empty loss kW.

Idle means every empty minute beyond the 4-minute charging time. The extra energy also takes extra melting minutes. Both branches pay the same way, for planned gaps and for chosen delays.

| Value at the meter, 1.5 t crucible | Low | Base | High | Where it comes from |
|---|---:|---:|---:|---|
| Empty furnace, first loss | 35 kW | 50 kW | 80 kW | Base: 33 kW/t for holding iron, read from [GPG 50](https://s3.us-east-1.amazonaws.com/foundrygate-uploads/artigo_1678129865682_Efficient%20melting%20in%20coreless%20induction%20furnaces.pdf) Fig 11 and extended from 2 t to 1.5 t. An empty lining starts as hot as a full one. High: lid left open (GPG 50 Table 4, scaled by area). Low: our estimate, 0.7 × base. |
| Fully cold lining | 60 kWh | 85 kWh | 170 kWh | Base: a cold furnace "can require 10% more energy" (GPG 50 p. 9). High: our estimate of all the heat in a 100 mm silica lining. Low: our estimate, 0.7 × base. |
| Holding a full bath | 70 kW | 100 kW | 170 kW | Base: 50 kW plus about 32 kW for an open lid, rounded to 80, plus the 20 kW standby an idle furnace also draws. Low: lid shut. High: the old value. |

GPG 50 is the UK Good Practice Guide "Efficient melting in coreless induction furnaces" (ETSU, revised 2000).

The old 170 kW holding figure was too high as a normal value for 1.5 t. Only the lid-open loss published by [Otto Junker](https://foundry-planet.com/d/saving-energy-when-melting-metals-in-induction-furnaces-through-practical-measures-and-by-analyzing-digital-melting-process-data) for a 15 t furnace, scaled down by area, reaches it. The lab now uses 100 kW.

UrjaLens gives timing advice only when all of these hold:

- The furnace is confirmed hot, fully tapped, lining cleared and cooling running. Unknown means no timing advice.
- The furnace would stand empty for 60 minutes or less. This limit is our estimate; each site must set its own. Re-plans follow it too.
- Both the energy and the rupees are expected to fall over the rest of the shift, after paying for the reheat.

Each forecast also states its break-even. In the walkthrough it expects 33.0 kWh saved after 25.6 kWh of reheating. The energy saving would vanish if reheating took a further 33.0 kWh.

## What survives a repeat test?

[Paired replay](paired_holds.json) covers seeds 101–130, repeated across four incident lengths at 07:25. The policy accepts the first pre-start advisory at or after the incident. Every other decision is left unanswered. The model cannot see the actual repair time in advance. The intervention must finish by 22:00 with both branches delivering their scheduled heat count, at least as much good output, no increase in rejects and all intervention tap readings in range.

| Repair estimate | Advised | Advised, used less energy and passed | Not advised, on time | Late in both branches, not advised | Median saving when advised |
|---|---:|---:|---:|---:|---:|
| None | 0 | 0 | 30 | 0 | – |
| 30 min | 1 | 1 | 29 | 0 | 23.1 kWh |
| 60 min | 28 | 28 | 2 | 0 | 24.7 kWh, ₹571 |
| 90 min | 6 | 6 | 9 | 15 | 8.6 kWh, ₹118 |

That is 120 shifts with a warning in 35, and all 35 cost less. A shift can bring later warnings too; this study takes only the first. The breakdown always came at 07:25, so this does not show what happens at other hours.

### The breakdown at other times of day

We then moved the breakdown through the shift: 60 start times from 06:00 to 20:45, three repair lengths, three seeds (`wide` in the same file). That is 540 more shifts.

| Result | Shifts |
|---|---:|
| UrjaLens warned (first warning taken) | 173 |
| Warned, and the energy charge fell | 161 |
| Warned, and the energy charge rose | 12, by at most ₹65 |
| Losing shifts that got credit | 0 |

The median saving across the 173 warned shifts is ₹147. So the ₹913 walkthrough is well above the middle. When a warning loses, the check after the shift finds no fall in the energy charge and credits nothing.

### What changed when we corrected the furnace model

Charging for the reheat and correcting the holding figure cut the saving by about two thirds. The walkthrough now saves 27.9 kWh and ₹913.

| Repair estimated at 60 minutes | Before | Now |
|---|---:|---:|
| Runs advised | 29 of 30 | 28 of 30 |
| Median over all passing pairs | 68.33 kWh | 22.36 kWh |

The "before" figures are kept in `before` in [paired_holds.json](paired_holds.json). That file names commit `5bc6b56`, which is `82ed244` in the published history.

Where the saving comes from, average of the 28 advised runs with a 60-minute estimate: 46.1 kWh less holding and 6.2 kWh less cooling, minus 19.1 kWh to reheat the lining and 8.9 kWh more standby. Net 24.3 kWh. Of the ₹521 average, ₹339 is tariff timing.

What if the furnace values are different? Median saving of advised runs with a 60-minute estimate, with the number advised out of 30:

| Heat lost while waiting empty | Holding 70 kW, lid shut | Holding 100 kW | Holding 170 kW |
|---|---:|---:|---:|
| Low | 14.9 kWh (28) | 29.9 kWh (28) | 61.9 kWh (28) |
| Base | 5.5 kWh (28) | 24.7 kWh (28) | 56.7 kWh (28) |
| High | **No advice (0)** | 12.2 kWh (28) | 46.6 kWh (28) |

With a shut lid and a high heat loss, waiting is not worth it, so UrjaLens stays silent. A plant that keeps its lid shut has little energy to gain from this advice. If the forecast assumes base values and the furnace really loses the high amount, all 28 advised runs still save, with a median of 13.5 kWh.

On 200 other seeds (1001–1200) the forecast for the 182 advised runs was 1.5 kWh below the simulated saving on average, with a spread of 1.4 kWh. That checks the forecast against this simulation only. It says nothing about a real furnace.

These results measure the model under one incident policy. Heat loss, holding power, reject sensitivity, temperatures, repair time and operator response need calibration at a site. They must stay separate from the [reference twin's production-adjusted estimate](VALIDATION.md), and the walkthrough saving cannot be added to that estimate.

The [synthetic stress test](STRESS_V2.md) uses a second signal generator. In 144 clean simulated days it found no scored false alerts. 32 peak-melting findings on those days were left unscored, because the best possible plan was not known. Long meter gaps during a fault hid several incidents.

Peak melting has its own two [tests on new simulated days](PEAK_HOLDOUT.md). The first failed: the rule claimed a saving on 40 of 63 days when the plant had no choice. We changed the rule. The second test, on fresh days, passed: it asked on 208 of 210 days when a cheaper time was possible, and on none of the 88 days without peak melting. A meter cannot see when moulds were ready, so the finding is a question to the supervisor and its rupees enter no total. On 60 of the 268 days it asked about, less than ₹500 could have been saved.

The [air-leak study](AIR_LEAK_STUDY.md) uses real compressor readings from metro trains. Our rule caught 4 of 4 recorded leaks in the 2020 data it was built on, and 0 of 2 in 2022 data it had never seen. It is not switched on in the product. False-alert rates on a real shift remain unknown.

## Other things to try

- **Energy X-Ray** processes a 15- or 30-minute CSV in the browser. Use the sample, inspect missing intervals and billing assumptions, then change the capital budget. Uploaded files start with zero assumed savings. The investment scenarios and their overlap adjustments are planning inputs. The browser can print a report.
- **Portfolio** compares local sites, their energy flows, operating trends and completed actions. The Sankey is an energy balance. Equipment trends screen for changes and cannot predict a failure date. Sample sites are fictional. Export any entered data before clearing local storage.
- **Energy Advisor** picks a topic for English, Tamil and Tanglish questions with a small classifier and fixed rules, then answers from calculated evidence. It has no remote language model ([test scores](ADVISOR_TEST.md)). Optional browser speech recognition may use an external speech service. Use the manual input for sensitive data. The [five-minute user test](USER_TRIAL.md) is planned for the pilot and has not been run.
- **Scheduler → Open experiment** compares tariff, solar and carbon objectives on the same production requirement. Its inputs are separate from the main sliders. The solar shape is modelled, the grid factor is flat, and the user tariff covers energy charges. Confirm all local rates before use.
- **Evidence** compares [two licensed industrial meter streams and Indian engineering benchmarks](INDEPENDENT_EVIDENCE.md). Importer agreement checks energy arithmetic. No measured dataset establishes the effectiveness of the recommendations.
- The [edge lab](EDGE_LAB.md) uses an emulator, local buffering and low-voltage sample frames. The [messaging lab](META_LAB.md) rehearses the webhook with mocks. Physical wiring, a commissioned Schneider gateway, delivery to a real WhatsApp number and operator trials remain outstanding.

## Reproduction

Use the [root setup](../README.md#run-it), Python 3.12 and Node 22.18 or later. Run the following from the root with the project environment active. The browser scripts require Playwright Chromium and a local server running the production build in public-demo mode with the reference clock pinned. BASE_URL defaults to http://127.0.0.1:7860.

```sh
python -m pytest -q engine/tests
(cd api && python -m pytest -q)
python -m pytest -q gateway/tests
python gateway/demo.py
python scripts/meta_lab.py simulate --scenarios --demo-today 2026-11-02
python scripts/stress_v2.py --scale full --workers 6
cd web
npm ci
node --test tests/*.ts src/*/*.test.mjs src/*/*.test.ts
node scripts/paired-holds.mjs ../docs/paired_holds.json
npm run build
npm run portable
node scripts/check-portable.mjs dist/UrjaLens_Offline.html
npm run verify:workbench
npm run verify
```

The [test report](test_report.json) has the last recorded run of the engine, API, gateway and web tests. The [reference-route browser checks](workbench_browser_checks.json) include plan delivery, mobile navigation and tab isolation. The stress test above is reported separately.

The standalone HTML includes Factory Lab, Energy X-Ray, Portfolio and Public evidence. It runs from disk without network access. In the full production build the service worker caches the static shell only. The server's data, signed sessions and API calls still require connectivity.
