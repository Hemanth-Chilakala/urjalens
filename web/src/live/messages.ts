/** Lab state turned into the short messages the phone shows. */
import { TARIFF, hhmm, type Advisory, type HoldPrediction } from "../lab/model.ts";
import type { Outcome } from "../lab/outcome.ts";
import { bandMult } from "../lab/plant.ts";
import { LAST_POUR_SAME, SAFE_TO_WAIT, advisoryBody, keepsLastPour, quickReplies } from "../lab/supervisor.ts";
import { LANGS, type Lang, type LiveAdvisory, type LiveOutcome, type Words } from "./protocol.ts";

const grp = (v: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(v));
const each = (f: (l: Lang) => string) => Object.fromEntries(LANGS.map((l) => [l, f(l)])) as Words;

const TITLE: Record<Advisory["kind"], Words> = {
  prestart_hold: { en: "Moulds are late", ta: "மோல்டு தாமதம்", hi: "सांचे देर से आएँगे" },
  compressor_idle: { en: "Compressor running for nothing", ta: "கம்ப்ரசர் வீணாக ஓடுகிறது", hi: "कंप्रेसर बेकार चल रहा है" },
  air_leak: { en: "Air leak suspected", ta: "காற்றுக் கசிவு சந்தேகம்", hi: "हवा के रिसाव का शक" },
  meter_loss: { en: "A meter is offline", ta: "மீட்டர் இணைப்பு இல்லை", hi: "एक मीटर बंद है" },
  solar_dip: { en: "Less solar power", ta: "சூரிய மின்சாரம் குறைவு", hi: "सोलर बिजली कम" },
  replan: { en: "New plan for today", ta: "இன்றைக்கு புதிய திட்டம்", hi: "आज के लिए नया प्लान" },
};

const ASK: Record<Exclude<Advisory["kind"], "prestart_hold">, Words> = {
  compressor_idle: { en: "Get C2 checked?", ta: "C2-ஐ சரிபார்க்கச் சொல்லலாமா?", hi: "C2 की जाँच कराएँ?" },
  air_leak: { en: "Send Maintenance to check?", ta: "பராமரிப்புக் குழுவை அனுப்பலாமா?", hi: "मेंटेनेंस को जाँच के लिए भेजें?" },
  meter_loss: { en: "Note readings by hand?", ta: "அளவீட்டைக் கையால் குறிக்கலாமா?", hi: "रीडिंग हाथ से लिखें?" },
  solar_dip: { en: "Nothing to change. OK?", ta: "மாற்றம் தேவையில்லை. சரியா?", hi: "कुछ बदलना नहीं है। ठीक है?" },
  replan: { en: "Use the new plan?", ta: "புதிய திட்டத்தைப் பயன்படுத்தலாமா?", hi: "नया प्लान अपनाएँ?" },
};

/** The long explanation. It ends with the safety line, so a phone page from before `safety` existed still shows it. */
function holdText(p: HoldPrediction): Words {
  const ready = hhmm(p.mouldReady.p50);
  const wait = Math.round(p.p50);
  const saves = `${grp(p.savingKwh)} kWh (₹${grp(p.savingRs)})`;
  const d = p.recommendedDelay;
  const cheaper = cheaperAfter(p);
  const energy = grp(p.savingKwh * TARIFF.energyRsPerKwh);
  const timing = grp(p.savingRs - p.savingKwh * TARIFF.energyRsPerKwh);
  const pour: Words = keepsLastPour(p)
    ? { en: ` ${LAST_POUR_SAME.en}`, ta: ` ${LAST_POUR_SAME.ta}`, hi: ` ${LAST_POUR_SAME.hi}` }
    : { en: "", ta: "", hi: "" };
  const split: Words = cheaper
    ? {
        en: ` Of that, about ₹${energy} is energy not used and about ₹${timing} is the lower price after ${cheaper}.`,
        ta: ` அதில் சுமார் ₹${energy} பயன்படுத்தாத மின்சாரம், சுமார் ₹${timing} ${cheaper}-க்குப் பிறகு குறையும் விலையால் வருவது.`,
        hi: ` इसमें लगभग ₹${energy} कम बिजली से और लगभग ₹${timing} ${cheaper} के बाद कम दाम से है।`,
      }
    : { en: "", ta: "", hi: "" };
  return {
    en: `Moulds will be ready around ${ready}. If you start on plan, molten metal waits about ${wait} min and burns power. Starting ${d} min later is expected to save about ${saves}.${split.en}${pour.en} ${SAFE_TO_WAIT.en}`,
    ta: `மோல்டுகள் சுமார் ${ready} மணிக்குத் தயாராகும். திட்டப்படி தொடங்கினால் உருகிய உலோகம் சுமார் ${wait} நிமிடம் காத்திருக்கும், மின்சாரம் வீணாகும். ${d} நிமிடம் தாமதித்தால் சுமார் ${saves} சேமிக்கும் என எதிர்பார்க்கப்படுகிறது.${split.ta}${pour.ta} ${SAFE_TO_WAIT.ta}`,
    hi: `सांचे लगभग ${ready} बजे तैयार होंगे। तय समय पर शुरू किया तो पिघली धातु लगभग ${wait} मिनट रुकेगी और बिजली बर्बाद होगी। ${d} मिनट बाद शुरू करने से लगभग ${saves} बचने की उम्मीद है।${split.hi}${pour.hi} ${SAFE_TO_WAIT.hi}`,
  };
}

/**
 * When most of the forecast saving is the lower price, the clock where the price drops inside the
 * delayed melt. That is what makes a delay longer than the wait worth it. Null otherwise.
 */
export function cheaperAfter(p: HoldPrediction): string | null {
  const timing = p.savingRs - p.savingKwh * TARIFF.energyRsPerKwh;
  if (!(p.recommendedDelay > 0 && timing > p.savingRs / 2)) return null;
  const from = p.powerOnAt + p.recommendedDelay;
  // A melt takes under an hour, so a drop later than that is not this heat's.
  for (let m = from + 1; m <= from + 60; m++) if (bandMult(m) < bandMult(m - 1)) return hhmm(m);
  return null;
}

/** One line under the buttons: why waiting helps. */
function holdWhy(p: HoldPrediction): Words {
  const ready = hhmm(p.mouldReady.p50);
  const wait = Math.round(p.p50);
  const d = p.recommendedDelay;
  const cheaper = cheaperAfter(p);
  const rs = grp(p.savingRs);
  if (cheaper)
    return {
      en: `Most of the expected ₹${rs} comes from melting after ${cheaper}, when the unit price drops. That is why ${d} min, though the metal would wait only ${wait}.`,
      ta: `எதிர்பார்க்கும் ₹${rs}-இல் பெரும்பகுதி, ${cheaper}-க்குப் பிறகு யூனிட் விலை குறையும்போது உருக்குவதால் வருகிறது. அதனால்தான் உலோகம் ${wait} நிமிடம் மட்டுமே காத்திருக்கும் என்றாலும் ${d} நிமிடம்.`,
      hi: `अनुमानित ₹${rs} में से ज़्यादातर ${cheaper} के बाद पिघलाने से है, जब यूनिट का दाम घटता है। इसीलिए ${d} मिनट, जबकि धातु सिर्फ़ ${wait} मिनट रुकती।`,
    };
  return {
    en: `Moulds ready about ${ready}. Starting on plan, molten metal would wait about ${wait} min and burn power.`,
    ta: `மோல்டுகள் சுமார் ${ready} மணிக்குத் தயாராகும். திட்டப்படி தொடங்கினால் உருகிய உலோகம் சுமார் ${wait} நிமிடம் காத்திருந்து மின்சாரம் வீணாகும்.`,
    hi: `सांचे लगभग ${ready} बजे तैयार होंगे। तय समय पर शुरू करने से पिघली धातु लगभग ${wait} मिनट रुकेगी और बिजली बर्बाद होगी।`,
  };
}

/** `id` must differ between runs, because the simulator reuses advisory ids. */
export function liveAdvisory(a: Advisory, id: string): LiveAdvisory {
  const p = a.kind === "prestart_hold" ? a.prediction : undefined;
  const n = (a.heatIndex ?? 0) + 1;
  const on = p ? hhmm(p.powerOnAt + p.recommendedDelay) : "";
  const options = quickReplies(a, "en").map((_, i) => ({
    id: `r${i}`,
    label: each((l) => quickReplies(a, l)[i].label),
  }));
  return {
    id,
    kind: a.kind,
    title: TITLE[a.kind],
    ask: a.kind === "prestart_hold"
      ? {
          en: `Start heat ${n} later, at ${on}?`,
          ta: `ஹீட் ${n}-ஐ தாமதித்து ${on} மணிக்குத் தொடங்கலாமா?`,
          hi: `हीट ${n} को देर से, ${on} बजे शुरू करें?`,
        }
      : ASK[a.kind],
    text: p ? holdText(p) : each((l) => advisoryBody(a, l)),
    why: p ? holdWhy(p) : each((l) => advisoryBody(a, l)),
    safety: p ? SAFE_TO_WAIT : undefined,
    pour: keepsLastPour(p) ? LAST_POUR_SAME : undefined,
    options,
    clock: hhmm(a.at),
    deadline: hhmm(a.deadline),
    allow_text: a.kind !== "solar_dip",
  };
}

/** The reply text the lab logs for a tapped option, in the lab's language. */
export const optionText = (a: Advisory, option: string, lang: Lang) =>
  quickReplies(a, lang)[Number(option.slice(1))]?.text;

export const liveOutcome = (o: Outcome): LiveOutcome => ({
  none: { heats: o.none.heats, kwh: o.none.kwh, rs: o.none.rs },
  act: { heats: o.act.heats, kwh: o.act.kwh, rs: o.act.rs },
  credited: o.credited,
  advised: o.advised,
  reason: o.reason,
  checks: o.checks.map(({ id, ok }) => ({ id, ok })),
  quiet: o.quiet,
});
