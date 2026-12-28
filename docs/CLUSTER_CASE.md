# One case at the cluster level: the yearly model at 1,200 kWh per good tonne

Our simulated plant uses more power per tonne than a typical Coimbatore foundry. TERI (2015) gives about 1,000 to 1,200 kWh per tonne of good castings for induction foundries in the cluster ([source](https://sameeeksha.org/pdf/clusterprofile/coimbatore-foundry-cluster.pdf), printed page 5). This page re-runs the same yearly model for a plant at TERI's upper figure, 1,200, to show what one such plant might save. The answer depends on which loads are smaller, so two mixes are shown. It is modelled, like the headline, and no plant has measured it.

## Result

| | Our simulated plant | 1,200 kWh, all side loads halved | 1,200 kWh, coil cooling kept |
|---|---:|---:|---:|
| Electricity per good tonne, before | 1,455 kWh | 1,200 kWh | 1,200 kWh |
| Middle estimate of the yearly saving | ₹29.8 lakh (5.5% of the bill) | **₹18.2 lakh (3.8%)** | ₹22.1 lakh (4.7%) |
| 8 in 10 modelled cases | ₹27.8 to 31.7 lakh | ₹16.8 to 19.6 lakh | ₹20.5 to 23.7 lakh |
| Months to earn back ₹32 lakh, after the ₹6,000 a month fee | 13.2 | **21.9** | 17.9 |
| CO₂ avoided a year, middle | 235 t | **133 t** | 168 t |
| If every fix is kept up all year | ₹33.7 lakh, 11.6 months | ₹20.9 lakh, 19.0 months | ₹25.1 lakh, 15.8 months |

The first column is the control: the script reproduces the published headline exactly before it changes anything.

**The figure to quote:** with its side loads halved, a plant at 1,200 kWh per good tonne would save about **₹18 lakh a year** in the middle estimate and earn back ₹32 lakh in about **22 months**. Our plant's ₹29.8 lakh and 13.2 months are for a plant that wastes more.

## Method

1. Start from the default yearly model (engine unchanged, data revision `r85f158189fe68f3`).
2. Multiply every load outside the melt by one factor, in the before and the after practice alike: sand plant and moulding, fettling and shot blast, dust collector, day lighting and fans, office, compressor air and unload power, cooling pumps and night lighting. Leak shares, the cooling after-run hours, the furnace, the 65% yield, the tariff, the contract demand, the costs and the fee are not changed.
3. Annual electricity is linear in that factor, so the factor that puts the before plant at exactly 1,200 kWh per good tonne is solved directly: **0.4996**. The side loads fall from 1.79 million to 0.89 million kWh a year; the furnace stays at 3.32 million.
4. Run the same Monte Carlo as the headline (5,000 seeded draws, seed 7) and take the middle value, P50. The payback is all-in, ₹32 lakh, on the saving after the ₹6,000 a month fee, as on the headline.

To repeat: `python scripts/cluster_case.py` from the repository root with the project environment. It writes [cluster_case.json](cluster_case.json) and takes under a minute.

## Is the scaling sensible?

Partly. Halving the shop's side loads describes a less mechanised plant with the same furnace, which is one of the reasons TERI gives for the spread. But it also halves the coil-cooling pumps, and those serve the furnace, not the shop: a plant with the same 1,200 kW furnace needs about the same cooling. So the nearest honest version keeps cooling as it is and scales the other side loads instead (factor 0.4135, last column). It saves more, ₹22.1 lakh, because the cooling line, our largest, stays whole. We show the first version as the figure to quote because it is the one we set out to compute and the more cautious of the two.

## Our plant without the cooling line

The cooling line (₹10.5 lakh with every fix kept up) assumes coil cooling may stop 2 hours after the last heat. We found no furnace maker's published figure in hours; makers tie coil cooling to the state of the lining and require emergency cooling for power cuts. So the same script also runs our own plant with the cooling practice left exactly as it is before: **₹19.7 lakh a year in the middle estimate (3.6% of the bill), 20.2 months to earn back ₹32 lakh, 145 t CO₂**. If every other fix is kept up, ₹22.9 lakh. This is the answer to "what is your payback with that line removed?"

## Limits

- **The gap may not be side loads at all.** At our assumed 65% yield the furnace alone uses about 945 kWh per good tonne. If a real plant reaches 1,200 because its yield is higher (about 79% would do it with our loads), its electricity and its rupee saving are the same as ours; only the per-tonne figure changes. We do not know which explanation fits a given plant. The ₹25,000 study is what finds out.
- **TERI's figures are from 2014-15** and are averages for the cluster.
- **Same contract demand.** Demand is still billed on the 90% floor of 1,900 kVA in every case, so no case gains from demand.
- **The furnace savings do not scale.** Shorter holds (₹4.9 lakh) and heat planning (₹3.4 to 3.6 lakh) stay almost the same, because the furnace is unchanged. The side-load lines halve.
- Everything else that limits the headline limits this too: a simulated plant, a modelled year, and a cooling line that needs the furnace maker's written after-run limit.
