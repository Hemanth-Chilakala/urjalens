# Try UrjaLens in five minutes

**Start here: [open Factory Lab](https://urjalens-516836776248.asia-south1.run.app/lab).** No login. The first load can take a few seconds.

The foundry is simulated, and so is every saving in it. Nobody has installed UrjaLens yet. Each page says whether a figure is measured, simulated, modelled or assumed.

**Use your own phone if you can.** On the lab page, scan the code and tap **Join the shift** before you start. The warning then arrives on your phone, in Tamil, English or Hindi. There is no app to install. **New code** gives a fresh code.

## The five minutes

<!-- VERIFY after D (lab and phone): button labels, the phone layout, the no-reply control and the "08:56?" button. -->

| Minute | Do this | What you should see |
|---|---|---|
| 0:00 | In Factory Lab, press **Replay a mould delay**. | The moulding line stops at 07:25. At 08:42 the clock pauses and the supervisor gets one question: the moulds will be late, so start heat 3 at 09:31 instead of 08:46. The question, the reply-by time and the check "hot, fully tapped and cleared to idle" come first. The long explanation folds away. |
| 0:45 | Press **Yes, will delay**. | The plan moves. The forecast was about ₹944 (33 kWh). Then the same shift runs twice, with and without that reply. Both pour the same 12 heats and both last pours are at 21:24. The result: 27.9 kWh and ₹913 less. |
| 1:30 | Press **Try a 90-minute repair**. | No warning: a later start could not help. The phone says no warning was needed. Both shifts run late, and no saving is credited. |
| 2:15 | Open **Evidence**, find **When does waiting help?** and set **Simulated delay** to 60, then 90 minutes. | The same morning, 30 times for each repair length. Each square is one shift. The tests that failed are on the page too. |
| 3:15 | Open the home page. | What UrjaLens is, the yearly saving, and the first step: a ₹25,000 study of the plant's own meter file, before any hardware. |
| 4:00 | Open **Impact**. | The middle estimate, ₹29.8 lakh a year, and 13.2 months to earn back ₹32 lakh. The other ways of stating it sit one click away. |

<!-- VERIFY after E (owner path): the three-step ladder under the main tiles, the "Start here" block and the folded "For auditors" section on Impact. -->

**You can disagree.** Reply **No, start as planned**, **Only 20 minutes** or **Furnace can't wait**, or type a reply in your own words. If it is not a clear yes, a clear no or an allowed delay, UrjaLens asks again and changes nothing. If you type "10 நிமிஷம்" (10 minutes), it offers "10 min after 08:46, so 08:56?" as a button, and nothing moves until you tap it. If you refuse, both shifts are the same and the saving is zero.

**You can stay silent.** On the laptop, press **Continue without a reply**. Both screens say "No reply. Plan unchanged." and the shift runs on.

**It never touches the furnace.** UrjaLens only advises. A question about a hazard, such as wet scrap or bypassing an interlock, gets the site-procedure answer and nothing else.

## Is ₹913 a normal result?

No. It is a good case.

- We ran that morning 120 times, with the breakdown at 07:25 and repairs from none to 90 minutes. UrjaLens warned 35 times, and all 35 paid off.
- Then we moved the breakdown through the day, every 15 minutes from 06:00 to 20:45: 540 more shifts. UrjaLens warned 173 times. 161 shifts cost less. 12 cost more, by at most ₹65, and got no credit. The median saving across all 173 was ₹147.

You can see a warning lose. In the lab, press **See a warning that lost**. The breakdown now comes at 18:15. Reply **Yes, will delay**. UrjaLens forecast ₹71 less, but the shift costs ₹25 more. The page shows both and credits nothing.

Where the moulds-ready time comes from: in the lab, the moulding report is simulated. In a pilot, the moulding lead reports the stop with a repair estimate, then the restart and the sets ready. The supervisor confirms the furnace state. Missing, old or conflicting information means no timing advice.

## What it is worth in a year

From the yearly model on TNERC Tariff Order No. 7 of 2026, not from a real plant.

| Case | Saved a year | Months to earn back ₹32 lakh |
|---|---:|---:|
| Middle estimate | ₹29.8 lakh (5.5% of the bill) | 13.2 |
| Every fix kept up all year | ₹33.7 lakh | 11.6 |
| Half of that arrives | ₹16.9 lakh | 23.8 |

In 8 of 10 modelled cases the saving falls between ₹27.8 and 31.7 lakh. Most of it comes from cooling pumps, idle machines and air leaks; the heat warning is a small part. The ₹32 lakh includes ₹17 lakh of compliance work (a detuned capacitor panel and a harmonic filter) that earns nothing and is needed only if the bill or the measured harmonics call for it. A foundry starts with the ₹25,000 study and can stop there.

## Tests that did not go our way

- **Air leaks, real data.** Our rule caught 4 of 4 leaks in the 2020 data it was built on, and 0 of 2 in 2022 data it had never seen. A leak alert only asks for an inspection.
- **Melting in peak hours.** The first test on new simulated days failed, so we changed the rule. A second test, on fresh days, passed. UrjaLens now asks the supervisor whether the heats could have moved, and those rupees go into no total.
- **A real steel plant.** Our savings method missed its limit on public Korean data: 27.95% error on days it had not seen, against 25%. That data has no production record.
- **Our plant uses more power than the cluster.** 1,469 and 1,385 kWh per tonne of good castings are both above the 1,000 to 1,200 that TERI (2015) gives for Coimbatore induction foundries.

## If you have ten more minutes

| Page | Do this | Look for |
|---|---|---|
| **Heats** | Press **See today's longest wait**. | One melt, minute by minute. The iron waited 36 minutes against a normal 7. |
| **Scheduler** | Move the **Heats** slider to 10. | After a few seconds the plan is solved again. For 12 heats, the plan for one simulated next day saves ₹1,088 against the same plan with the tariff ignored. |
| **Energy X-Ray** | Press **Try simulated example**. | A meter file read in your browser. Nothing is uploaded. The example is a separate made-up plant, so its figures differ from the other pages. |
| **Advisor** | Ask a question in English or Tamil. | It answers only when it is sure; otherwise it offers three questions to tap. [How often it is right](../ADVISOR_TEST.md). |
| **WhatsApp**, top right | Set **Conversation language** to தமிழ் and press **Daily brief**. | The chat bot, in a simulator. Nothing goes to a real phone. The Tamil has not been checked by a native reader. |
| **Carbon** | Press **Download PDF**. | A worksheet for one casting grade, marked as simulated and unverified. |

The **Guided path** button at the top of the app walks the whole tour. The [film](https://urjalens-516836776248.asia-south1.run.app/demo.html) is 3 min 53 s.

## Good to know

- **The clock is fixed** at 28 November 2026, 20:05 IST, so the pages always show the same figures as our documents. Factory Lab has its own clock.
- **Your clicks are yours.** Each browser tab gets its own session. The phone relay keeps a room's state in memory for a short time only. Heat weights typed in the chat simulator are previews and are not saved.
- **Browsers.** Tested in Chromium, Firefox and WebKit on a virtual machine, at laptop and phone sizes. No real phone was used in that test.
- **No internet?** [Download the offline page](../release/). It has the lab, Energy X-Ray, Portfolio and the public evidence.

## Check our figures

- [NUMBERS_CHECK.md](NUMBERS_CHECK.md) lists each main figure and the file it comes from.
- [VALIDATION.md](../VALIDATION.md) is generated from the running app. The [saved API responses](../evidence/) sit beside it.
- [WORKBENCH.md](../WORKBENCH.md) explains the lab experiment, its limits and how to repeat it.
- [test_report.json](../test_report.json) is the last recorded test run.

To run it yourself with Docker, from the [repository root](https://github.com/Hemanth-Chilakala/urjalens):

```bash
docker build --build-arg DEMO_AT=2026-11-28T20:05:00+05:30 -t urjalens .
docker run --rm -p 7860:7860 -e PUBLIC_DEMO=1 urjalens      # open http://localhost:7860
```

The [README](../../README.md#run-it) has the other settings and the test commands.

## What the prototype does not prove

No plant has used UrjaLens. There is no customer, pilot or signed letter, and no person outside the project has tried it yet ([the test planned for the pilot](../USER_TRIAL.md)). Good castings are taken as 65% of the liquid iron. The simulated plant is less noisy than a real one, so false alarms on a real shift are unknown. Tariff rates must be checked on the plant's own bill. The Schneider prices are list prices, and no other cost has a quote.
