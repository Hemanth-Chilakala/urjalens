# Try UrjaLens in five minutes

**Start here: [open Factory Lab](https://urjalens-516836776248.asia-south1.run.app/lab).** There is no login. The first load can take a few seconds.

The foundry is simulated. Nobody has installed UrjaLens yet. Every page says whether its figures are measured, simulated, modelled or assumed.

## The five minutes

| Minute | Do this | What you should see |
|---|---|---|
| 0:00 | In Factory Lab, press **Replay a mould delay**. | The moulding line stops at 07:25. At 08:42 the clock pauses and the supervisor gets a message: the moulds will be late, start heat 3 later, at 09:31. The next melt has not started yet. |
| 0:45 | Press **Yes, will delay**. | The plan moves. Then the same shift runs twice, with and without that reply. Both pour the same 12 heats and both last pours are at 21:24. The later start uses 27.9 kWh less and costs ₹913 less. |
| 1:30 | Press **Try a 90-minute repair**. | UrjaLens sends no advice, because a later start could not help. Both shifts run late. No saving is credited. |
| 2:15 | Open **Evidence** and find **When does waiting help?** Set **Simulated delay** to 60, then to 90 minutes. | The same morning, 30 times for each repair length. Each square is one shift. The page also shows the tests that failed. |
| 3:15 | Open **Savings**. | How a saving is counted. 13 of 29 days are left out, and the page says why, and what to check. |
| 4:00 | Open **Impact**. | The middle estimate, ₹29.8 lakh a year, and how long the money takes to come back. |

**Use your own phone.** On the lab page, scan the code and tap **Join the shift** before you press **Replay a mould delay**. The warning then arrives on your phone, in Tamil, English or Hindi. There is no app to install. **New code** gives you a fresh code.

**You can disagree.** Reply **No, start as planned**, **Only 20 minutes** or **Furnace can't wait**. You can also type a reply. If it is not a clear yes, a clear no or a delay in the allowed range, UrjaLens asks again. It never sends a command to the furnace. If you refuse, both shifts are the same and the saving is zero.

## Is ₹913 a normal result?

No. It is a good case.

- We ran that morning 120 times, with the breakdown at 07:25 and repairs from none to 90 minutes. UrjaLens warned 35 times, and all 35 paid off.
- Then we moved the breakdown through the whole day: 540 more shifts. UrjaLens warned 173 times. 161 shifts cost less. 12 cost more, by at most ₹65, and got no credit. The median saving across all 173 was ₹147.

You can see a warning lose. Reload the lab and keep pressing the forward **15 min** button until the clock shows 18:15. Choose **Mould delay** at 60 minutes and press **Inject at 18:15**. Move forward until the message arrives, reply **Yes, will delay**, then press **Whole day**. The shift costs ₹25 more, and the page says no saving is credited.

## What it is worth in a year

All of these come from the yearly model on the Tamil Nadu tariff, not from a real plant.

| Case | Saved a year | Months to earn back ₹32 lakh |
|---|---:|---:|
| Middle estimate | ₹29.8 lakh (5.5% of the bill) | 13.2 |
| Every fix kept up all year | ₹33.7 lakh | 11.6 |
| Half of that arrives | ₹16.9 lakh | 23.8 |

In 8 of 10 modelled cases the yearly saving falls between ₹27.8 lakh and ₹31.7 lakh. Most of it comes from cooling pumps, idle machines and air leaks. The heat warning is a small part.

## Tests that did not go our way

- **Air leaks.** Our rule caught 4 of 4 leaks in the 2020 data it was built on, and 0 of 2 in 2022 data it had never seen. It is not switched on in the product.
- **Melting in peak hours.** The first test on new simulated days failed, so we changed the rule. A second test, on fresh days, passed. UrjaLens now asks the supervisor whether the heats could have moved, and the rupees it mentions go into no total.
- **A real steel plant.** Our savings method missed its limit on public Korean data: 27.95% error on days it had not seen, against a limit of 25%. That data has no production record.

## If you have ten more minutes

| Page | Do this | Look for |
|---|---|---|
| **Heats** | Press **See today's longest wait**. | One melt, minute by minute. The iron waited 36 minutes against a normal 7. |
| **Scheduler** | Move the **Heats** slider to 10. | After a few seconds the plan is solved again. The standard plan for 12 heats saves ₹1,088 a day against the same plan with the tariff ignored. |
| **WhatsApp**, top right | Set **Conversation language** to தமிழ் and press **Daily brief**. | The chat bot, in a simulator. Nothing goes to a real phone. The Tamil is machine-drafted and has not been checked by a native reader. |
| **Energy X-Ray** | Press **Try simulated example**. | A meter file read in your browser. Nothing is uploaded. The example is a separate made-up file, so its figures differ from the other pages. |
| **Carbon** | Press **Download PDF**. | A worksheet for one casting grade, marked as simulated and unverified. |

The whole tour is also in the **Guided path** button at the top of the app. The [film](https://urjalens-516836776248.asia-south1.run.app/demo.html) is under four minutes.

## Good to know

- **The clock is fixed** at 28 November 2026, 20:05 IST, so the pages always show the same figures as our documents. Factory Lab has its own clock.
- **Your clicks are yours.** Each browser tab gets its own session. Heat weights you type in the chat simulator are previews and are not saved.
- **Browsers.** The app was tested in Chromium, Firefox and WebKit on a virtual machine, at laptop and phone sizes. No real phone was used in that test.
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

`DEMO_AT` fixes the clock and builds the demo data into the image. `PUBLIC_DEMO=1` is how the public site runs: it refuses new meter data and treats typed heat weights as previews. The [README](../../README.md#run-it-with-docker) has the other settings and the test commands.

## What the prototype does not prove

No plant has used UrjaLens. There is no customer, pilot, signed letter or lender. Good castings are taken as 65% of the liquid iron. The simulated plant is less noisy than a real one, so false alarms on a real shift are unknown. Tariff rates must be checked on the plant's own bill. The Schneider prices are list prices, and no other cost has a quote.
