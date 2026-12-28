# The film: script and sources

[Watch the film](https://urjalens-516836776248.asia-south1.run.app/demo.html) · 3 minutes 53 seconds · English captions built in · [caption file](../release/UrjaLens_Demo.srt)

The foundry in the film is simulated. The lab and phone scenes are recorded from the real app. The chat messages are simulations and no real supervisor took part. The voice is a computer voice, Microsoft `en-IN-PrabhatNeural`.

| Chapter | Starts |
|---|---|
| The iron waits | 0:00 |
| You are the supervisor | 0:27 |
| The same morning, 120 times | 1:27 |
| What it is worth | 2:59 |

## The full script

### 0:00 The iron waits

> This furnace is full of molten iron. The moulds are not ready. So it waits, and burns power, doing nothing. This one waited 36 minutes. The owner just sees one electricity bill a month.
>
> UrjaLens warns the shift supervisor before the melt begins, on their own phone, in Tamil. And it only counts a saving if the foundry still pours the same metal.

### 0:27 You are the supervisor

> Here is our simulated foundry in Coimbatore. Scan the code, and your phone becomes the supervisor's.
>
> Now we break the moulding line. The next melt has not started. UrjaLens runs 400 possible outcomes, and sends one message. The moulds will be late. If the furnace is safe to idle, wait 45 minutes.
>
> The supervisor checks the furnace, and decides: yes, no, or a different number of minutes. The plan moves. UrjaLens never touches the controls.
>
> Then the same shift runs twice, with and without that decision. The same 12 heats. The same quality checks. The electricity charge is ₹913 lower, even after reheating the furnace. Most of that comes from melting outside the costly hours.

### 1:27 The same morning, 120 times

> One good example proves little. So we ran that same morning 120 times, from no breakdown to a long one. Every one of its 35 warnings paid off. The rest of the time, it stayed silent. 15 shifts finished late either way, and get no credit. At other times of day, a few warnings did not pay. Here, one cost ₹25 more. So UrjaLens claims nothing.

On screen: the real result page of a warning that lost, and "161 of 173 warnings saved. 12 lost, up to ₹65 each. None of those was counted."

> One late mould is small. The rest of the plant is not. Compressors, cooling and idle machines make up most of the yearly saving.
>
> We also tried real compressor data. The leak check caught 4 of 4 air leaks in the year we built it on, and 0 of 2 in a year it had never seen. So a leak alert only asks for an inspection. It never counts as a saving.
>
> UrjaLens looks for 8 kinds of waste. Air leaks, machines left running, melting in the costly hours. Each one gets a price, an owner, and a place in tomorrow's plan.
>
> It is strict about savings. If the meter shows a heat that the log does not, that day does not count, and UrjaLens asks the team to check the pour log. On the days that do count, the simulated plant used 5.7 percent less electricity for each tonne of good castings.

### 2:59 What it is worth

> It starts with a ₹25,000 study of the foundry's own meter file. Then Schneider meters, then repairs. Our middle estimate is about ₹30 lakh saved a year. That earns back the full cost in about 13 months. If only half the full saving arrives, about 24 months.
>
> The meters only read. They sit on the main supply, the furnace and the compressor. Less electricity per tonne also means less carbon. Europe's carbon border rule makes importers declare the emissions in many iron and steel goods.
>
> We are looking for one foundry to try it, read-only, for 90 days. Until then, scan this code. The moulds are about to be late, and you are the supervisor.

**About the meter sentence.** "The main supply, the furnace and the compressor" describes the Full kit. The Starter kit, where a foundry begins, meters the main supply and the furnace only; the compressor, cooling and sand plant come with the Full kit ([hardware](HARDWARE_BOM_AND_INSTALLATION.md)).

## The exact value behind each number

The voice rounds some numbers. These are the exact ones.

| In the film | Exact value | Kind | Where it comes from |
|---|---|---|---|
| waited 36 minutes | Heat 2 on 28 November: 36 minutes against a normal 7 | Simulated | [api/heat_detail_lead.json](../evidence/api/heat_detail_lead.json) |
| 400 possible outcomes, wait 45 minutes | 400 samples; the advice in the guided shift is a 45-minute later start | Simulated | [WORKBENCH.md](../WORKBENCH.md) |
| the same 12 heats, ₹913 lower | 27.9 kWh and ₹913 less; ₹703 of it is timing | Simulated | [paired_holds.json](../paired_holds.json), `guided` |
| 120 times, 35 warnings, 15 late | Seeds 101 to 130, each with no delay, 30, 60 and 90 minutes, all at 07:25 | Simulated | same, `summary` |
| one cost ₹25 more | Breakdown at 18:15, 15-minute delay: 2.7 kWh and ₹25 more. The forecast said ₹71 less. In the lab, press **See a warning that lost** | Simulated | same, `wide.losses` |
| 161 of 173 warnings | 540 shifts: the breakdown at 60 start times from 06:00 to 20:45, three repair lengths, three seeds; worst loss ₹65; median saving ₹147 | Simulated | same, `wide` |
| 4 of 4 and 0 of 2 air leaks | Built on 2020 data; tested once on 2022 data. Not switched on in the product | Measured | [AIR_LEAK_STUDY.md](../AIR_LEAK_STUDY.md) |
| 5.7 percent less electricity | 1,469 to 1,385 kWh per tonne of good castings, 12 production days against 33 before | Simulated | [VALIDATION.md](../VALIDATION.md), headline table |
| ₹25,000 study | Planned price | Assumption | [ENERGY_XRAY_SAMPLE.md](ENERGY_XRAY_SAMPLE.md) |
| about ₹30 lakh a year | ₹29.8 lakh; 8 in 10 modelled cases fall between ₹27.8 and 31.7 lakh | Modelled | [api/impact.json](../evidence/api/impact.json), `monte_carlo` |
| about 13 months | 13.2 months on ₹32 lakh | Modelled | same |
| half the full saving, about 24 months | 23.8 months: half of the ₹33.7 lakh that needs every fix kept up | Modelled | same, `payback_scenarios` |

## Credits

Compressor data: [MetroPT-3](https://doi.org/10.24432/C5VW3R) (Davari, Veloso, Ribeiro and Gama, 2021) and [MetroPT](https://doi.org/10.1038/s41597-022-01877-3) (Veloso, Ribeiro, Gama and Pereira, 2022), both CC BY 4.0. The Tamil on the phone is machine-drafted and has not been checked by a native reader.
