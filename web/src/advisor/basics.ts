/**
 * Answers to what people ask first: the decision it helps with, the plant, the cheaper plan, what
 * a tonne costs, the pilot, and what the figures cover. Figures come from the loaded plant data.
 * Product facts are the ones in the README, the pilot plan and the hardware list; nothing is added.
 */
import type { AdvisorLang, AdvisorMetric, ClassificationResult, EvidenceLink, PlantDataSnapshot } from "./types.ts";
import type { Heat, Plant, Provenance } from "../api/types.ts";
import { dayLabel, num, pct, rs, time } from "../lib/format.ts";
import { fmtHeatLabel, fmtShortDate, heatDayIso, namedMonth, shiftIsoDate } from "./text.ts";
import type { Direct, Missing, NoHeats } from "./answers.ts";
import { CONTACT } from "../pages/ownerFacts.ts";

const clock = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
const minuteOf = (iso: string) => Number(time(iso).slice(0, 2)) * 60 + Number(time(iso).slice(3, 5));

/** Lowest and highest electricity cost of a heat. The log has no rupees, so a heat that crosses two prices has a range. */
export function heatCost(h: Heat, tariff: Plant["tariff"]): { low: number; high: number } | null {
  if (h.kwh == null || !h.tonnes) return null;
  const from = minuteOf(h.start);
  const to = Math.max(from + 1, minuteOf(h.end) >= from ? minuteOf(h.end) : minuteOf(h.end) + 1440);
  const prices = tariff.bands
    .filter((b) => [0, 1440].some((day) => b.start_hour * 60 + day < to && b.end_hour * 60 + day > from))
    .map((b) => tariff.energy_rs_per_unit * b.multiplier);
  if (!prices.length) return null;
  return { low: (h.kwh * Math.min(...prices)) / h.tonnes, high: (h.kwh * Math.max(...prices)) / h.tonnes };
}

/** Heats of one day, dearest first, and whether the first is dearest whatever the split between prices. */
export function rankByCost(heats: readonly Heat[], tariff: Plant["tariff"]) {
  const list = heats.flatMap((h) => { const c = heatCost(h, tariff); return c ? [{ h, ...c }] : []; }).sort((a, b) => b.low - a.low || b.high - a.high);
  return { list, clear: list.length > 0 && list.slice(1).every((x) => x.high < list[0].low) };
}
export const perTonneRs = (c: { low: number; high: number }) => (Math.round(c.low) === Math.round(c.high) ? rs(c.low, false) : `${rs(c.low, false)}–${rs(c.high, false)}`);

/**
 * The new contract demand a question asks about: the amount after "to" (Tamil "ஆக", Hindi "tak"),
 * or the only amount that is not today's contract. "unclear" when two amounts could each be it.
 */
export function cdTarget(question: string, current: number | null | undefined): number | "unclear" | null {
  // "1,850" is read as "1 850" once commas are gone.
  const norm = question.replace(/\b(\d{1,2}) (\d{3})\b/g, "$1$2");
  const amounts = [...norm.matchAll(/(\d[\d,]{2,})(?:\.\d+)?/g)].map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => n >= 500 && n <= 5000);
  if (!amounts.length) return null;
  const to = /\b(?:to|into|till|until)\s+(\d[\d,]{2,})|(\d[\d,]{2,})\s*(?:kva\s*)?(?:ஆக|ஆகக்|aaga|aaka|ku|tak|karna|kar)(?:\s|$)/.exec(norm);
  if (to) return Number((to[1] ?? to[2]).replace(/,/g, ""));
  const from = /\b(?:from|instead of|than|se)\s+(\d[\d,]{2,})|(\d[\d,]{2,})\s*(?:kva\s*)?(?:லிருந்து|இலிருந்து|இல் இருந்து|ilirundhu|lerundhu|se)(?:\s|$)/.exec(norm);
  const left = [...new Set(amounts.filter((n) => n !== current && n !== Number((from?.[1] ?? from?.[2] ?? "").replace(/,/g, ""))))];
  if (left.length === 1) return left[0];
  return left.length ? "unclear" : null;
}

export function basicAnswer(cls: ClassificationResult, lang: AdvisorLang, snap: PlantDataSnapshot, norm = ""): Direct | Missing | NoHeats | null {
  const { ask, entities } = cls;
  const say = (en: string, ta: string) => (lang === "ta" ? ta : en);
  const link = (en: string, ta: string, to: string): EvidenceLink => ({ label: say(en, ta), to });
  const metric = (en: string, ta: string, value: string, provenance: Provenance): AdvisorMetric => ({ label: say(en, ta), value, provenance });
  const card = (title: string, summary: string, more: Partial<Direct> = {}): Direct => ({
    title, summary, bullets: [], metrics: [], provenances: ["assumption"],
    uncertainty: say("UrjaLens is a prototype shown on a simulated foundry.", "UrjaLens ஒரு முன்மாதிரி; மாதிரி ஆலையில் காட்டப்படுகிறது."),
    evidenceLinks: [link("See the evidence", "சான்றைப் பார்", "/evidence#evidence-real")],
    ...more,
  });
  const lab = [link("Run the shift yourself", "ஷிஃப்டை நீங்களே இயக்குங்கள்", "/lab")];
  const plant = snap.plant?.data;
  const schedule = snap.schedule?.data;
  const impact = snap.impact?.data;
  const mv = snap.mv?.data;
  const todayIso = (snap.health?.data?.clock?.at ?? snap.overview?.data?.now)?.slice(0, 10) ?? null;
  const crew = say(
    "This is about price only. Whether and when to run the furnace is the crew's decision, under the site procedure.",
    "இது விலையைப் பற்றியது மட்டுமே. ஃபர்னஸை எப்போது இயக்குவது என்பதை ஆலை நடைமுறைப்படி பணியாளர்களே முடிவு செய்வார்கள்.",
  );
  const planRange = () => {
    const starts = schedule?.result.starts ?? [];
    const end = starts.length ? time(new Date(Date.parse(starts[starts.length - 1]) + schedule!.heat_cycle.minutes * 60_000).toISOString()) : "";
    return { starts, end };
  };

  switch (ask) {
    case "decision":
      return card(
        say("Start the next melt, or wait?", "அடுத்த ஹீட்டைத் தொடங்கலாமா, காத்திருக்கலாமா?"),
        say(
          "It helps the shift supervisor decide one thing: when the moulds are late, start the next melt on time or wait a little.",
          "ஷிஃப்ட் மேற்பார்வையாளர் ஒரு முடிவை எடுக்க உதவுகிறது: மோல்டுகள் தாமதமானால், அடுத்த ஹீட்டைத் திட்டப்படி தொடங்குவதா, சிறிது காத்திருப்பதா.",
        ),
        {
          bullets: [
            say("Iron melted too early sits in the furnace using power. The warning comes before the furnace starts.", "முன்கூட்டியே உருக்கிய இரும்பு ஃபர்னஸில் காத்திருந்து மின்சாரத்தை வீணாக்கும். ஃபர்னஸ் தொடங்கும் முன்பே எச்சரிக்கை வரும்."),
            say("The supervisor decides. UrjaLens switches nothing on or off.", "மேற்பார்வையாளரே முடிவு செய்கிறார். UrjaLens எதையும் இயக்காது, நிறுத்தாது."),
            say("The other pages help the owner choose what to fix first and which hours to plan for.", "மற்ற பக்கங்கள் எதை முதலில் சரிசெய்வது, எந்த நேரங்களில் உருக்குவது என்று உரிமையாளர் தேர்வு செய்ய உதவும்."),
          ],
          evidenceLinks: lab,
        },
      );

    case "plant_size": {
      if (!plant) return { missing: ["plant"] };
      const f = plant.furnace;
      const year = impact?.tn.baseline.good_castings_t;
      const shift = `${clock(plant.shift.start_hour)}–${clock(plant.shift.end_hour)}`;
      const planned = snap.overview?.data?.heats_today.planned;
      return card(
        say(`${plant.name}: a simulated ${plant.city} foundry`, `${plant.name}: மாதிரி ${plant.city === "Coimbatore" ? "கோயம்புத்தூர்" : plant.city} ஆலை`),
        say(
          `It is a simulated iron foundry in ${plant.city}, ${plant.name}, with one ${num(f.tonnes_per_heat, 1)} tonne induction furnace of ${num(f.power_kw)} kW.${year ? ` The model makes about ${num(year)} tonnes of good castings a year.` : ""}`,
          `இது கற்பனையான ஓர் இரும்பு வார்ப்பாலை (${plant.name}): ${num(f.tonnes_per_heat, 1)} டன் கொள்ளளவு, ${num(f.power_kw)} kW கொண்ட ஒரே இண்டக்ஷன் ஃபர்னஸ்.${year ? ` மாடலில் ஆண்டுக்குச் சுமார் ${num(year)} டன் நல்ல வார்ப்புகள்.` : ""}`,
        ),
        {
          bullets: [
            say(`Two shifts, ${shift}${planned ? `, with ${num(planned)} heats planned today` : ""}. It casts grey iron and SG (ductile) iron.`, `இரண்டு ஷிஃப்ட், ${shift}${planned ? `; இன்று ${num(planned)} ஹீட்கள் திட்டம்` : ""}. கிரே அயர்ன், SG (டக்டைல்) அயர்ன் வார்க்கிறது.`),
            say("No real company is behind this name.", "இந்தப் பெயரில் உண்மையான நிறுவனம் எதுவும் இல்லை."),
          ],
          metrics: [
            metric("Furnace", "ஃபர்னஸ்", `${num(f.tonnes_per_heat, 1)} t · ${num(f.power_kw)} kW`, "assumption"),
            metric("Contract demand", "கான்ட்ராக்ட் டிமாண்ட்", `${num(plant.contract_demand_kva)} kVA`, "assumption"),
            metric("Good castings from liquid metal", "உருகிய உலோகத்தில் நல்ல வார்ப்பு", pct(plant.casting_yield, 0), "assumption"),
          ],
        },
      );
    }

    case "same_output": {
      if (!schedule) return { missing: ["schedule"] };
      const { starts, end } = planRange();
      const usual = schedule.result.baseline_starts?.length;
      if (!starts.length || !usual) return null;
      const per = plant?.furnace.tonnes_per_heat;
      const same = starts.length === usual;
      return card(
        same ? say(`Same number of heats: ${num(starts.length)} in both plans`, `இரண்டு திட்டத்திலும் ${num(starts.length)} ஹீட்கள்`) : say(`${num(starts.length)} heats against ${num(usual)}`, `${num(usual)}-க்குப் பதில் ${num(starts.length)} ஹீட்கள்`),
        say(
          `${same ? "Yes, on heat count" : "No"}: the cheaper plan pours ${num(starts.length)} heats and the usual plan ${num(usual)}${same && per ? `, about ${num(starts.length * per, 0)} tonnes of liquid iron either way` : ""}. It saves by moving power use out of the peak hours, not by melting less.`,
          `${same ? "ஆம், ஹீட் எண்ணிக்கையில்" : "இல்லை"}: மலிவான திட்டத்தில் ${num(starts.length)} ஹீட்கள், வழக்கமான திட்டத்தில் ${num(usual)}${same && per ? `; இரண்டிலும் சுமார் ${num(starts.length * per, 0)} டன் உருகிய இரும்பு` : ""}. பீக் நேரப் பயன்பாட்டைக் குறைப்பதால் சேமிப்பு; குறைவாக உருக்குவதால் அல்ல.`,
        ),
        {
          bullets: [
            say(`It ends at about ${end}, inside the shift, so the plan needs no overtime.`, `சுமார் ${end}-க்கு ஷிஃப்ட்டுக்குள்ளேயே முடியும்; ஓவர்டைம் தேவையில்லை.`),
            say("The plan counts heats of a set weight. Real tonnes depend on what is charged and on rejects.", "திட்டம் நிலையான எடையுள்ள ஹீட்களை எண்ணுகிறது. உண்மையான டன், சார்ஜ் எடையையும் நிராகரிப்பையும் பொறுத்தது."),
          ],
          metrics: [
            metric("Cheaper plan", "மலிவான திட்டம்", say(`${num(starts.length)} heats`, `${num(starts.length)} ஹீட்கள்`), "modelled"),
            metric("Usual plan", "வழக்கமான திட்டம்", say(`${num(usual)} heats`, `${num(usual)} ஹீட்கள்`), "modelled"),
          ],
          provenances: ["modelled"],
          uncertainty: say("Modelled. A breakdown or late moulds can change what is really poured.", "மாடல் கணிப்பு. பழுது அல்லது மோல்டு தாமதம் உண்மையான உற்பத்தியை மாற்றலாம்."),
          evidenceLinks: [link("Compare the two plans", "இரண்டு திட்டங்களையும் ஒப்பிடு", "/scheduler#schedule-controls")],
        },
      );
    }

    case "all_night": {
      if (!plant || !schedule) return { missing: [plant ? "schedule" : "plant"] };
      const night = plant.tariff.bands.filter((b) => b.band === "night");
      const hours = night.reduce((n, b) => n + b.end_hour - b.start_hour, 0);
      const n = schedule.inputs.n_heats;
      const need = (n * schedule.heat_cycle.minutes) / 60;
      const shift = `${clock(plant.shift.start_hour)}–${clock(plant.shift.end_hour)}`;
      const less = pct(1 - (night[0]?.multiplier ?? 1), 0);
      const more = pct((plant.tariff.bands.find((b) => b.band === "peak")?.multiplier ?? 1) - 1, 0);
      return card(
        say("The night is too short for every heat", "எல்லா ஹீட்களுக்கும் இரவு போதாது"),
        say(
          `The night is too short: ${num(n)} heats on one furnace take about ${num(need, 0)} hours, and the cheap night lasts ${num(hours)}. This plant also works ${shift}, so the plan stays inside those shifts.`,
          `இரவு போதாது: ஒரே ஃபர்னஸில் ${num(n)} ஹீட்களுக்குச் சுமார் ${num(need, 0)} மணி நேரம் தேவை; மலிவான இரவு ${num(hours)} மணி நேரம் மட்டுமே. ஆலையும் ${shift} மட்டுமே இயங்குகிறது; திட்டம் அதற்குள் அமைகிறது.`,
        ),
        {
          bullets: [
            say(`Night power is only ${less} below the normal price. The larger gain is staying out of the peak, which costs ${more} more.`, `இரவு மின்சாரம் சாதாரண விலையை விட ${less} மட்டுமே குறைவு. ${more} கூடுதலான பீக் நேரத்தைத் தவிர்ப்பதே பெரிய லாபம்.`),
            say("Moulds arrive through the day and the floor holds only a few, so heats have to be spread out.", "மோல்டுகள் நாள் முழுவதும் வருகின்றன; தளத்தில் சில மட்டுமே வைக்க முடியும். அதனால் ஹீட்களைப் பிரித்து வைக்க வேண்டும்."),
            say("A night shift would need people on site. Its cost is not in this data.", "இரவு ஷிஃப்ட்டுக்கு ஆட்கள் தேவை. அந்தச் செலவு இந்தத் தரவில் இல்லை."),
          ],
          provenances: ["modelled"],
          uncertainty: say("Modelled for this one plant and its shift hours.", "இந்த ஒரு ஆலைக்கும் அதன் ஷிஃப்ட் நேரத்திற்குமான மாடல்."),
          evidenceLinks: [link("Try other plans", "வேறு திட்டங்களை முயற்சிக்க", "/scheduler#schedule-controls")],
        },
      );
    }

    case "cost_tonne": {
      const heats = snap.heats?.data;
      if (!plant || !heats) return { missing: [plant ? "heats" : "plant"] };
      const unit = plant.tariff.energy_rs_per_unit;
      const peak = plant.tariff.bands.find((b) => b.band === "peak")?.multiplier ?? 1;
      const rows = heats.by_grade.filter((g) => g.mean_sec_kwh_per_t != null);
      if (!rows.length) return null;
      const at = (mult: number) => rows.map((g) => `${rs(g.mean_sec_kwh_per_t! * unit * mult, false)} ${say("for", "-")} ${g.grade}`).join(say(" and ", ", "));
      const b = impact?.tn.baseline;
      const plantCost = b?.total_cost_rs && b.good_castings_t ? b.total_cost_rs / b.good_castings_t : null;
      return card(
        say("Furnace power for one tonne", "ஒரு டன்னுக்கு ஃபர்னஸ் மின்சாரம்"),
        say(
          `Melting one tonne of liquid iron costs about ${at(1)} in power at the normal price. In the peak hours it is ${at(peak)}.`,
          `ஒரு டன் இரும்பை உருக்கச் சாதாரண விலையில் மின்சாரச் செலவு சுமார் ${at(1)}. பீக் நேரத்தில் ${at(peak)}.`,
        ),
        {
          bullets: [
            say(`That is ${rows.map((g) => `${num(g.mean_sec_kwh_per_t)} kWh a tonne for ${g.grade}`).join(" and ")}, times ${rs(unit, false, 2)} a unit. Furnace only, energy charge only.`, `${rows.map((g) => `${g.grade}: டன்னுக்கு ${num(g.mean_sec_kwh_per_t)} kWh`).join(", ")}; யூனிட்டுக்கு ${rs(unit, false, 2)}. ஃபர்னஸ், மின் பயன்பாட்டுக் கட்டணம் மட்டும்.`),
            ...(plantCost ? [say(`For the whole plant, with the demand charge, the model gives about ${rs(plantCost, false)} for each tonne of good castings before any fix.`, `டிமாண்ட் கட்டணம் உட்பட முழு ஆலைக்கும், திருத்தங்களுக்கு முன், ஒரு டன் நல்ல வார்ப்புக்குச் சுமார் ${rs(plantCost, false)} (மாடல்).`)] : []),
          ],
          metrics: rows.map((g) => metric(`${g.grade}, normal price`, `${g.grade}, சாதாரண விலை`, `${rs(g.mean_sec_kwh_per_t! * unit, false)}/t`, "simulated")),
          provenances: ["simulated", plant.tariff.provenance],
          uncertainty: say("Worked out from average energy per tonne and the published tariff. The heat log itself holds no rupees.", "சராசரி மின்சாரத்தையும் வெளியிடப்பட்ட கட்டணத்தையும் கொண்டு கணக்கிட்டது. ஹீட் பதிவில் ரூபாய் இல்லை."),
          evidenceLinks: [link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
        },
      );
    }

    case "costliest_heat": {
      const all = snap.heats?.data?.heats;
      if (!plant || !all) return { missing: [plant ? "heats" : "plant"] };
      const days = [...new Set(all.map(heatDayIso))].sort();
      const today = todayIso ?? days.at(-1) ?? "";
      const wanted = entities?.isoDate ?? (entities?.monthDay ? days.find((d) => d.endsWith(entities.monthDay ?? "")) : null) ?? (entities?.relativeDay === "yesterday" ? shiftIsoDate(today, -1) : today);
      const day = all.filter((h) => heatDayIso(h) === wanted);
      if (!day.length) return { noHeats: wanted };
      const { list, clear } = rankByCost(day, plant.tariff);
      if (!list.length) return null;
      const when = wanted === today ? say("today", "இன்று") : say(`on ${fmtShortDate(wanted)}`, `${fmtShortDate(wanted)} அன்று`);
      const name = (h: Heat) => fmtHeatLabel(h.heat_no, h.heat_id, lang);
      const cheap = /\b(cheap\w*|least|lowest|sasta|sasti|kammi)\b|குறைந்த|மலிவ/.test(norm);
      const byHigh = [...list].sort((a, b) => a.high - b.high);
      const low = byHigh[0];
      const lowClear = byHigh.slice(1).every((x) => x.low > low.high);
      const x = cheap ? low : list[0];
      const sure = cheap ? lowClear : clear;
      const next = cheap ? byHigh[1] : list[1];
      const kwh = (h: Heat) => say(`${num(h.sec_kwh_per_t)} kWh a tonne`, `டன்னுக்கு ${num(h.sec_kwh_per_t)} kWh`);
      return card(
        sure
          ? say(`${cheap ? "Lowest" : "Highest"} power cost per tonne ${when}: ${name(x.h)}`, `${when} டன்னுக்கு ${cheap ? "குறைந்த" : "அதிக"} மின் செலவு: ${name(x.h)}`)
          : say(`Power cost per tonne ${when}: too close to call`, `${when} டன்னுக்கு மின் செலவு: வித்தியாசம் சிறியது`),
        sure
          ? say(
              `By rupees per tonne, ${name(x.h)} cost ${cheap ? "least" : "most"} ${when}: about ${perTonneRs(x)} of power for each tonne of liquid iron, at ${kwh(x.h)}.${next ? ` Next was ${name(next.h)}, at ${perTonneRs(next)}.` : ""}`,
              `டன்னுக்கான ரூபாயில் ${when} ${cheap ? "குறைந்த" : "அதிக"} செலவு ${name(x.h)}: ஒரு டன் உருகிய இரும்புக்குச் சுமார் ${perTonneRs(x)} மின்சாரம் (${kwh(x.h)}).${next ? ` அடுத்து ${name(next.h)}: ${perTonneRs(next)}.` : ""}`,
            )
          : say(
              `By rupees per tonne, ${name(x.h)} (${perTonneRs(x)}) and ${name(next.h)} (${perTonneRs(next)}) are too close to name one ${when}, because a heat that crosses two prices only has a range.`,
              `டன்னுக்கான ரூபாயில் ${name(x.h)} (${perTonneRs(x)}), ${name(next.h)} (${perTonneRs(next)}) இரண்டும் மிக அருகில்; இரண்டு விலை நேரங்களைக் கடக்கும் ஹீட்டுக்கு வரம்பு மட்டுமே சொல்ல முடியும்.`,
            ),
        {
          bullets: [
            ...(cheap ? byHigh : list).slice(0, 4).map((r) => `${name(r.h)} (${r.h.grade ?? "—"}, ${time(r.h.start)}): ${perTonneRs(r)}, ${kwh(r.h)}.`),
            say("Worst by waiting time is a different question; ask which heat waited longest.", "காத்திருந்த நேரத்தில் மோசமானது வேறு கேள்வி; எந்த ஹீட் அதிக நேரம் காத்திருந்தது என்று கேளுங்கள்."),
          ],
          provenances: ["simulated", plant.tariff.provenance],
          uncertainty: say("Furnace energy charge only, worked out from each heat's units, weight and hours. The log holds no rupees for a heat.", "ஃபர்னஸ் மின் பயன்பாட்டுக் கட்டணம் மட்டும்; ஒவ்வொரு ஹீட்டின் யூனிட், எடை, நேரத்திலிருந்து கணக்கிட்டது. பதிவில் ஹீட் வாரியாக ரூபாய் இல்லை."),
          evidenceLinks: [link(`Open ${name(x.h)}`, name(x.h), `/heats?heat=${encodeURIComponent(x.h.heat_id)}`), link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
        },
      );
    }

    case "sec_target": {
      const rows = snap.heats?.data?.by_grade;
      if (!rows) return { missing: ["heats"] };
      return card(
        say("Good energy per tonne for this plant", "இந்த ஆலைக்கு டன்னுக்கு நல்ல மின்சார அளவு"),
        say(
          `For this furnace, good is ${rows.map((g) => `${num(g.target_sec_kwh_per_t)} kWh or less a tonne for ${g.grade}`).join(" and ")}. Lately it averages ${rows.map((g) => num(g.mean_sec_kwh_per_t)).join(" and ")}.`,
          `இந்த ஃபர்னஸுக்கு நல்ல அளவு: ${rows.map((g) => `${g.grade} டன்னுக்கு ${num(g.target_sec_kwh_per_t)} kWh அல்லது அதற்குக் குறைவு`).join(", ")}. சமீபத்திய சராசரி ${rows.map((g) => num(g.mean_sec_kwh_per_t)).join(", ")}.`,
        ),
        {
          bullets: [say("These are this plant's own practice targets, per tonne of liquid metal in the furnace. I hold no figures for other foundries.", "இவை இந்த ஆலையின் சொந்த இலக்குகள்; ஃபர்னஸில் ஒரு டன் உருகிய உலோகத்திற்கு. மற்ற ஆலைகளின் எண்கள் இங்கே இல்லை.")],
          metrics: rows.map((g) => metric(`${g.grade}: average and target`, `${g.grade}: சராசரி, இலக்கு`, `${num(g.mean_sec_kwh_per_t)} / ${num(g.target_sec_kwh_per_t)} kWh/t`, "simulated")),
          provenances: ["simulated"],
          uncertainty: say("Targets set for the simulated plant. A real furnace needs its own.", "மாதிரி ஆலைக்கான இலக்குகள். உண்மையான ஃபர்னஸுக்குத் தனி இலக்கு தேவை."),
          evidenceLinks: [link("All heats", "அனைத்து ஹீட்கள்", "/heats")],
        },
      );
    }

    case "other_plants":
      return card(
        say("Not proven in a real foundry yet", "உண்மையான ஆலையில் இன்னும் நிரூபிக்கப்படவில்லை"),
        say(
          "Not known yet: no plant has run UrjaLens. Parts of it were tested on real public data, and the results were mixed.",
          "இன்னும் தெரியாது: எந்த ஆலையும் UrjaLens-ஐ இயக்கவில்லை. சில பகுதிகள் உண்மையான பொதுத் தரவில் சோதிக்கப்பட்டன; முடிவுகள் கலவையானவை.",
        ),
        {
          bullets: [
            say("The leak check caught 4 of 4 leaks in the 2020 data it was built on, and 0 of 2 in 2022 data it had never seen.", "கசிவு சோதனை அது உருவாக்கப்பட்ட 2020 தரவில் 4 of 4, அது பார்க்காத 2022 தரவில் 0 of 2 கசிவுகளைக் கண்டறிந்தது."),
            say("The savings method missed its accuracy limit on a Korean steel plant's meter, so no saving is claimed there.", "சேமிப்புக் கணக்கு முறை ஒரு கொரிய எஃகு ஆலையின் மீட்டரில் துல்லிய வரம்பை எட்டவில்லை; அங்கே சேமிப்பு எதுவும் கோரப்படவில்லை."),
            say("The next step is one foundry for 90 days, read-only first.", "அடுத்த படி: ஒரு ஆலையில் 90 நாள், முதலில் படிக்க மட்டும்."),
          ],
          provenances: ["measured", "assumption"],
          uncertainty: say("Another foundry has its own furnace, moulds and tariff. Its results have to be measured there.", "ஒவ்வொரு ஆலைக்கும் தனி ஃபர்னஸ், மோல்டு, கட்டணம். அங்கேயே அளந்து பார்க்க வேண்டும்."),
        },
      );

    case "first_meters": {
      const kits = impact?.capex.kits;
      if (!kits) return { missing: ["impact"] };
      const list = (k: typeof kits.full) => k.components.map((c) => `${num(c.qty)} x ${c.item}`).join(", ");
      return card(
        say("Start with the main supply and the furnace", "மெயின் சப்ளை, ஃபர்னஸ் முதலில்"),
        say(
          `First an EasyLogic PM2230 meter on the main supply, a PowerTag Rope sensor on the furnace, and a Panel Server PAS600 that collects their readings, all from Schneider Electric. Installed, this Starter kit is about ${rs(kits.starter.installed_planning_rs)}.`,
          `முதலில் மூன்று Schneider Electric சாதனங்கள்: மெயின் சப்ளையில் EasyLogic PM2230 மீட்டர், ஃபர்னஸில் PowerTag Rope சென்சார், அளவீடுகளைச் சேகரிக்கும் Panel Server PAS600. நிறுவலுடன் இந்த Starter kit சுமார் ${rs(kits.starter.installed_planning_rs)}.`,
        ),
        {
          bullets: [
            say(`The Full kit, about ${rs(kits.full.installed_planning_rs)}, adds the air compressor, cooling and the sand plant: ${list(kits.full)}.`, `Full kit (சுமார் ${rs(kits.full.installed_planning_rs)}) கம்பிரசர், குளிரூட்டல், மணல் ஆலையையும் சேர்க்கிறது: ${list(kits.full)}.`),
            say("The first study needs only the meter file you already have. Your electrician and an integrator decide the exact places.", "முதல் ஆய்வுக்கு உங்களிடம் உள்ள மீட்டர் கோப்பு போதும். சரியான இடங்களை உங்கள் மின்பணியாளரும் நிறுவுநரும் முடிவு செய்வார்கள்."),
          ],
          uncertainty: say("Planning figures, not a quote. No plant has installed the kit, and the gateway has only been tested on an emulated meter.", "திட்டமிடல் எண்கள்; மேற்கோள் அல்ல. எந்த ஆலையும் இன்னும் நிறுவவில்லை; கேட்வே மாதிரி மீட்டரில் மட்டுமே சோதிக்கப்பட்டது."),
          evidenceLinks: [link("What it costs", "செலவு", "/impact")],
        },
      );
    }

    case "study": {
      const fee = impact?.payback_scenarios?.capex_cases.exclusions.match(/Rs\.? ?([\d,]+) (?:Energy X-Ray|meter-file study)/)?.[1];
      const price = fee ? rs(Number(fee.replace(/,/g, "")), false) : null;
      const stop = /\b(stop|only|just|enough|walk away|leave it|quit|then (what|stop)|nothing (else|more)|without (buying|any hardware|hardware|the kit|meters)|ruk\w*|bas)\b|நிறுத்த|மட்டும்/.test(norm);
      return card(
        stop ? say("Yes, you can stop after the study", "ஆம், ஆய்வுக்குப் பிறகு நிறுத்தலாம்") : say(`The study${price ? `, ${price}` : ""}: your own meter file, read with you`, `ஆய்வு${price ? ` (${price})` : ""}: உங்கள் சொந்த மீட்டர் கோப்பு, உங்களுடன்`),
        say(
          `${stop ? "Yes. You can stop after the study: you keep the report and the data, and nothing more is bought. " : ""}The study${price ? ` costs ${price} and` : ""} needs no hardware: about three and a half days of work on your own meter file, bills and heat log. The free Energy X-Ray finds the patterns in your browser; the study adds a site visit, checks of the data, a match against your bills and a meeting to go through it with you.`,
          `${stop ? "ஆம். ஆய்வுக்குப் பிறகு நிறுத்தலாம்: அறிக்கையும் தரவும் உங்களிடம் இருக்கும்; வேறு எதையும் வாங்க வேண்டியதில்லை. " : ""}ஆய்வுக்கு${price ? ` ${price};` : ""} உபகரணம் தேவையில்லை: உங்கள் மீட்டர் கோப்பு, மின் ரசீதுகள், ஹீட் பதிவு மீது சுமார் மூன்றரை நாள் வேலை. இலவச Energy X-Ray உங்கள் உலாவியிலேயே போக்குகளைக் காட்டும்; ஆய்வு அதனுடன் நேரடி வருகை, தரவுச் சரிபார்ப்பு, ரசீதுடன் ஒப்பீடு, உங்களுடன் ஒரு கலந்துரையாடல் சேர்க்கிறது.`,
        ),
        {
          bullets: [
            say("It ends with one decision: the Full kit, the Starter kit, a walk-round with your electrician first, or stop.", "முடிவில் ஒரே தேர்வு: Full kit, Starter kit, முதலில் மின்பணியாளருடன் ஒரு சுற்று, அல்லது நிறுத்துவது."),
            say("A meter file cannot show single machines: which one idles at night, or how long the furnace holds, needs meters on those feeders.", "மீட்டர் கோப்பில் தனி இயந்திரங்கள் தெரியாது: இரவில் எது ஓடுகிறது, ஃபர்னஸ் எவ்வளவு நேரம் காத்திருக்கிறது என்பதற்கு அந்த இணைப்புகளில் மீட்டர் தேவை."),
            say("It is not a detailed energy audit by a BEE-empanelled auditor.", "இது BEE பட்டியலில் உள்ள தணிக்கையாளரின் விரிவான ஆற்றல் தணிக்கை அல்ல."),
          ],
          uncertainty: say("Planning figures. No study has been done at a real plant yet.", "திட்டமிடல் எண்கள். இன்னும் எந்த உண்மையான ஆலையிலும் ஆய்வு செய்யப்படவில்லை."),
          evidenceLinks: [link("Try the free check on a meter file", "மீட்டர் கோப்பில் இலவசச் சோதனை", "/xray"), link("What it costs", "செலவு", "/impact")],
        },
      );
    }

    case "sec_month": {
      const pair = snap.overview?.data?.sec_comparison;
      const p = pair?.primary;
      if (!pair) return { missing: ["overview"] };
      if (!p?.value || !p.baseline_value) return null;
      const week = pair.last_7d?.value ? pair.last_7d : null;
      const grades = (snap.heats?.data?.by_grade ?? []).filter((g) => g.mean_sec_kwh_per_t != null);
      const furnaceSec = grades.length ? grades.map((g) => `${num(g.mean_sec_kwh_per_t)} (${g.grade})`).join(say(" and ", ", ")) : null;
      return card(
        say(`${num(p.value)} kWh per tonne of good castings`, `நல்ல வார்ப்பு டன்னுக்கு ${num(p.value)} kWh`),
        say(
          `About ${num(p.value)} kWh of electricity for each tonne of good castings, over the ${num(p.days)} counted days after the fixes. Before them it was ${num(p.baseline_value)}, over ${num(p.baseline_days)} counted days: ${pct(1 - p.value / p.baseline_value, 1)} less.`,
          `ஒரு டன் நல்ல வார்ப்புக்குச் சுமார் ${num(p.value)} kWh மின்சாரம்; திருத்தங்களுக்குப் பிறகு எண்ணப்பட்ட ${num(p.days)} நாட்களில். அதற்கு முன் ${num(p.baseline_days)} நாட்களில் ${num(p.baseline_value)}: ${pct(1 - p.value / p.baseline_value, 1)} குறைவு.`,
        ),
        {
          bullets: [
            ...(week ? [say(`The last ${num(week.days)} production days: ${num(week.value)} kWh a tonne.`, `கடைசி ${num(week.days)} உற்பத்தி நாட்கள்: டன்னுக்கு ${num(week.value)} kWh.`)] : []),
            say("It counts the whole site's electricity, not only the furnace, divided by the tonnes of good castings, not of liquid iron.", "இது ஃபர்னஸ் மட்டுமல்ல, ஆலை முழுவதின் மின்சாரத்தையும் நல்ல வார்ப்பின் டன்னால் வகுக்கிறது; உருகிய இரும்பின் டன்னால் அல்ல."),
            ...(furnaceSec ? [say(`The furnace alone uses ${furnaceSec} kWh for each tonne of liquid iron.`, `ஃபர்னஸ் மட்டும் ஒரு டன் உருகிய இரும்புக்கு ${furnaceSec} kWh.`)] : []),
            say("A day counts only if every heat was weighed and the meter record is complete.", "எல்லா ஹீட்களும் எடை போடப்பட்டு, மீட்டர் பதிவு முழுமையாக இருந்தால் மட்டுமே அந்த நாள் சேரும்."),
          ],
          metrics: [
            metric("Now, per good tonne", "இப்போது, நல்ல டன்னுக்கு", `${num(p.value)} kWh`, "simulated"),
            metric("Before the fixes", "திருத்தங்களுக்கு முன்", `${num(p.baseline_value)} kWh`, "simulated"),
          ],
          provenances: ["simulated"],
          uncertainty: say("Simulated plant. A real plant's figure needs its own meter file and weighed heats.", "மாதிரி ஆலை. உண்மையான ஆலைக்கு அதன் மீட்டர் கோப்பும் எடை போட்ட ஹீட்களும் தேவை."),
          evidenceLinks: [link("Open Savings", "சேமிப்பு விவரம்", "/savings#mv-verified")],
        },
      );
    }

    case "max_demand": {
      // A named month is answered from that month's own record.
      if (namedMonth(norm, (snap.health?.data?.clock.at ?? snap.overview?.data?.now)?.slice(0, 10) ?? null)) return null;
      const t = plant?.tariff;
      const cd = impact?.owner_options?.contract_demand;
      const risk = (snap.actions?.data?.actions ?? snap.overview?.data?.actions ?? []).find((f) => f.kind === "risk" && f.detective === "max_demand");
      if (!t || !plant) return { missing: ["plant"] };
      const floor = t.demand_floor_kva ?? 0.9 * plant.contract_demand_kva;
      const floorRs = floor * t.demand_rs_per_kva_month;
      const pr = (risk?.params ?? {}) as { max_kva?: number; start?: string };
      const past = cd?.monthly_md.filter((m) => m.complete) ?? [];
      const monthName = (ym: string) => `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
      const allBelow = past.length > 0 && past.every((m) => (m.md_kva ?? 0) < floor);
      return card(
        say("Maximum demand: the month's highest 15 minutes", "அதிகபட்ச டிமாண்ட்: மாதத்தின் உச்ச 15 நிமிடம்"),
        say(
          `Maximum demand is the month's highest 15-minute average load, in kVA. The demand charge is ${rs(t.demand_rs_per_kva_month, false)} a month for each kVA of it, and never less than 90% of the ${num(plant.contract_demand_kva)} kVA contract, ${num(floor)} kVA, which alone is about ${rs(floorRs)} a month.`,
          `அதிகபட்ச டிமாண்ட் என்பது மாதத்தின் உச்ச 15 நிமிட சராசரி சுமை (kVA). அதன் ஒவ்வொரு kVA-க்கும் மாதம் ${rs(t.demand_rs_per_kva_month, false)} டிமாண்ட் கட்டணம்; ${num(plant.contract_demand_kva)} kVA கான்ட்ராக்டின் 90%, அதாவது ${num(floor)} kVA-க்குக் குறையாது. அந்தக் குறைந்தபட்சமே மாதம் சுமார் ${rs(floorRs)}.`,
        ),
        {
          bullets: [
            ...(risk && pr.max_kva && pr.start
              ? [say(
                  `This month the highest block so far was ${num(pr.max_kva)} kVA at ${time(pr.start)} on ${fmtShortDate(pr.start.slice(0, 10))}, when the sand plant and the furnace started together. One 15-minute block is enough: it puts this month's demand charge about ${rs(risk.rs_per_month, false)} higher. That is a cost risk, never counted as a saving.`,
                  `இந்த மாதம் இதுவரை உச்சம் ${num(pr.max_kva)} kVA, ${fmtShortDate(pr.start.slice(0, 10))} அன்று ${time(pr.start)}-க்கு; மணல் ஆலையும் ஃபர்னஸும் ஒன்றாகத் தொடங்கின. ஒரு 15 நிமிட உச்சமே போதும்: இந்த மாத டிமாண்ட் கட்டணம் சுமார் ${rs(risk.rs_per_month, false)} கூடுகிறது. இது செலவு ஆபத்து; சேமிப்பாகக் கணக்கிடப்படாது.`,
                )]
              : []),
            ...(allBelow ? [say(`From ${monthName(past[0].month)} to ${monthName(past.at(-1)!.month)} the highest block stayed below ${num(floor)} kVA, so those months were billed on the floor.`, `${monthName(past[0].month)} முதல் ${monthName(past.at(-1)!.month)} வரை உச்சம் ${num(floor)} kVA-க்குக் கீழ் இருந்தது; அந்த மாதங்கள் குறைந்தபட்ச அளவிலேயே கட்டணம்.`)] : []),
            say("Spacing out the sand plant and furnace starts keeps the peak down. Whether the contract itself can be lowered is a separate question.", "மணல் ஆலை, ஃபர்னஸ் தொடக்கங்களுக்கு இடைவெளி விட்டால் உச்சம் குறையும். கான்ட்ராக்டையே குறைக்கலாமா என்பது தனிக் கேள்வி."),
          ],
          metrics: [
            metric("Demand charge", "டிமாண்ட் கட்டணம்", `${rs(t.demand_rs_per_kva_month, false)}/kVA/${say("month", "மாதம்")}`, t.provenance),
            metric("Billing floor", "குறைந்தபட்ச அளவு", `${num(floor)} kVA`, t.provenance),
            ...(pr.max_kva ? [metric("This month's peak so far", "இந்த மாத உச்சம் இதுவரை", `${num(pr.max_kva)} kVA`, "simulated" as Provenance)] : []),
          ],
          provenances: [t.provenance, "simulated"],
          uncertainty: say("Tariff as published; check the billed demand on the plant's own bill.", "வெளியிடப்பட்ட கட்டணம்; ஆலையின் மின் ரசீதில் டிமாண்ட் கட்டணத்தைச் சரிபார்க்கவும்."),
          evidenceLinks: [link("Today's load", "இன்றைய சுமை", "/#overview-load")],
        },
      );
    }

    case "cd_cut": {
      const cd = impact?.owner_options?.contract_demand;
      if (!impact) return { missing: ["impact"] };
      if (!cd?.rows.length) return null;
      const asked = cdTarget(norm, cd.including_current_month.current_cd_kva);
      const row = cd.rows.find((r) => r.contract_demand_kva === asked) ?? null;
      const inc = (kva: number) => cd.including_current_month.rows.find((r) => r.contract_demand_kva === kva);
      const nov = cd.monthly_md.find((m) => !m.complete);
      const line = (r: (typeof cd.rows)[number]) => {
        const i = inc(r.contract_demand_kva);
        return say(
          `${num(r.contract_demand_kva)} kVA: floor ${num(r.floor_kva)} kVA, about ${rs(r.saving_rs_yr)} a year on the complete months${i ? `; ${rs(i.saving_rs_yr)} counting this month so far${i.levy_risk ? ", with a levy risk" : ""}` : ""}.`,
          `${num(r.contract_demand_kva)} kVA: குறைந்தபட்சம் ${num(r.floor_kva)} kVA; முழு மாதங்களில் ஆண்டுக்குச் சுமார் ${rs(r.saving_rs_yr)}${i ? `; இந்த மாதத்தையும் சேர்த்தால் ${rs(i.saving_rs_yr)}${i.levy_risk ? ", அபராத ஆபத்துடன்" : ""}` : ""}.`,
        );
      };
      const monthName = (ym: string) => `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
      const months = `${monthName(cd.months_used[0])} ${say("to", "முதல்")} ${monthName(cd.months_used.at(-1)!)}`;
      // Two amounts and no word saying which is the new one, or one the table does not hold: ask.
      if (!row) {
        const options = cd.rows.map((x) => num(x.contract_demand_kva)).join(", ");
        return card(
          say("Which contract demand do you mean?", "எந்த கான்ட்ராக்ட் டிமாண்டைக் கேட்கிறீர்கள்?"),
          asked === "unclear"
            ? say(`Your question names more than one amount. Which is the new contract demand? The worked-out options are ${options} kVA; ask for one of them, for example "reduce contract demand to ${num(cd.rows[1]?.contract_demand_kva ?? cd.rows[0].contract_demand_kva)} kVA".`, `உங்கள் கேள்வியில் ஒன்றுக்கு மேற்பட்ட அளவுகள் உள்ளன. புதிய கான்ட்ராக்ட் டிமாண்ட் எது? கணக்கிட்ட வாய்ப்புகள்: ${options} kVA; அவற்றில் ஒன்றைக் கேளுங்கள், உதாரணமாக "கான்ட்ராக்ட் டிமாண்டை ${num(cd.rows[1]?.contract_demand_kva ?? cd.rows[0].contract_demand_kva)} kVA ஆகக் குறைக்கலாமா".`)
            : say(`${asked ? `I have no worked-out figure for ${num(asked)} kVA. ` : ""}The worked-out options are ${options} kVA. Ask for one of them to see its floor, its saving and its risk.`, `${asked ? `${num(asked)} kVA-க்குக் கணக்கு இல்லை. ` : ""}கணக்கிட்ட வாய்ப்புகள்: ${options} kVA. அதன் குறைந்தபட்சம், சேமிப்பு, ஆபத்தைப் பார்க்க அவற்றில் ஒன்றைக் கேளுங்கள்.`),
          {
            bullets: cd.rows.map(line),
            provenances: ["modelled", "simulated"],
            evidenceLinks: [link("The contract-demand table on Impact", "Impact பக்கத்தில் கான்ட்ராக்ட் டிமாண்ட் அட்டவணை", "/impact")],
          },
        );
      }
      const r = row;
      const i = inc(r.contract_demand_kva);
      return card(
        row ? say(`Contract demand ${num(r.contract_demand_kva)} kVA: possible, check the peak first`, `கான்ட்ராக்ட் டிமாண்ட் ${num(r.contract_demand_kva)} kVA: சாத்தியம், முதலில் உச்சத்தைப் பாருங்கள்`) : say("Cutting the contract demand: possible, check the peak first", "கான்ட்ராக்ட் டிமாண்டைக் குறைத்தல்: சாத்தியம், முதலில் உச்சத்தைப் பாருங்கள்"),
        say(
          `${row ? "Possibly, but check first." : `The worked-out options are ${cd.rows.map((x) => `${num(x.contract_demand_kva)}`).join(", ")} kVA.`} At ${num(r.contract_demand_kva)} kVA the 90% floor also moves down, to ${num(r.floor_kva)} kVA. On the complete months, ${months}, that saves about ${rs(r.saving_rs_yr)} a year.${nov && i ? ` But on ${fmtShortDate(nov.md_at.slice(0, 10))} one 15-minute block reached ${num(nov.md_kva)} kVA${(nov.md_kva ?? 0) > r.contract_demand_kva ? `, above ${num(r.contract_demand_kva)}` : ""}: counting this month so far the saving is ${rs(i.saving_rs_yr)}${i.levy_risk ? ", and there is a risk of the levy for exceeding the contract" : ""}.` : ""}`,
          `${row ? "சாத்தியம், ஆனால் முதலில் சரிபார்க்கவும்." : `கணக்கிட்ட வாய்ப்புகள்: ${cd.rows.map((x) => num(x.contract_demand_kva)).join(", ")} kVA.`} ${num(r.contract_demand_kva)} kVA-இல் 90% குறைந்தபட்ச அளவும் ${num(r.floor_kva)} kVA-க்குக் குறையும். முழு மாதங்களில் (${months}) ஆண்டுக்குச் சுமார் ${rs(r.saving_rs_yr)} சேமிப்பு.${nov && i ? ` ஆனால் ${fmtShortDate(nov.md_at.slice(0, 10))} அன்று ஒரு 15 நிமிடம் ${num(nov.md_kva)} kVA-ஐ எட்டியது${(nov.md_kva ?? 0) > r.contract_demand_kva ? `; இது ${num(r.contract_demand_kva)}-ஐ விட அதிகம்` : ""}. இந்த மாதத்தையும் சேர்த்தால் சேமிப்பு ${rs(i.saving_rs_yr)}${i.levy_risk ? "; கான்ட்ராக்டைத் தாண்டியதற்கான அபராத ஆபத்தும் உண்டு" : ""}.` : ""}`,
        ),
        {
          bullets: [
            ...cd.rows.filter((x) => x !== r).map(line),
            say("This is an owner option, not added to the headline saving. Check the TN Supply Code procedure and the levy for exceeding contracted demand before applying.", "இது உரிமையாளரின் தேர்வு; முக்கியச் சேமிப்பு எண்ணில் சேர்க்கப்படவில்லை. விண்ணப்பிக்கும் முன் TN விநியோக விதி நடைமுறையையும் கான்ட்ராக்டைத் தாண்டினால் வரும் அபராதத்தையும் சரிபார்க்கவும்."),
          ],
          metrics: [
            metric("New floor", "புதிய குறைந்தபட்சம்", `${num(r.floor_kva)} kVA`, "modelled"),
            metric("Saving, complete months", "சேமிப்பு, முழு மாதங்கள்", `${rs(r.saving_rs_yr)}/${say("year", "ஆண்டு")}`, "modelled"),
            ...(i ? [metric("Counting this month so far", "இந்த மாதமும் சேர்த்து", `${rs(i.saving_rs_yr)}/${say("year", "ஆண்டு")}`, "modelled")] : []),
          ],
          provenances: ["modelled", "simulated"],
          uncertainty: say(`Worked out from ${num(cd.months)} months of meter data on the simulated plant. A real plant needs a year of its own maximum demands.`, `மாதிரி ஆலையின் ${num(cd.months)} மாத மீட்டர் தரவிலிருந்து. உண்மையான ஆலைக்கு அதன் ஒரு ஆண்டு அதிகபட்ச டிமாண்ட் தேவை.`),
          evidenceLinks: [link("The contract-demand table on Impact", "Impact பக்கத்தில் கான்ட்ராக்ட் டிமாண்ட் அட்டவணை", "/impact")],
        },
      );
    }

    case "harmonics": {
      const items = impact?.capex.compliance_items ?? [];
      const filter = items.find((x) => /harmonic/i.test(x.item ?? ""));
      const panel = items.find((x) => /apfc|capacitor/i.test(`${x.item ?? ""} ${x.measure ?? ""}`));
      return card(
        say("Harmonics: look at your bill first", "ஹார்மோனிக்ஸ்: முதலில் மின் ரசீதைப் பாருங்கள்"),
        say(
          "Look at the harmonics compensation line on your electricity bill. If there is money on that line, a filter has a saving to earn; if there is none, a filter is compliance work only and saves nothing in this model.",
          "உங்கள் மின் ரசீதில் ஹார்மோனிக்ஸ் இழப்பீட்டுக் கட்டண வரியைப் பாருங்கள். அதில் தொகை இருந்தால், ஃபில்டர் அதைச் சேமிக்கலாம்; இல்லை என்றால், ஃபில்டர் விதிப்படி செய்ய வேண்டிய வேலை மட்டுமே; இந்த மாடலில் அது எதையும் சேமிக்காது.",
        ),
        {
          bullets: [
            ...(filter || panel
              ? [say(
                  `The ₹32 lakh case holds ${[panel ? `${rs(panel.rs)} for a detuned capacitor panel` : "", filter ? `${rs(filter.rs)} for an active harmonic filter, bought only if the distortion measured at commissioning calls for it` : ""].filter(Boolean).join(", and ")}. Neither is counted as a saving.`,
                  `₹32 lakh கணக்கில் ${[filter ? `ஆக்டிவ் ஹார்மோனிக் ஃபில்டருக்கு ${rs(filter.rs)} (நிறுவும்போது அளந்த சிதைவு தேவைப்பட்டால் மட்டும்)` : "", panel ? `டியூன்ட் கெபாசிட்டர் பேனலுக்கு ${rs(panel.rs)}` : ""].filter(Boolean).join(", ")}. இரண்டும் சேமிப்பாகக் கணக்கிடப்படவில்லை.`,
                )]
              : []),
            say("The PM2230 meter in the Starter kit measures the distortion. Compliance is judged at the supply point on the HT side, not at the low-voltage incomer.", "Starter kit-இல் உள்ள PM2230 மீட்டர் சிதைவை அளக்கும். விதிப்படி சரிபார்ப்பு HT பக்க விநியோகப் புள்ளியில்; குறைந்த மின்னழுத்த இன்கமரில் அல்ல."),
            say("The simulated plant has no harmonics reading, so no figure is given for it here.", "மாதிரி ஆலையில் ஹார்மோனிக்ஸ் அளவீடு இல்லை; அதனால் இங்கே எண் இல்லை."),
          ],
          uncertainty: say("Planning figures with no quote. The study checks the bill line first.", "மேற்கோள் இல்லாத திட்டமிடல் எண்கள். ஆய்வு முதலில் ரசீது வரியைச் சரிபார்க்கும்."),
          evidenceLinks: [link("What it costs", "செலவு", "/impact")],
        },
      );
    }

    case "contact": {
      const meter = /\b(meter|data|readings?|sending|offline|gateway|panel server|sensor)\b|மீட்டர்|தரவு/.test(norm);
      return card(
        say("Meters: your integrator. Software: email", "மீட்டர்: உங்கள் நிறுவுநர். மென்பொருள்: மின்னஞ்சல்"),
        say(
          `For the meters and their wiring, call your local electrical integrator, who installs and commissions them. For the software or the study, email ${CONTACT}. There is no phone line yet.`,
          `மீட்டர்களுக்கும் அவற்றின் இணைப்புக்கும், அவற்றை நிறுவும் உங்கள் உள்ளூர் மின் நிறுவுநரை அழையுங்கள். மென்பொருள் அல்லது ஆய்வுக்கு ${CONTACT} என்ற முகவரிக்கு மின்னஞ்சல் அனுப்புங்கள். இன்னும் தொலைபேசி எண் இல்லை.`,
        ),
        {
          bullets: [
            ...(meter ? [say("If a meter stops sending, the app marks those hours as a gap and leaves those days out of the saving until it is fixed.", "மீட்டர் அனுப்புவது நின்றால், அந்த நேரத்தை இடைவெளியாகக் குறித்து, சரியாகும் வரை அந்த நாட்களைச் சேமிப்பில் சேர்க்காது.")] : []),
            say("UrjaLens is a solo entry; no plant uses it yet.", "UrjaLens ஒருவரின் படைப்பு; இன்னும் எந்த ஆலையும் பயன்படுத்தவில்லை."),
          ],
          evidenceLinks: [],
        },
      );
    }

    case "refund":
      return card(
        say("No refund is promised", "பணம் திருப்பித் தரும் வாக்குறுதி இல்லை"),
        say(
          "No refund is promised. The ₹25,000 study is paid for the work itself: if it finds little to save, you stop there, keep the report and the data, and buy nothing more.",
          "பணத்தைத் திருப்பித் தருவதாக எந்த வாக்குறுதியும் இல்லை. ₹25,000 ஆய்வு அந்த வேலைக்கான கட்டணம்: சேமிக்க அதிகம் இல்லை என்றால் அங்கேயே நிறுத்தலாம்; அறிக்கையும் தரவும் உங்களிடம் இருக்கும்; வேறு எதுவும் வாங்க வேண்டியதில்லை.",
        ),
        {
          bullets: [
            say("In a pilot, either side can stop with 7 days' notice, and meters the plant paid for stay with the plant.", "கள சோதனையில் இரு தரப்பும் 7 நாள் அறிவிப்புடன் நிறுத்தலாம்; ஆலை பணம் கொடுத்த மீட்டர்கள் ஆலையிடமே இருக்கும்."),
            say("The pilot fee is written into the letter of intent before it starts.", "கள சோதனைக் கட்டணம் தொடங்கும் முன் விருப்பக் கடிதத்தில் எழுதப்படும்."),
          ],
          evidenceLinks: [link("What it costs", "செலவு", "/impact")],
        },
      );

    case "cloud":
      return card(
        say("In a pilot, readings go to a pilot server", "கள சோதனையில் அளவீடுகள் பைலட் சர்வருக்குச் செல்லும்"),
        say(
          "Yes, in a pilot the plant's meter readings are sent to a pilot server that holds only that plant's data. The free Energy X-Ray is different: it reads your meter file in your own browser. For the paid study we take the file with your written permission.",
          "ஆம், கள சோதனையில் மீட்டர் அளவீடுகள் அந்த ஆலையின் தரவு மட்டும் உள்ள பைலட் சர்வருக்கு அனுப்பப்படும். இலவச Energy X-Ray வேறு: அது உங்கள் மீட்டர் கோப்பை உங்கள் உலாவியிலேயே படிக்கும். கட்டண ஆய்வுக்கு உங்கள் எழுத்து அனுமதியுடன் கோப்பைப் பெறுவோம்.",
        ),
        {
          bullets: [
            say("The data stays yours and is used only for the pilot. Results are published only without names and with your written permission.", "தரவு உங்களுடையதே; சோதனைக்கு மட்டுமே பயன்படும். பெயர் இல்லாமல், உங்கள் எழுத்து அனுமதியுடன் மட்டுமே முடிவுகள் வெளியிடப்படும்."),
            say("The link only reads meters. It sends nothing back to the machines.", "இணைப்பு மீட்டர்களைப் படிக்க மட்டுமே செய்யும்; இயந்திரங்களுக்கு எதையும் அனுப்பாது."),
            say("Where that server is hosted is not fixed yet. Agree it before a pilot starts.", "அந்த சர்வர் எங்கே இருக்கும் என்பது இன்னும் முடிவாகவில்லை; சோதனை தொடங்கும் முன் ஒப்புக்கொள்ள வேண்டும்."),
          ],
          uncertainty: say("This is the pilot plan. No pilot has started.", "இது கள சோதனைத் திட்டம். இன்னும் எந்தச் சோதனையும் தொடங்கவில்லை."),
        },
      );

    case "carbon_scope": {
      const c = snap.carbon?.data;
      if (!c) return { missing: ["carbon"] };
      const t = (n: number | null | undefined) => `${num(n, 3)} t CO₂/t`;
      return card(
        say("What the carbon number covers", "கார்பன் எண்ணில் அடங்குபவை"),
        say(
          `It covers fuel and bought metal, not electricity: ${num(c.cbam_embedded_t_co2_per_t, 3)} tonnes of CO₂ from LPG and bought pig iron for each tonne of good ${c.grade} castings over the last 30 days, which is what the EU's CBAM counts here. Electricity is shown apart, at ${num(c.indirect_t_co2_per_t, 3)} tonnes.`,
          `கடந்த 30 நாட்களில் ஒரு டன் நல்ல ${c.grade} வார்ப்புக்கானது: LPG எரிவாயு, வாங்கிய பிக் அயர்ன் ஆகியவற்றிலிருந்து ${num(c.cbam_embedded_t_co2_per_t, 3)} டன் CO₂ (EU-வின் CBAM இங்கே கணக்கிடுவது). மின்சாரம் தனியாக: ${num(c.indirect_t_co2_per_t, 3)}.`,
        ),
        {
          bullets: [
            say(`With electricity and ferroalloys, the full footprint is ${num(c.total_t_co2_per_t, 3)}.`, `மின்சாரம், ஃபெரோ அலாய் உட்பட மொத்தம் ${num(c.total_t_co2_per_t, 3)}.`),
            say("Transport and diesel are not in it.", "போக்குவரத்தும் டீசலும் இதில் இல்லை."),
          ],
          metrics: [
            metric("LPG and pig iron (CBAM)", "LPG, பிக் அயர்ன் (CBAM)", t(c.cbam_embedded_t_co2_per_t), c.provenance),
            metric("Electricity, shown apart", "மின்சாரம் (தனி)", t(c.indirect_t_co2_per_t), c.provenance),
            metric("Ferroalloys", "ஃபெரோ அலாய்", t(c.other_upstream_t_co2_per_t), c.provenance),
            metric("Full footprint", "மொத்தம்", t(c.total_t_co2_per_t), c.provenance),
          ],
          provenances: [c.provenance, "assumption"],
          uncertainty: say("Simulated and not verified by anyone. The charge mix is an assumption until a plant's own charge sheet replaces it.", "மாதிரித் தரவு; யாரும் சரிபார்க்கவில்லை. ஆலையின் சார்ஜ் பதிவு வரும் வரை கலவை ஓர் அனுமானம்."),
          evidenceLinks: [link("Open the carbon worksheet", "கார்பன் பணித்தாள்", "/carbon#carbon-passport")],
        },
      );
    }

    case "tariff_change": {
      const t = plant?.tariff;
      return card(
        say("No, someone has to enter the new tariff", "இல்லை, புதிய கட்டணத்தை ஒருவர் பதிவிட வேண்டும்"),
        say(
          `No. The tariff is typed into the settings, not fetched from the electricity board, so a person has to enter new rates.${t ? ` It now uses ${t.name}.` : ""}`,
          `இல்லை. கட்டணம் அமைப்பில் பதிவிடப்பட்டது; மின்வாரியத்திலிருந்து தானாக வருவதில்லை. புதிய விலையை ஒருவர் பதிவிட வேண்டும்.${t ? ` இப்போது உள்ளது: ${t.name}.` : ""}`,
        ),
        {
          bullets: [
            say("Once the new rates are in, new plans and costs are worked out with them. Until then the advice uses the old prices.", "புதிய விலை பதிவான பிறகு திட்டங்களும் செலவும் அதில் கணக்கிடப்படும். அதுவரை பழைய விலையே பயன்படும்."),
            say("In a pilot, the rates are checked against the plant's own bill first.", "கள சோதனையில் முதலில் ஆலையின் மின் ரசீதுடன் விலை சரிபார்க்கப்படும்."),
          ],
          evidenceLinks: [link("Tariff hours today", "இன்றைய கட்டண நேரம்", "/#overview-load")],
        },
      );
    }

    case "missing_readings": {
      const days = mv?.uncounted_days ?? [];
      const span = mv ? Math.round((Date.parse(mv.reporting_period.end) - Date.parse(mv.reporting_period.start)) / 86_400_000) + 1 : null;
      const out = mv?.exclusions?.by_phase.reporting ?? null;
      const gap = days.find((d) => (d.unresolved_minutes ?? 0) > 0);
      return card(
        say("Days with real gaps are left out", "பெரிய இடைவெளி உள்ள நாட்கள் சேர்க்கப்படாது"),
        say(
          `That day is left out of the saving, unless the gap is very short and can be filled in.${out ? ` ${num(out)} recent days are left out here.` : ""} No reading is made up to rescue a day.`,
          `அந்த நாள் சேமிப்பில் சேராது; மிகச் சிறிய இடைவெளி மட்டும் நிரப்பப்படும்.${out ? ` இங்கே சமீபத்திய ${num(out)} நாட்கள் விடப்பட்டுள்ளன.` : ""} ஒரு நாளைச் சேர்ப்பதற்காக அளவீடு எதுவும் உருவாக்கப்படாது.`,
        ),
        {
          bullets: [
            ...(gap ? [say(`Example: ${gap.short_date} is out because ${num(gap.unresolved_minutes)} minutes of the main meter are missing.`, `எடுத்துக்காட்டு: மெயின் மீட்டரின் ${num(gap.unresolved_minutes)} நிமிடங்கள் இல்லாததால் ${gap.short_date} விடப்பட்டது.`)] : []),
            say("A heat without a logged weight also takes its day out. The app names the heat to look up.", "எடை பதிவாகாத ஹீட் உள்ள நாளும் சேராது. எந்த ஹீட்டைப் பார்க்க வேண்டும் என்று செயலி சொல்லும்."),
            say("Long gaps can hide a fault, so a dead meter still has to be fixed by a person.", "நீண்ட இடைவெளி ஒரு பழுதை மறைக்கலாம்; நின்றுபோன மீட்டரை ஒருவர் சரிசெய்ய வேண்டும்."),
          ],
          provenances: ["simulated"],
          uncertainty: say(`Counted on the simulated plant${span ? `, ${fmtShortDate(mv!.reporting_period.start)} to ${fmtShortDate(mv!.reporting_period.end)}` : ""}.`, "மாதிரி ஆலையில் எண்ணப்பட்டது."),
          evidenceLinks: [link("See which days count", "எந்த நாட்கள் சேர்ந்தன", "/savings#mv-verified")],
        },
      );
    }

    case "keep_plan":
      return card(
        say("Often: it stays silent when waiting would not pay", "காத்திருப்பதில் லாபம் இல்லை என்றால் எதுவும் சொல்லாது"),
        say(
          "It keeps the plan, and sends no warning, whenever waiting would not save both power and money, or the shift could not finish in time.",
          "காத்திருப்பதால் மின்சாரமும் பணமும் மிச்சமாகாது என்றாலோ, ஷிஃப்ட் நேரத்திற்குள் முடியாது என்றாலோ, அது எச்சரிக்கை அனுப்பாது; திட்டம் அப்படியே தொடரும்.",
        ),
        {
          bullets: [
            say("If the furnace cannot be left idle, it gives no timing advice at all.", "ஃபர்னஸை நிறுத்தி வைக்க முடியாவிட்டால் நேர ஆலோசனையே தராது."),
            say("In repeated simulated shifts it stayed silent more often than it warned.", "திரும்பத் திரும்ப நடத்திய மாதிரி ஷிஃப்ட்களில் எச்சரித்ததை விட அமைதியாக இருந்ததே அதிகம்."),
            say("If nobody replies to a warning, the plan does not change either.", "எச்சரிக்கைக்கு யாரும் பதிலளிக்காவிட்டாலும் திட்டம் மாறாது."),
          ],
          provenances: ["simulated"],
          evidenceLinks: lab,
        },
      );

    case "say_no":
      return card(
        say("One tap: No, start as planned", "ஒரு தட்டு: இல்லை, திட்டப்படி தொடங்கு"),
        say(
          "The supervisor taps “No, start as planned” on the phone message, and the heat starts at its planned time. Nobody has to give a reason.",
          "போன் செய்தியில் “இல்லை, திட்டப்படி தொடங்கு” என்பதைத் தட்டினால் போதும்; ஹீட் திட்டமிட்ட நேரத்தில் தொடங்கும். காரணம் சொல்ல வேண்டியதில்லை.",
        ),
        {
          bullets: [
            say("The other replies are “Yes, will delay”, a shorter wait, and “Furnace can't wait”, which also keeps the plan.", "மற்ற பதில்கள்: “ஆம், தாமதிக்கிறேன்”, குறைவான நேரம் மட்டும், “உலை காத்திருக்க முடியாது” (இதுவும் திட்டத்தை மாற்றாது)."),
            say("When the plan is kept, no saving is counted.", "திட்டம் மாறாவிட்டால் சேமிப்பு எதுவும் கணக்கில் சேராது."),
            say("In the pilot plan a supervisor can reject any advice without penalty.", "கள சோதனைத் திட்டத்தில் மேற்பார்வையாளர் எந்த ஆலோசனையையும் எந்த பாதிப்பும் இல்லாமல் மறுக்கலாம்."),
          ],
          uncertainty: say("Shown in a simulated chat. No real supervisor has used it yet.", "மாதிரி உரையாடலில் காட்டப்படுகிறது. உண்மையான மேற்பார்வையாளர் இன்னும் பயன்படுத்தவில்லை."),
          evidenceLinks: lab,
        },
      );

    case "check_saving": {
      const pair = snap.overview?.data?.sec_comparison?.primary;
      const seen = pair?.value && pair.baseline_value ? pair : null;
      return card(
        say("Compare units per good tonne, before and after", "நல்ல டன்னுக்கான யூனிட்டை முன்பும் பின்பும் ஒப்பிடுங்கள்"),
        say(
          "Compare the units used for each tonne of good castings with the same figure from before the change. If it falls and output has not, you saved.",
          "ஒரு டன் நல்ல வார்ப்புக்கான யூனிட்டை, மாற்றத்திற்கு முன் இருந்த அதே எண்ணுடன் ஒப்பிடுங்கள். உற்பத்தி குறையாமல் அது குறைந்தால், சேமித்தீர்கள்.",
        ),
        {
          bullets: [
            say("Every heat must be weighed and the meter record complete, or that day does not count.", "எல்லா ஹீட்களும் எடை போடப்பட்டு, மீட்டர் பதிவு முழுமையாக இருக்க வேண்டும்; இல்லாவிட்டால் அந்த நாள் சேராது."),
            say("One week is a hint. A month of counted days is firmer.", "ஒரு வாரம் ஓர் அறிகுறி மட்டுமே. ஒரு மாதக் கணக்கு இன்னும் உறுதியானது."),
            ...(seen ? [say(`On this simulated plant it went from ${num(seen.baseline_value)} to ${num(seen.value)} kWh a tonne over ${num(seen.days)} counted days.`, `இந்த மாதிரி ஆலையில் ${num(seen.days)} நாட்களில் டன்னுக்கு ${num(seen.baseline_value)}-லிருந்து ${num(seen.value)} kWh ஆனது.`)] : []),
          ],
          provenances: ["simulated"],
          uncertainty: say("A small saving can be lost in normal day-to-day changes. The Savings page shows the uncertainty range.", "சிறிய சேமிப்பு தினசரி மாறுபாட்டில் மறையலாம். சேமிப்புப் பக்கம் நிச்சயமற்ற வரம்பைக் காட்டும்."),
          evidenceLinks: [link("Open Savings", "சேமிப்பு விவரம்", "/savings#mv-verified"), link("Try it on a meter file", "மீட்டர் கோப்பில் முயற்சிக்க", "/xray")],
        },
      );
    }

    case "month_money": {
      const m = mv?.money;
      if (!mv || !m) return { missing: ["mv"] };
      return card(
        say(`About ${rs(m.conservative_rs_month, false)} a month, on the cautious basis`, `மாதம் சுமார் ${rs(m.conservative_rs_month, false)} (பாதுகாப்பான கணக்கு)`),
        say(
          `About ${rs(m.conservative_rs_month, false)} a month on the cautious basis, which counts only the ${num(m.days)} days with complete records. If every day saved as much, 30 days would come to ${rs(m.run_rate_rs_30d, false)}.`,
          `பாதுகாப்பான கணக்கில் மாதம் சுமார் ${rs(m.conservative_rs_month, false)}: முழுமையான பதிவுள்ள ${num(m.days)} நாட்களை மட்டுமே எண்ணுகிறது. எல்லா நாட்களும் அப்படியே என்றால் 30 நாட்களுக்கு ${rs(m.run_rate_rs_30d, false)}.`,
        ),
        {
          bullets: [say("That is the energy charge only, before the software fee. It is not money anyone has received.", "மின் பயன்பாட்டுக் கட்டணம் மட்டும்; மென்பொருள் கட்டணத்திற்கு முன். இது யாரும் பெற்ற பணம் அல்ல.")],
          metrics: [
            metric("A month, cautious", "மாதம், பாதுகாப்பான கணக்கு", rs(m.conservative_rs_month, false), mv.provenance),
            metric("30 days at the same rate", "அதே வேகத்தில் 30 நாட்கள்", rs(m.run_rate_rs_30d, false), mv.provenance),
          ],
          provenances: [mv.provenance],
          uncertainty: say("Estimated on the simulated plant. A real plant's saving has to be measured there.", "மாதிரி ஆலையின் மதிப்பீடு. உண்மையான ஆலையின் சேமிப்பை அங்கேயே அளக்க வேண்டும்."),
          evidenceLinks: [link("Open Savings", "சேமிப்பு விவரம்", "/savings#mv-verified")],
        },
      );
    }

    case "today_saving": {
      const lead = snap.overview?.data?.lead_heat;
      const day = schedule?.day ? dayLabel(schedule.day) : null;
      const until = mv ? fmtShortDate(mv.reporting_period.end) : null;
      return card(
        say("No saving is counted for a single day", "ஒரு நாளுக்கான சேமிப்பு கணக்கிடப்படுவதில்லை"),
        say(
          `There is no saving figure for one day: a saving is counted only over many complete days${until ? `, and the count here stops at ${until}` : ""}.${lead ? ` What today does show is waste: ${fmtHeatLabel(lead.heat_no, lead.heat_id, lang)} waited too long, which cost ${rs(lead.excess_rs, false)}.` : ""}`,
          `ஒரே நாளுக்கான சேமிப்பு எண் இல்லை: பல முழுமையான நாட்களில் மட்டுமே சேமிப்பு கணக்கிடப்படுகிறது${until ? `; இங்கே ${until} வரை` : ""}.${lead ? ` இன்று தெரிவது வீண்: ${fmtHeatLabel(lead.heat_no, lead.heat_id, lang)} அதிக நேரம் காத்திருந்ததால் ${rs(lead.excess_rs, false)} செலவானது.` : ""}`,
        ),
        {
          bullets: [
            ...(schedule?.result.saving_rs != null && !schedule.infeasible && day ? [say(`The next plan, for ${day}, is worth an estimated ${rs(schedule.result.saving_rs, false)} that day.`, `அடுத்த திட்டம் (${day}) அன்று சுமார் ${rs(schedule.result.saving_rs, false)} சேமிக்கும் என்பது மதிப்பீடு.`)] : []),
            ...(mv?.money ? [say(`Over a month, the cautious estimate is ${rs(mv.money.conservative_rs_month, false)}.`, `ஒரு மாதத்திற்குப் பாதுகாப்பான மதிப்பீடு ${rs(mv.money.conservative_rs_month, false)}.`)] : []),
          ],
          provenances: ["simulated"],
          uncertainty: say("Simulated plant. Waste seen today is not a saving until something changes.", "மாதிரி ஆலை. இன்று தெரியும் வீண், ஒரு மாற்றம் நடக்கும் வரை சேமிப்பு அல்ல."),
          evidenceLinks: [link("Open Savings", "சேமிப்பு விவரம்", "/savings#mv-verified"), link("Open Scheduler", "திட்டமிடல்", "/scheduler#schedule-controls")],
        },
      );
    }

    case "timing_saving": {
      const list = impact?.tn.measures.filter((x) => (x.rs_saved ?? 0) > 0);
      if (!list) return { missing: ["impact"] };
      const own = list.find((x) => (x as { key?: string }).key === "tod_scheduling")?.rs_saved;
      const all = list.reduce((sum, x) => sum + (x.rs_saved ?? 0), 0);
      if (!own || !all) return null;
      return card(
        say(`Timing alone: about ${rs(own)} a year`, `நேர மாற்றம் மட்டும்: ஆண்டுக்குச் சுமார் ${rs(own)}`),
        say(
          `Moving melts to cheaper hours gives about ${rs(own)} a year, ${pct(own / all, 0)} of the saving if every change is kept up. The rest comes from using less power.`,
          `உருக்கும் நேரத்தை மலிவான நேரங்களுக்கு மாற்றுவது ஆண்டுக்குச் சுமார் ${rs(own)} தரும்; எல்லா மாற்றங்களும் தொடர்ந்தால் கிடைக்கும் சேமிப்பில் ${pct(own / all, 0)}. மீதி, குறைந்த மின்சாரப் பயன்பாட்டால்.`,
        ),
        {
          bullets: [
            say(`All the changes together come to ${rs(all)} a year in that full case. The middle estimate is lower, ${rs(impact!.monte_carlo.bill_saved_rs.p50)}.`, `அந்த முழுக் கணக்கில் எல்லா மாற்றங்களும் சேர்த்து ஆண்டுக்கு ${rs(all)}. நடு மதிப்பீடு அதைவிடக் குறைவு: ${rs(impact!.monte_carlo.bill_saved_rs.p50)}.`),
            say("Timing moves the cost of a unit. It does not reduce the units used.", "நேர மாற்றம் யூனிட்டின் விலையைக் குறைக்கும்; யூனிட் எண்ணிக்கையை அல்ல."),
          ],
          metrics: [
            metric("From timing", "நேர மாற்றத்தால்", `${rs(own)}/${say("year", "ஆண்டு")}`, "modelled"),
            metric("From everything", "எல்லாம் சேர்த்து", `${rs(all)}/${say("year", "ஆண்டு")}`, "modelled"),
          ],
          provenances: ["modelled"],
          uncertainty: say("Modelled for the simulated plant, before the software fee.", "மாதிரி ஆலைக்கான மாடல் கணிப்பு; மென்பொருள் கட்டணத்திற்கு முன்."),
          evidenceLinks: [link("Where the saving comes from", "சேமிப்பு எங்கிருந்து வருகிறது", "/impact")],
        },
      );
    }

    case "cut_output": {
      const p = mv?.phase_statistics?.phases;
      const [was, now] = [p?.baseline?.liquid_t_per_day, p?.reporting?.liquid_t_per_day];
      return card(
        say("Not in the simulation; a real plant has to confirm it", "மாதிரியில் குறையவில்லை; உண்மையான ஆலையில் உறுதி செய்ய வேண்டும்"),
        say(
          `Output did not fall in the simulation: ${was && now ? `about ${num(was, 1)} tonnes of liquid iron a working day before and ${num(now, 1)} after` : "the advised shift pours the same number of heats"}. No real plant has tested this yet.`,
          `மாதிரியில் உற்பத்தி குறையவில்லை: ${was && now ? `ஒரு வேலை நாளுக்கு முன்பு ${num(was, 1)} டன், பின்பு ${num(now, 1)} டன் உருகிய இரும்பு` : "ஆலோசனைப்படி நடந்த ஷிஃப்டிலும் அதே எண்ணிக்கை ஹீட்கள்"}. உண்மையான ஆலை எதுவும் இன்னும் சோதிக்கவில்லை.`,
        ),
        {
          bullets: [
            say("It warns only if the shift can still finish all its heats.", "ஷிஃப்ட்டின் எல்லா ஹீட்களும் முடியும் என்றால் மட்டுமே எச்சரிக்கும்."),
            say("Power is measured per tonne of good castings, so making less never counts as a saving.", "நல்ல வார்ப்பின் டன்னுக்கு மின்சாரம் அளக்கப்படுகிறது; குறைவாக உற்பத்தி செய்வது சேமிப்பாகாது."),
          ],
          metrics: was && now ? [metric("Liquid iron a day, before", "நாளுக்கு உருகிய இரும்பு, முன்பு", `${num(was, 1)} t`, "simulated"), metric("Liquid iron a day, after", "நாளுக்கு உருகிய இரும்பு, பின்பு", `${num(now, 1)} t`, "simulated")] : [],
          provenances: ["simulated"],
          evidenceLinks: [...lab, link("Open Savings", "சேமிப்பு விவரம்", "/savings#mv-verified")],
        },
      );
    }

    case "stop_at_peak": {
      if (!plant) return { missing: ["plant"] };
      const t = plant.tariff;
      const price = (band: string) => rs(t.energy_rs_per_unit * (t.bands.find((b) => b.band === band)?.multiplier ?? 1), false, 2);
      const peaks = t.bands.filter((b) => b.band === "peak");
      const hours = peaks.map((b) => `${clock(b.start_hour)}–${clock(b.end_hour)}`).join(say(" and ", ", "));
      const inShift = peaks.reduce((n, b) => n + Math.max(0, Math.min(b.end_hour, plant.shift.end_hour) - Math.max(b.start_hour, plant.shift.start_hour)), 0);
      const moved = schedule?.explanation?.peak_kwh_moved ?? null;
      return card(
        say("Stopping for the whole peak costs melting time", "பீக் முழுவதும் நிறுத்தினால் உருக்கும் நேரம் குறையும்"),
        say(
          `A unit costs ${price("peak")} in the peak (${hours}) and ${price("normal")} in normal hours. But the peaks take ${num(inShift)} of this plant's ${num(plant.shift.end_hour - plant.shift.start_hour)} shift hours, so stopping right through them would not leave time for every heat.`,
          `பீக் நேரத்தில் (${hours}) ஒரு யூனிட் ${price("peak")}; பிறகு ${price("normal")}. ஆனால் ஆலையின் ${num(plant.shift.end_hour - plant.shift.start_hour)} ஷிஃப்ட் மணி நேரத்தில் ${num(inShift)} மணி நேரம் பீக். முழுவதும் நிறுத்தினால் எல்லா ஹீட்களுக்கும் நேரம் போதாது.`,
        ),
        {
          bullets: [
            ...(moved ? [say(`The cheaper plan keeps every heat and moves ${num(moved)} kWh out of the peak, worth ${rs(schedule!.result.saving_rs, false)} that day.`, `மலிவான திட்டம் எல்லா ஹீட்களையும் வைத்து ${num(moved)} kWh-ஐப் பீக்கிலிருந்து மாற்றுகிறது; அன்று ${rs(schedule!.result.saving_rs, false)}.`)] : []),
            say("An empty furnace also cools, and heating it again takes power.", "காலியான ஃபர்னஸ் குளிரும்; மீண்டும் சூடாக்க மின்சாரம் தேவை."),
            crew,
          ],
          metrics: [metric("Peak price", "பீக் விலை", price("peak"), t.provenance), metric("Normal price", "சாதாரண விலை", price("normal"), t.provenance)],
          provenances: [t.provenance, "modelled"],
          uncertainty: say("Price facts from the published tariff. No plan with a full stop in the peak has been worked out here.", "வெளியிடப்பட்ட கட்டண விவரம். பீக் முழுவதும் நிறுத்தும் திட்டம் இங்கே கணக்கிடப்படவில்லை."),
          evidenceLinks: [link("Plan heats around the peak", "பீக் நேரத்தைத் தவிர்க்கும் திட்டம்", "/scheduler#schedule-controls")],
        },
      );
    }

    case "target_today": {
      const h = snap.overview?.data?.heats_today;
      if (!h) return { missing: ["overview"] };
      const per = plant?.furnace.tonnes_per_heat;
      return card(
        say(`Planned today: ${num(h.planned)} heats`, `இன்றைய திட்டம்: ${num(h.planned)} ஹீட்கள்`),
        say(
          `Today's plan is ${num(h.planned)} heats${per ? `, about ${num((h.planned ?? 0) * per, 0)} tonnes of liquid iron at ${num(per, 1)} tonnes each` : ""}, and ${num(h.done)} are done. There is no order book here, so I can't say what customers need.`,
          `இன்றைய திட்டம் ${num(h.planned)} ஹீட்கள்${per ? `; ஒவ்வொன்றும் ${num(per, 1)} டன் என்றால் சுமார் ${num((h.planned ?? 0) * per, 0)} டன் உருகிய இரும்பு` : ""}. ${num(h.done)} முடிந்தன. ஆர்டர் விவரம் இங்கே இல்லை; வாடிக்கையாளர்களுக்கு எவ்வளவு தேவை என்று சொல்ல முடியாது.`,
        ),
        { provenances: ["simulated"], evidenceLinks: [link("All heats", "அனைத்து ஹீட்கள்", "/heats")] },
      );
    }
  }
  return null;
}
