/** English, Tamil and Hindi advisory messages and a deterministic parser
 * for the simulated supervisor's reply. Advisories are advice only: no
 * message here, and no code in the lab, commands any equipment. */
import { SHIFT_END, hhmm, type Advisory, type Decision, type Lang, type SupervisorResponse } from "./model.ts";

const grp = (v: number) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(v));

export type Parsed =
  | { decision: Exclude<Decision, "noreply">; minutes?: number; reason?: "cannot_wait" }
  | { decision: "unclear" };

const TAMIL_DIGITS = "௦௧௨௩௪௫௬௭௮௯";
const HINDI_DIGITS = "०१२३४५६७८९";

export function normaliseReply(text: string) {
  let s = text.normalize("NFC").toLowerCase().trim();
  s = s.replace(/[௦-௯]/g, (c) => String(TAMIL_DIGITS.indexOf(c)));
  s = s.replace(/[०-९]/g, (c) => String(HINDI_DIGITS.indexOf(c)));
  // The nukta dot is typed inconsistently, so matching ignores it.
  s = s.replace(/\u093c/g, "");
  return s.replace(/\s+/g, " ");
}

const RE = {
  cannotWait: /\b(can'?t|can\u2019t|cannot|can not) (wait|idle)\b|\bnot (cleared|safe) to (wait|idle)\b|காத்திருக்க முடியாது|(रुक|इंतजार) नहीं/,
  overtime: /\bover ?time\b|\bot\b|ஓவர்டைம்|கூடுதல் நேரம்|ओवरटाइम/,
  noProblem: /\bno (problem|issue|worries)\b|பிரச்சனை இல்லை|பிரச்சினை இல்லை|कोई (बात|दिक्कत|समस्या) नहीं/,
  rejectEn: /\b(no|nope|not|don'?t|reject(ed)?|cancel|decline[d]?|can'?t|cannot|keep (the )?(current )?plan)\b/,
  rejectTa: /இல்லை|வேண்டாம்|முடியாது/,
  rejectHi: /नहीं|नही|मत करो|रद्द/,
  acceptEn: /\b(yes|yeah|yep|ok|okay|sure|done|accept(ed)?|will do|go ahead|approved?|noted|fine|adopt)\b/,
  acceptTa: /ஆம்|சரி|செய்கிறேன்|செய்கிறோம்|ஓகே|ஒப்புக்கொள்கிறேன்|தாமதிக்கிறேன்/,
  acceptHi: /हाँ|हां|ठीक|मंजूर|करते हैं|करेंगे|ओके/,
  number: /(\d{1,3})/,
};

/** Reads a free-text reply. A number on a pre-start advisory is a modified delay. */
export function parseReply(text: string, kind: Advisory["kind"], allowOvertime = false): Parsed {
  const s = normaliseReply(text);
  if (!s) return { decision: "unclear" };
  if (kind === "replan" && allowOvertime && RE.overtime.test(s)) return { decision: "overtime" };
  // A safety reason wins over any number or "yes" in the same reply.
  if (kind === "prestart_hold" && RE.cannotWait.test(s)) return { decision: "reject", reason: "cannot_wait" };
  if (RE.noProblem.test(s)) return { decision: "accept" };
  const n = s.match(RE.number);
  if (kind === "prestart_hold" && n) return { decision: "modify", minutes: Number(n[1]) };
  if (RE.rejectEn.test(s) || RE.rejectTa.test(s) || RE.rejectHi.test(s)) return { decision: "reject" };
  if (RE.acceptEn.test(s) || RE.acceptTa.test(s) || RE.acceptHi.test(s)) return { decision: "accept" };
  return { decision: "unclear" };
}

const startHour = (a: Advisory) => `${String(a.facts.startHour).padStart(2, "0")}:00-22:00`;

const REASON: Record<Lang, (a: Advisory) => string> = {
  en: (a) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `Tariff notice: ${startHour(a)} now ×${f.multiplier}`;
      case "urgent_order":
        return `Urgent order: ${f.extraHeats} extra heat${f.extraHeats > 1 ? "s" : ""} today`;
      case "charge_delay":
        return `Charge material late: no furnace start before ${hhmm(f.until)}`;
      default:
        return "Conditions changed";
    }
  },
  ta: (a) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `மின் கட்டண அறிவிப்பு: ${startHour(a)} விலை ×${f.multiplier}`;
      case "urgent_order":
        return `அவசர ஆர்டர்: இன்று கூடுதல் ${f.extraHeats} ஹீட்`;
      case "charge_delay":
        return `சார்ஜ் பொருள் தாமதம்: ${hhmm(f.until)} வரை உலை தொடங்க முடியாது`;
      default:
        return "நிலைமை மாறியது";
    }
  },
  hi: (a) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `बिजली दर की सूचना: ${startHour(a)} अब ×${f.multiplier}`;
      case "urgent_order":
        return `ज़रूरी ऑर्डर: आज ${f.extraHeats} अतिरिक्त हीट`;
      case "charge_delay":
        return `चार्ज का माल देर से आएगा: ${hhmm(f.until)} से पहले भट्ठी शुरू नहीं होगी`;
      default:
        return "हालात बदल गए हैं";
    }
  },
};

const GUARD: Record<"ta" | "hi", Record<string, string>> = {
  ta: {
    production: "உற்பத்தி",
    completion: "நேரத்தில் முடிவு",
    reject: "நிராகரிப்பு அபாயம்",
    qa: "QA வெப்பநிலை",
  },
  hi: {
    production: "उत्पादन",
    completion: "समय पर पूरा होना",
    reject: "रिजेक्ट का जोखिम",
    qa: "QA तापमान",
  },
};

/** Holding a hot furnace back is only safe under these conditions. */
export const SAFE_TO_WAIT: Record<Lang, string> = {
  en: "Only wait if the furnace is hot, fully tapped and cleared to idle.",
  ta: "உலை சூடாகவும், முழுவதும் காலியாகவும், காத்திருக்க அனுமதியுடனும் இருந்தால் மட்டுமே தாமதிக்கவும்.",
  hi: "भट्ठी गरम हो, पूरी खाली हो और रुकने की मंज़ूरी हो, तभी देर करें।",
};

export function advisoryTitle(a: Advisory) {
  switch (a.kind) {
    case "prestart_hold":
      return `Pre-start hold risk · heat ${(a.heatIndex ?? 0) + 1}`;
    case "compressor_idle":
      return "Standby compressor running unloaded";
    case "air_leak":
      return "Suspected compressed-air leak";
    case "meter_loss":
      return "Meter offline";
    case "solar_dip":
      return "Solar output dip";
    case "replan":
      return "Re-plan remaining heats";
  }
}

/** What changed and what UrjaLens suggests, without the reply instruction. */
export function advisoryBody(a: Advisory, lang: Lang): string {
  const f = a.facts;
  const say = (words: Record<Lang, string>) => words[lang];
  switch (a.kind) {
    case "prestart_hold": {
      const p = a.prediction!;
      const n = (a.heatIndex ?? 0) + 1;
      const on = hhmm(p.powerOnAt + p.recommendedDelay);
      const r = p.mouldReady;
      const range = `${hhmm(r.p10)}-${hhmm(r.p90)}`;
      const saving = `${grp(p.savingKwh)} kWh / ₹${grp(p.savingRs)}`;
      return say({
        en: `Heat ${n}: moulds expected ${hhmm(r.p50)} (range ${range}). Starting as planned, metal would wait ~${Math.round(p.p50)} min. Delay furnace power-on by ${p.recommendedDelay} min to ${on}. Saves about ${saving}. ${SAFE_TO_WAIT.en}`,
        ta: `ஹீட் ${n}: அச்சுகள் சுமார் ${hhmm(r.p50)} மணிக்கு தயாராகும் (வரம்பு ${range}). திட்டப்படி தொடங்கினால் உருகிய உலோகம் ~${Math.round(p.p50)} நிமிடம் காத்திருக்கும். உலை மின்சாரத்தை ${p.recommendedDelay} நிமிடம் தாமதித்து ${on} மணிக்கு இயக்கவும். சுமார் ${saving} சேமிப்பு. ${SAFE_TO_WAIT.ta}`,
        hi: `हीट ${n}: सांचे लगभग ${hhmm(r.p50)} बजे तैयार होंगे (${range})। तय समय पर शुरू करने से पिघली धातु ~${Math.round(p.p50)} मिनट रुकेगी। भट्ठी की बिजली ${p.recommendedDelay} मिनट देर से, ${on} बजे चालू करें। लगभग ${saving} की बचत। ${SAFE_TO_WAIT.hi}`,
      });
    }
    case "compressor_idle":
      return say({
        en: `Standby compressor C2 is running unloaded with no air demand (~${grp(f.kw)} kW). Request an authorised standby review under the site procedure.`,
        ta: `காத்திருப்பு கம்ப்ரசர் C2 காற்றுத் தேவை இல்லாமல் ஓடுகிறது (~${grp(f.kw)} kW). அங்கீகரிக்கப்பட்ட பணியாளரிடம் சரிபார்க்கச் சொல்லவும்.`,
        hi: `स्टैंडबाय कंप्रेसर C2 हवा की माँग के बिना चल रहा है (~${grp(f.kw)} kW)। साइट की प्रक्रिया के अनुसार अधिकृत कर्मचारी से जाँच कराएँ।`,
      });
    case "air_leak":
      return say({
        en: `Compressor C1 load is ${grp(f.pct)}% above normal for this air demand: suspected leak of about ${f.m3} m³/min (~${f.kw.toFixed(1)} kW). Ask Maintenance to verify and resolve it under the site procedure.`,
        ta: `C1 கம்ப்ரசர் சுமை இயல்பை விட ${grp(f.pct)}% அதிகம்: சுமார் ${f.m3} m³/min காற்றுக் கசிவு சந்தேகம் (~${f.kw.toFixed(1)} kW). பராமரிப்புக் குழுவிடம் சரிபார்த்து சரிசெய்யக் கோரவும்.`,
        hi: `कंप्रेसर C1 का लोड सामान्य से ${grp(f.pct)}% ज़्यादा है: लगभग ${f.m3} m³/min हवा के रिसाव का शक (~${f.kw.toFixed(1)} kW)। मेंटेनेंस से साइट की प्रक्रिया के अनुसार जाँच और मरम्मत कराएँ।`,
      });
    case "meter_loss": {
      const since = hhmm(f.since);
      return say({
        en: `${f.incomer ? "Incomer meter" : "Furnace energy meter"} has sent no data since ${since}. Note a panel reading every 15 min so savings can still be checked.`,
        ta: `${f.incomer ? "மெயின் இன்கமர் மீட்டர்" : "உலை மின் மீட்டர்"} ${since} முதல் தரவு அனுப்பவில்லை. சேமிப்பைச் சரிபார்க்க ஒவ்வொரு 15 நிமிடமும் பேனலில் அளவீட்டைக் குறித்து வைக்கவும்.`,
        hi: `${f.incomer ? "मेन इनकमर मीटर" : "भट्ठी के बिजली मीटर"} से ${since} बजे से डेटा नहीं आया। हर 15 मिनट में पैनल की रीडिंग लिखें, ताकि बचत जाँची जा सके।`,
      });
    }
    case "solar_dip":
      return say({
        en: `Solar output down about ${grp(f.pct)}% until ${hhmm(f.until)} (cloud). No schedule change advised: auxiliaries still use all the solar, so a furnace kWh costs the same.`,
        ta: `${hhmm(f.until)} வரை சூரிய மின் உற்பத்தி சுமார் ${grp(f.pct)}% குறைவு (மேகம்). அட்டவணை மாற்றம் தேவையில்லை: துணை இயந்திரங்கள் சூரிய மின்சாரம் முழுவதையும் பயன்படுத்துகின்றன.`,
        hi: `${hhmm(f.until)} बजे तक सोलर बिजली लगभग ${grp(f.pct)}% कम (बादल)। समय बदलने की ज़रूरत नहीं: सहायक मशीनें सारी सोलर बिजली इस्तेमाल कर रही हैं।`,
      });
    case "replan": {
      const p = a.replan!;
      const delta = p.current.costRs - p.proposed.costRs;
      const cost = `₹${grp(Math.abs(delta))}`;
      const left = p.proposed.heats.length + p.proposed.dropped.length;
      const bad = p.guardrails.filter((g) => g.status !== "pass");
      const last = hhmm(p.proposed.lastEnd || SHIFT_END);
      const named = (l: "ta" | "hi") => bad.map((g) => GUARD[l][g.id]).join(", ");
      const reason = REASON[lang](a);
      return say({
        en: `${reason}. Re-planned the remaining ${left} heats: expected energy cost ${cost} ${delta >= 0 ? "lower" : "higher"}, last pour ${last}. ${bad.length ? `Check: ${bad.map((g) => g.label.toLowerCase()).join(", ")}` : "All guardrails pass"}.`,
        ta: `${reason}. மீதமுள்ள ${left} ஹீட்களுக்கு புதிய திட்டம்: எதிர்பார்க்கும் ஆற்றல் செலவு ${cost} ${delta >= 0 ? "குறைவு" : "அதிகம்"}, கடைசி ஊற்றல் ${last}. ${bad.length ? `எச்சரிக்கை: ${named("ta")}` : "அனைத்து பாதுகாப்பு சோதனைகளும் சரி"}.`,
        hi: `${reason}। बाकी ${left} हीट का नया प्लान: अनुमानित बिजली खर्च ${cost} ${delta >= 0 ? "कम" : "ज़्यादा"}, आखिरी ढलाई ${last} बजे। ${bad.length ? `ध्यान दें: ${named("hi")}` : "सभी सुरक्षा जाँच ठीक"}।`,
      });
    }
  }
}

function replyHint(a: Advisory, lang: Lang): string {
  const ot = !!a.replan?.overtime;
  switch (a.kind) {
    case "prestart_hold":
      return { en: "Reply YES, NO or minutes.", ta: "பதில்: ஆம் / இல்லை / நிமிடங்கள்.", hi: "जवाब: हाँ / नहीं / मिनट।" }[lang];
    case "solar_dip":
      return { en: "Reply OK.", ta: "பதில்: சரி.", hi: "जवाब: ठीक है।" }[lang];
    case "replan":
      return {
        en: `Reply YES to adopt, NO to keep the current plan${ot ? ", or OVERTIME" : ""}.`,
        ta: `ஏற்க ஆம், தற்போதைய திட்டத்துக்கு இல்லை${ot ? ", கூடுதல் நேரத்துக்கு ஓவர்டைம்" : ""}.`,
        hi: `अपनाने के लिए हाँ, मौजूदा प्लान के लिए नहीं${ot ? ", या ओवरटाइम" : ""}।`,
      }[lang];
    default:
      return { en: "Reply YES or NO.", ta: "பதில்: ஆம் / இல்லை.", hi: "जवाब: हाँ / नहीं।" }[lang];
  }
}

export const advisoryMessage = (a: Advisory, lang: Lang) => `${advisoryBody(a, lang)} ${replyHint(a, lang)}`;

export interface QuickReply {
  label: string;
  text: string;
}

/** The same replies in the same order in every language. */
export function quickReplies(a: Advisory, lang: Lang): QuickReply[] {
  const q = (words: Record<Lang, string>): QuickReply => ({ label: words[lang], text: words[lang] });
  switch (a.kind) {
    case "prestart_hold": {
      const half = Math.max(5, Math.floor((a.prediction?.recommendedDelay ?? 10) / 10) * 5);
      return [
        q({ en: "Yes, will delay", ta: "ஆம், தாமதிக்கிறேன்", hi: "हाँ, देर से शुरू करेंगे" }),
        q({ en: `Only ${half} minutes`, ta: `${half} நிமிடம் மட்டும்`, hi: `सिर्फ़ ${half} मिनट` }),
        q({ en: "No, start as planned", ta: "இல்லை, திட்டப்படி தொடங்கு", hi: "नहीं, तय समय पर शुरू करो" }),
        q({ en: "Furnace can't wait", ta: "உலை காத்திருக்க முடியாது", hi: "भट्ठी रुक नहीं सकती" }),
      ];
    }
    case "solar_dip":
      return [q({ en: "OK, noted", ta: "சரி", hi: "ठीक है" })];
    case "replan": {
      const base = [
        q({ en: "Yes, adopt plan", ta: "ஆம், புதிய திட்டம்", hi: "हाँ, नया प्लान" }),
        q({ en: "No, keep current plan", ta: "இல்லை, பழைய திட்டம்", hi: "नहीं, पुराना प्लान" }),
      ];
      if (a.replan?.overtime) base.push(q({ en: "Approve overtime", ta: "ஓவர்டைம் சரி", hi: "ओवरटाइम मंज़ूर" }));
      return base;
    }
    default:
      return [
        q({ en: "Yes, doing it", ta: "ஆம், செய்கிறேன்", hi: "हाँ, करते हैं" }),
        q({ en: "No, not now", ta: "இல்லை, இப்போது முடியாது", hi: "नहीं, अभी नहीं" }),
      ];
  }
}

export function ackMessage(
  a: Advisory,
  decision: Decision,
  lang: Lang,
  at: number,
  minutes?: number,
  reason?: SupervisorResponse["reason"],
): string {
  const t = hhmm(at);
  const heat = (a.heatIndex ?? 0) + 1;
  if (reason === "cannot_wait")
    return {
      en: `Logged at ${t}: the furnace can't wait. Heat ${heat} starts as planned. No saving is counted.`,
      ta: `${t} பதிவு: உலை காத்திருக்க முடியாது. ஹீட் ${heat} திட்டப்படி தொடங்கும். சேமிப்பு கணக்கில் இல்லை.`,
      hi: `${t} दर्ज: भट्ठी रुक नहीं सकती। हीट ${heat} तय समय पर शुरू होगी। कोई बचत नहीं गिनी जाएगी।`,
    }[lang];
  if (decision === "reject" || decision === "noreply")
    return {
      en: `Logged at ${t}: no change. The plan continues as before.`,
      ta: `${t} பதிவு: மாற்றம் இல்லை. திட்டம் தொடர்கிறது.`,
      hi: `${t} दर्ज: कोई बदलाव नहीं। प्लान पहले जैसा चलेगा।`,
    }[lang];
  if (a.kind === "prestart_hold" && a.prediction) {
    const d = decision === "modify" ? (minutes ?? 0) : a.prediction.recommendedDelay;
    const on = hhmm(a.prediction.powerOnAt + d);
    const n = (a.heatIndex ?? 0) + 1;
    return {
      en: `Logged at ${t}: heat ${n} power-on at ${on}. UrjaLens sends no command; the furnace operator switches on.`,
      ta: `${t} பதிவு: ஹீட் ${n} மின்சாரம் ${on} மணிக்கு. UrjaLens எந்த இயந்திரக் கட்டளையும் அனுப்பாது; ஆப்பரேட்டர் இயக்குவார்.`,
      hi: `${t} दर्ज: हीट ${n} की बिजली ${on} बजे चालू होगी। UrjaLens मशीन को कोई कमांड नहीं भेजता; ऑपरेटर चालू करेगा।`,
    }[lang];
  }
  if (a.kind === "solar_dip")
    return { en: `Logged at ${t}.`, ta: `${t} பதிவு செய்யப்பட்டது.`, hi: `${t} दर्ज।` }[lang];
  return {
    en: `Logged at ${t}. Savings will be checked against metered energy. No equipment command was sent.`,
    ta: `${t} பதிவு செய்யப்பட்டது. சேமிப்பு மீட்டர் தரவுடன் சரிபார்க்கப்படும். எந்த இயந்திரக் கட்டளையும் அனுப்பப்படவில்லை.`,
    hi: `${t} दर्ज। बचत मीटर के आँकड़ों से जाँची जाएगी। किसी मशीन को कमांड नहीं भेजी गई।`,
  }[lang];
}

export function unclearMessage(a: Advisory, lang: Lang) {
  const hold = a.kind === "prestart_hold";
  return {
    en: `Sorry, I could not read that. Reply YES or NO${hold ? ", or a number of minutes" : ""}.`,
    ta: `மன்னிக்கவும், புரியவில்லை. ஆம் அல்லது இல்லை என்று பதிலளிக்கவும்${hold ? " (அல்லது நிமிடங்கள்)" : ""}.`,
    hi: `माफ़ कीजिए, समझ नहीं आया। हाँ या नहीं में जवाब दें${hold ? " (या मिनट बताएँ)" : ""}।`,
  }[lang];
}
