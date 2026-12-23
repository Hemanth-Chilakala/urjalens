# Peak-hour melting: a fresh holdout with an independent answer key

The [stress test](STRESS_V2.md) counts 13 of 18 injected peak-melting cases as found. That result stands. A review showed that the 18 labels mix two things: heats that could have run at a cheaper hour, and heats that had to run in peak hours. This holdout separates them.

All plants here are simulated. Nothing below measures a real foundry.

## In plain words

- **First run: failed.** The detector claimed savings on 40 of 63 days when the foundry had no choice, and its amounts were off by 29% at the median. It had assumed when moulds were ready. No meter shows that.
- **What we changed.** It no longer claims a saving. It asks: "Heat 5 ran in peak hours. If the moulds were ready earlier, running it at 16:10 would have cost ₹2,050 less. Were they?" The amount is in no total.
- **Second run, new days: passed.** It asked on 208 of 210 days when a cheaper time was possible, and on none of the 88 days without peak melting. The amount was within 0.2% at the median. On 42 of those 208 days it was off by more than 20%. All 42 were busy days with 7 or more heats, where the real moulds allowed only part of the move.
- **What it still cannot do.** On 60 of the 268 days with a question, the honest answer was "no". A "no" day means less than ₹500 was available that day (the question threshold), not that nothing could move (43 of the 60 had a smaller positive saving). On an independent full-constraint check of those 268 saved questions, only **52 of 268** named single-heat moves fit every rule (observed heat shapes, order, 8-minute gaps, lunch and shift bounds, and mould windows), compared with 189 of 268 passing mould windows alone. That is why the question no longer names an exact time or a per-heat rupee amount; it asks whether the sequence could move against a simplified whole-day plan. A meter alone cannot tell those days apart. Only the supervisor, or a logged mould-ready time, can.

## Protocol (written 23 Dec 2026, before the script existed and before any run)

### Question

When a day has peak-hour melting that a better plan could have avoided, does the unchanged detector report it, with the right rupee value? When the peak-hour melting could not be avoided, does it stay silent?

### What is frozen

- The detector: `run_detectives` with its own plan (10-minute slots, average heat, 4 opening moulds, moulds arriving evenly over 16 hours, room for 5 mould sets) and its ₹500 cutoff. No threshold is changed for or after this run.
- The signals: `plant_day`, `history`, `to_frame` and `make_logs` imported from `scripts/stress_v2.py`, at its standard conditions (2% noise, no missing data, normal logs, Wednesday 18 Nov 2026, 34 clean history days).

### "Avoidable", defined

For each day the answer key takes the true heats, minute by minute, before noise. It finds the cheapest feasible plan with the same heats, the same moulds and the same delivery:

- **Same heats:** the same heats with their exact power shapes, in the same order.
- **Same moulds:** each mould set is ready at the same minute as on the observed day. A heat cannot be tapped before its mould set is ready. The floor holds 5 ready sets (`mould_buffer_max_heats` in the plant config), so a heat must be tapped before the set that would overfill the floor arrives.
- **Same delivery:** every heat is tapped on the same day, inside the 06:00-22:00 shift.
- **Same crew rules as the generator:** one power supply, at least 8 minutes from one heat's end to the next start, no melting across 12:30-13:00.
- **Real tariff:** the configured HT Tariff I, ₹7.50/kWh, ×1.25 in 06-10 and 18-22, at one-minute resolution.

Avoidable cost = observed furnace cost − cheapest feasible cost. An exact dynamic programme over minutes finds it. It shares no code with the detector or the scheduler. The observed day must itself pass every rule above, so the avoidable cost is never negative. Contract demand is checked and must not bind in any case.

The moulds are not in the meter data, so the detector cannot see them. That is a real limit of the product and it counts against the detector here.

### Truth classes and scoring

| Day | Rule | Detector reports it | Detector silent |
|---|---|---|---|
| Avoidable | avoidable cost ≥ ₹500 | **hit** | **miss** |
| Unavoidable | peak-hour melting, avoidable cost < ₹500 | **false alarm** | correct |
| No peak | no furnace power in a peak band | **false alarm** | correct |

₹500 is the detector's own published cutoff. So that the cutoff hides nothing, days with an avoidable cost between ₹100 and ₹500 are also counted and listed.

"Reports it" means at least one `peak_melting` finding for the test day. The class comes from the computed cost, never from how the day was built.

**Money error** = (reported ₹ − avoidable ₹) / avoidable ₹, on hits. Totals are also compared, including rupees claimed on false alarms.

**Reasons for a miss**, first that applies:

1. *Heats miscounted*: detected heats ≠ true heats.
2. *No plan to compare with*: the detector's solver gave no proven optimum, or its data checks stopped it.
3. *Mould assumption*: solving the true heats exactly, but with the detector's assumed moulds, also gives less than ₹500.
4. *Coarse plan*: anything else, such as 10-minute slots, average heat shape, or rounding.

### Cases

360 days, seed **40961723**, which appears nowhere else in the repository. The base histories are also drawn from this seed.

| Built to be | Days | How |
|---|---:|---|
| Avoidable, evening | 90 | 3-5 heats from 10:00, last 1-3 moved to 18:05 or later (at least one stays); moulds ready in time |
| Avoidable, morning | 60 | 3-5 heats from 06:10; moulds ready in time |
| Unavoidable, late moulds | 40 | 4-5 heats from 10:00, last 1-2 after 18:05; their mould sets are ready 0-15 minutes before they are tapped |
| Unavoidable, floor full | 40 | 7-8 heats from 06:10; 5 sets on the floor at 06:00 and further sets arriving 0-15 minutes after each early tap |
| No room | 40 | 9-11 heats from 06:10; normal moulds |
| No peak | 90 | 3-5 heats from 10:00 |

Normal moulds: 3 or 4 sets at 06:00, then one every 80 minutes (the configured 0.75 sets/hour) ± 10 minutes. If a set would arrive after its heat was tapped, it is taken as ready at the tap. If the floor is full, the line waits for the next tap.

### Pass bar

The first two use the limits already declared in the stress test.

- **P1** Hits: at least 90% of avoidable days.
- **P2** False alarms: at most 5% of unavoidable days, and at most 5% of no-peak days.
- **P3** Money: median absolute error on hits at most 20%.
- **P4** No case crashes, and the answer key accepts every observed day.

All four must pass. 95% intervals are Wilson intervals for rates and a 10,000-draw bootstrap for medians.

### One run

The harness is first checked on another seed (7) with a few days per group, to catch crashes. No rule above may change because of it. The holdout seed is then run once and reported whatever it shows. If the detector is changed because of these results, this seed is spent and a second fresh holdout is needed.

Two what-ifs are reported beside the main result and do not affect the verdict: the avoidable cost if the moulding line could simply wait when the floor is full, and if the crew could melt through lunch.

## First run: results

This run failed and is kept as it was. The script no longer writes to it or to `docs/peak_holdout.json`. To repeat it, use the code of commit `2991495`.

<!-- PEAK_HOLDOUT_RESULTS:BEGIN -->
Run 2026-12-23T07:04:14+05:30 · seed 40961723 · 360 simulated days · 51 s. All days are in `docs/peak_holdout.json`.

**Verdict: fail.**

| Pass bar | Result | |
|---|---|---|
| P1. Hits on at least 90% of avoidable days | 186 of 207 (89.9%, 95% interval 85% to 93%) | **fail** |
| P2. False alarms on at most 5% of unavoidable days and of no-peak days | Unavoidable: 40 of 63 (63.5%, 95% interval 51% to 74%). No peak: 0 of 90 (0.0%, 95% interval 0% to 4%) | **fail** |
| P3. Median absolute money error on hits at most 20% | 29% (95% interval 28% to 31%) | **fail** |
| P4. No crash, and every observed day accepted by the answer key | 0 errors in 360 days | pass |

### By how the day was built

| Built as | Days | Truly avoidable | Unavoidable | No peak | Hits | Misses | False alarms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Built avoidable, evening | 90 | 90 | 0 | 0 | 69 | 21 | 0 |
| Built avoidable, morning | 60 | 60 | 0 | 0 | 60 | 0 | 0 |
| Built unavoidable, late moulds | 40 | 0 | 40 | 0 | 0 | 0 | 18 |
| Built unavoidable, floor full | 40 | 20 | 20 | 0 | 20 | 0 | 20 |
| Built with no room | 40 | 37 | 3 | 0 | 37 | 0 | 2 |
| Built with no peak melting | 90 | 0 | 0 | 90 | 0 | 0 | 0 |

### Why it missed

| Reason | Days |
|---|---:|
| Heats miscounted | 1 |
| No plan to compare with | 0 |
| Mould assumption | 20 |
| Coarse plan | 0 |

### Money

- On hits: ₹5,44,419 reported against ₹6,41,135 truly avoidable.
- On misses: ₹35,762 avoidable and not reported.
- On false alarms: ₹78,451 reported, ₹5,468 truly avoidable.
- Median signed error on hits: -4%. Nine in ten hits are within 52%.

### What-ifs (not part of the verdict)

- If the moulding line could wait when the floor is full: 229 avoidable days, 208 reported, 18 false alarms.
- If the crew could melt through lunch: 210 avoidable days, 188 reported, 38 false alarms.
- Days with ₹100 to ₹500 avoidable: 21, of which 16 were reported.

### Looked at after the run

- False alarms where the detector's assumed moulds, solved exactly, also give ₹500 or more: 38 of 40.
- Hits by heats per day: 3 heats 45 of 45, 4 heats 40 of 47, 5 heats 44 of 58, 7 heats 16 of 16, 8 heats 4 of 4, 9 heats 9 of 9, 10 heats 12 of 12, 11 heats 16 of 16.
<!-- PEAK_HOLDOUT_RESULTS:END -->

## Second protocol (written 23 Dec 2026, before its script existed and before its run)

### What changed, and why

The first run failed because the detector assumed a mould supply that no meter shows. Its limit of 5 mould sets on the floor forced early heats into the morning peak, which hid real savings. Two changes were made:

1. The invented floor limit is gone from the detector's plan.
2. The finding is now a **question**: "Heat 5 ran in peak hours. If the moulds were ready earlier, running it at 16:10 would have cost ₹2,050 less. Were they?" For a morning heat it asks whether the pour could wait. The finding carries ₹0 a month. The amount is shown as "to confirm" and is in no total, no saving and no annual figure.

**A meter cannot tell avoidable peak melting from unavoidable.** It shows when a heat ran, not when its moulds were ready. The plant's heat log does not record mould readiness either. So this run does not score silence on unavoidable days. It counts how often the honest answer to the question would be "no".

### What is measured

The generator, the answer key, the truth classes, the ₹500 cutoff and the case mix (360 days) are the same as in the first protocol. The seed is new: **73120586**. It appears nowhere else in the repository, and the base histories are drawn from it too.

- **Asks when it should:** on days where a feasible other start avoids at least ₹500, does the detector ask? Evening days (an earlier start helps) and morning days (a later start helps) are also shown apart.
- **Quiet when it should be:** on days with no furnace power in a peak band, does it ask anything?
- **Right amount:** on avoidable days, (amount in the question − avoidable ₹) / avoidable ₹.
- **How often the answer is "no":** of all days with a question, the share where the answer key finds less than ₹500 avoidable. This share depends on the mix of days built here. It says nothing about how often a real foundry would answer "no".
- **The question taken word for word (secondary):** were the mould sets of the named heats ready for the exact times the question gives, and was there floor space until then? A day can fail this and still be avoidable at other times.

### Pass bar

- **Q1** Asks on at least 90% of avoidable days.
- **Q2** Asks on none of the no-peak days.
- **Q3** Median absolute error of the amount on avoidable days at most 20%.
- **Q4** On every day, the question adds ₹0 to the opportunity total and to the monthly potential.
- **Q5** No crash, and the answer key accepts every observed day.

The "no" share has no pass bar, because no detector that sees only the meter could lower it without also missing avoidable days.

### One run

The changes were checked on seed 7 before this was written: 210 of 210 avoidable days asked, 60 of 60 unavoidable days asked, 0 of 90 no-peak days asked. The new seed is run once and reported whatever it shows.

```
python scripts/peak_holdout.py --workers 4
```

It writes `docs/peak_holdout_2.json` and the results below.

## Second run: results

<!-- PEAK_HOLDOUT_2_RESULTS:BEGIN -->
Run 2026-12-23T10:24:49+05:30 · seed 73120586 · 360 simulated days · 8 s. All days are in `docs/peak_holdout_2.json`.

**Verdict: pass.**

| Pass bar | Result | |
|---|---|---|
| Q1. Asks on at least 90% of avoidable days | 208 of 210 (99.0%, 95% interval 97% to 100%) | pass |
| Q2. Asks on none of the no-peak days | 0 of 88 (0.0%, 95% interval 0% to 4%) | pass |
| Q3. Median absolute error of the amount at most 20% | 0.2% (95% interval 0.1% to 0.2%); nine in ten within 102% | pass |
| Q4. The question adds ₹0 to every total | ₹0 over 360 days | pass |
| Q5. No crash, and every observed day accepted by the answer key | 0 errors in 360 days | pass |

### How often the answer would be "no"

- The honest answer was "no" on 60 of 268 (22.4%, 95% interval 18% to 28%) of the days with a question.
- On days when the peak melting could not be avoided, it still asked on 60 of 62 (96.8%, 95% interval 89% to 99%).
- Amounts in those "no" questions: ₹1,51,762. None of it was counted as a saving.
- Taken word for word (these heats, at exactly these times), the answer was "yes" on 189 of 268 (70.5%, 95% interval 65% to 76%).

### By how the day was built

| Built as | Days | Truly avoidable | Unavoidable | No peak | Asked | Answer "no" | Avoidable, not asked |
|---|---:|---:|---:|---:|---:|---:|---:|
| Built avoidable, evening | 90 | 90 | 0 | 0 | 90 | 0 | 0 |
| Built avoidable, morning | 60 | 60 | 0 | 0 | 60 | 0 | 0 |
| Built unavoidable, late moulds | 40 | 0 | 40 | 0 | 40 | 40 | 0 |
| Built unavoidable, floor full | 40 | 22 | 18 | 0 | 40 | 18 | 0 |
| Built with no room | 40 | 38 | 2 | 0 | 38 | 2 | 2 |
| Built with no peak melting | 90 | 0 | 2 | 88 | 0 | 0 | 0 |

### Amounts

- On avoidable days: ₹7,43,493 asked about, ₹6,70,967 truly avoidable.
- An earlier start helps (evening days): asked on 90 of 90 (100.0%, 95% interval 96% to 100%). A later start helps (morning days): 60 of 60 (100.0%, 95% interval 94% to 100%).
<!-- PEAK_HOLDOUT_2_RESULTS:END -->

### Post-review clarification (23 Dec 2026)

The spent holdout runs above were not re-run or re-scored. Two clarifications apply to the second run:

- **What a "no" day means.** The 60 "no" days are days where the answer key found less than the **₹500** threshold avoidable, not 60 days where nothing could move. In fact, 43 of those 60 days had a strictly positive saving below ₹500.
- **Why the question no longer names a time or per-heat amount.** The published secondary check above (`word_for_word_yes`, 189 of 268) tests mould windows only. An independent check holding each named heat at its detector start while enforcing the full answer-key constraints (observed heat shapes, order, 8-minute gaps, lunch and shift bounds, and mould windows) found only **52 of 268** named single-heat moves were feasible (verified read-only against `docs/peak_holdout_2.json`). The question copy in the engine, API and bot now omits exact times and per-heat amounts and asks whether the sequence could move earlier, later or off peak against a simplified whole-day plan. Its rupees remain in `to_confirm_rs` and enter no total.
