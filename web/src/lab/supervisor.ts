/** Bilingual (English / Tamil) advisory messages and a deterministic parser
 * for the simulated supervisor's reply. Advisories are advice only: no
 * message here, and no code in the lab, commands any equipment. */
import { SHIFT_END, hhmm, type Advisory, type Decision, type Lang } from "./model.ts";

const grp = (v: number) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(v));

export type Parsed =
  | { decision: Exclude<Decision, "noreply">; minutes?: number }
  | { decision: "unclear" };

const TAMIL_DIGITS = "௦௧௨௩௪௫௬௭௮௯";

export function normaliseReply(text: string) {
  let s = text.normalize("NFC").toLowerCase().trim();
  s = s.replace(/[௦-௯]/g, (c) => String(TAMIL_DIGITS.indexOf(c)));
  return s.replace(/\s+/g, " ");
}

const RE = {
  overtime: /\bover ?time\b|\bot\b|ஓவர்டைம்|கூடுதல் நேரம்/,
  noProblem: /\bno (problem|issue|worries)\b|பிரச்சனை இல்லை|பிரச்சினை இல்லை/,
  rejectEn: /\b(no|nope|not|don'?t|reject(ed)?|cancel|decline[d]?|can'?t|cannot|keep (the )?(current )?plan)\b/,
  rejectTa: /இல்லை|வேண்டாம்|முடியாது/,
  acceptEn: /\b(yes|yeah|yep|ok|okay|sure|done|accept(ed)?|will do|go ahead|approved?|noted|fine|adopt)\b/,
  acceptTa: /ஆம்|சரி|செய்கிறேன்|செய்கிறோம்|ஓகே|ஒப்புக்கொள்கிறேன்|தாமதிக்கிறேன்/,
  number: /(\d{1,3})/,
};

/** Reads a free-text reply. A number on a pre-start advisory is a modified delay. */
export function parseReply(text: string, kind: Advisory["kind"], allowOvertime = false): Parsed {
  const s = normaliseReply(text);
  if (!s) return { decision: "unclear" };
  if (kind === "replan" && allowOvertime && RE.overtime.test(s)) return { decision: "overtime" };
  if (RE.noProblem.test(s)) return { decision: "accept" };
  const n = s.match(RE.number);
  if (kind === "prestart_hold" && n) return { decision: "modify", minutes: Number(n[1]) };
  if (RE.rejectEn.test(s) || RE.rejectTa.test(s)) return { decision: "reject" };
  if (RE.acceptEn.test(s) || RE.acceptTa.test(s)) return { decision: "accept" };
  return { decision: "unclear" };
}

const REASON = {
  en: (a: Advisory) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `Tariff notice: ${String(f.startHour).padStart(2, "0")}:00-22:00 now ×${f.multiplier}`;
      case "urgent_order":
        return `Urgent order: ${f.extraHeats} extra heat${f.extraHeats > 1 ? "s" : ""} today`;
      case "charge_delay":
        return `Charge material late: no furnace start before ${hhmm(f.until)}`;
      default:
        return "Conditions changed";
    }
  },
  ta: (a: Advisory) => {
    const f = a.facts;
    switch (a.replan?.reason) {
      case "tariff":
        return `மின் கட்டண அறிவிப்பு: ${String(f.startHour).padStart(2, "0")}:00-22:00 விலை ×${f.multiplier}`;
      case "urgent_order":
        return `அவசர ஆர்டர்: இன்று கூடுதல் ${f.extraHeats} ஹீட்`;
      case "charge_delay":
        return `சார்ஜ் பொருள் தாமதம்: ${hhmm(f.until)} வரை உலை தொடங்க முடியாது`;
      default:
        return "நிலைமை மாறியது";
    }
  },
};

const GUARD_TA: Record<string, string> = {
  production: "உற்பத்தி",
  completion: "நேரத்தில் முடிவு",
  reject: "நிராகரிப்பு அபாயம்",
  qa: "QA வெப்பநிலை",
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

export function advisoryMessage(a: Advisory, lang: Lang): string {
  const f = a.facts;
  const ta = lang === "ta";
  switch (a.kind) {
    case "prestart_hold": {
      const p = a.prediction!;
      const n = (a.heatIndex ?? 0) + 1;
      const on = hhmm(p.powerOnAt + p.recommendedDelay);
      const r = p.mouldReady;
      return ta
        ? `ஹீட் ${n}: அச்சுகள் சுமார் ${hhmm(r.p50)} மணிக்கு தயாராகும் (வரம்பு ${hhmm(r.p10)}-${hhmm(r.p90)}). திட்டப்படி தொடங்கினால் உருகிய உலோகம் ~${Math.round(p.p50)} நிமிடம் காத்திருக்கும். உலை மின்சாரத்தை ${p.recommendedDelay} நிமிடம் தாமதித்து ${on} மணிக்கு இயக்கவும். சுமார் ${grp(p.savingKwh)} kWh / ₹${grp(p.savingRs)} சேமிப்பு. பதில்: ஆம் / இல்லை / நிமிடங்கள்.`
        : `Heat ${n}: moulds expected ${hhmm(r.p50)} (range ${hhmm(r.p10)}-${hhmm(r.p90)}). Starting as planned, metal would wait ~${Math.round(p.p50)} min. Delay furnace power-on by ${p.recommendedDelay} min to ${on}. Saves about ${grp(p.savingKwh)} kWh / ₹${grp(p.savingRs)}. Reply YES, NO or minutes.`;
    }
    case "compressor_idle":
      return ta
        ? `காத்திருப்பு கம்ப்ரசர் C2 காற்றுத் தேவை இல்லாமல் ஓடுகிறது (~${grp(f.kw)} kW). அங்கீகரிக்கப்பட்ட பணியாளரிடம் சரிபார்க்கச் சொல்லவும். பதில்: ஆம் / இல்லை.`
        : `Standby compressor C2 is running unloaded with no air demand (~${grp(f.kw)} kW). Request an authorised standby review under the site procedure. Reply YES or NO.`;
    case "air_leak":
      return ta
        ? `C1 கம்ப்ரசர் சுமை இயல்பை விட ${grp(f.pct)}% அதிகம்: சுமார் ${f.m3} m³/min காற்றுக் கசிவு சந்தேகம் (~${f.kw.toFixed(1)} kW). பராமரிப்புக் குழுவிடம் சரிபார்த்து சரிசெய்யக் கோரவும். பதில்: ஆம் / இல்லை.`
        : `Compressor C1 load is ${grp(f.pct)}% above normal for this air demand: suspected leak of about ${f.m3} m³/min (~${f.kw.toFixed(1)} kW). Ask Maintenance to verify and resolve it under the site procedure. Reply YES or NO.`;
    case "meter_loss": {
      const which = f.incomer ? (ta ? "மெயின் இன்கமர் மீட்டர்" : "Incomer meter") : ta ? "உலை மின் மீட்டர்" : "Furnace energy meter";
      return ta
        ? `${which} ${hhmm(f.since)} முதல் தரவு அனுப்பவில்லை. சேமிப்பைச் சரிபார்க்க ஒவ்வொரு 15 நிமிடமும் பேனலில் அளவீட்டைக் குறித்து வைக்கவும். பதில்: ஆம் / இல்லை.`
        : `${which} has sent no data since ${hhmm(f.since)}. Note a panel reading every 15 min so savings can still be checked. Reply YES or NO.`;
    }
    case "solar_dip":
      return ta
        ? `${hhmm(f.until)} வரை சூரிய மின் உற்பத்தி சுமார் ${grp(f.pct)}% குறைவு (மேகம்). அட்டவணை மாற்றம் தேவையில்லை: துணை இயந்திரங்கள் சூரிய மின்சாரம் முழுவதையும் பயன்படுத்துகின்றன. பதில்: சரி.`
        : `Solar output down about ${grp(f.pct)}% until ${hhmm(f.until)} (cloud). No schedule change advised: auxiliaries still use all the solar, so a furnace kWh costs the same. Reply OK.`;
    case "replan": {
      const p = a.replan!;
      const delta = p.current.costRs - p.proposed.costRs;
      const bad = p.guardrails.filter((g) => g.status !== "pass");
      const ot = !!p.overtime;
      const last = hhmm(p.proposed.lastEnd || SHIFT_END);
      if (ta) {
        const guard = bad.length
          ? `எச்சரிக்கை: ${bad.map((g) => GUARD_TA[g.id]).join(", ")}`
          : "அனைத்து பாதுகாப்பு சோதனைகளும் சரி";
        return `${REASON.ta(a)}. மீதமுள்ள ${p.proposed.heats.length + p.proposed.dropped.length} ஹீட்களுக்கு புதிய திட்டம்: எதிர்பார்க்கும் ஆற்றல் செலவு ₹${grp(Math.abs(delta))} ${delta >= 0 ? "குறைவு" : "அதிகம்"}, கடைசி ஊற்றல் ${last}. ${guard}. ஏற்க ஆம், தற்போதைய திட்டத்துக்கு இல்லை${ot ? ", கூடுதல் நேரத்துக்கு ஓவர்டைம்" : ""}.`;
      }
      const guard = bad.length
        ? `Check: ${bad.map((g) => g.label.toLowerCase()).join(", ")}`
        : "All guardrails pass";
      return `${REASON.en(a)}. Re-planned the remaining ${p.proposed.heats.length + p.proposed.dropped.length} heats: expected energy cost ₹${grp(Math.abs(delta))} ${delta >= 0 ? "lower" : "higher"}, last pour ${last}. ${guard}. Reply YES to adopt, NO to keep the current plan${ot ? ", or OVERTIME" : ""}.`;
    }
  }
}

export interface QuickReply {
  label: string;
  text: string;
}

export function quickReplies(a: Advisory, lang: Lang): QuickReply[] {
  const ta = lang === "ta";
  const q = (text: string): QuickReply => ({ label: text, text });
  switch (a.kind) {
    case "prestart_hold": {
      const half = Math.max(5, Math.floor((a.prediction?.recommendedDelay ?? 10) / 10) * 5);
      return ta
        ? [q("ஆம், தாமதிக்கிறேன்"), q(`${half} நிமிடம் மட்டும்`), q("இல்லை, திட்டப்படி தொடங்கு")]
        : [q("Yes, will delay"), q(`Only ${half} minutes`), q("No, start as planned")];
    }
    case "solar_dip":
      return [q(ta ? "சரி" : "OK, noted")];
    case "replan": {
      const base = ta
        ? [q("ஆம், புதிய திட்டம்"), q("இல்லை, பழைய திட்டம்")]
        : [q("Yes, adopt plan"), q("No, keep current plan")];
      if (a.replan?.overtime) base.push(q(ta ? "ஓவர்டைம் சரி" : "Approve overtime"));
      return base;
    }
    default:
      return ta
        ? [q("ஆம், செய்கிறேன்"), q("இல்லை, இப்போது முடியாது")]
        : [q("Yes, doing it"), q("No, not now")];
  }
}

export function ackMessage(
  a: Advisory,
  decision: Decision,
  lang: Lang,
  at: number,
  minutes?: number,
): string {
  const ta = lang === "ta";
  const t = hhmm(at);
  if (decision === "reject" || decision === "noreply")
    return ta
      ? `${t} பதிவு: மாற்றம் இல்லை. திட்டம் தொடர்கிறது.`
      : `Logged at ${t}: no change. The plan continues as before.`;
  if (a.kind === "prestart_hold" && a.prediction) {
    const d = decision === "modify" ? (minutes ?? 0) : a.prediction.recommendedDelay;
    const on = hhmm(a.prediction.powerOnAt + d);
    return ta
      ? `${t} பதிவு: ஹீட் ${(a.heatIndex ?? 0) + 1} மின்சாரம் ${on} மணிக்கு. UrjaLens எந்த இயந்திரக் கட்டளையும் அனுப்பாது; ஆப்பரேட்டர் இயக்குவார்.`
      : `Logged at ${t}: heat ${(a.heatIndex ?? 0) + 1} power-on at ${on}. UrjaLens sends no command; the furnace operator switches on.`;
  }
  if (a.kind === "solar_dip")
    return ta ? `${t} பதிவு செய்யப்பட்டது.` : `Logged at ${t}.`;
  return ta
    ? `${t} பதிவு செய்யப்பட்டது. சேமிப்பு மீட்டர் தரவுடன் சரிபார்க்கப்படும். எந்த இயந்திரக் கட்டளையும் அனுப்பப்படவில்லை.`
    : `Logged at ${t}. Savings will be checked against metered energy. No equipment command was sent.`;
}

export function unclearMessage(a: Advisory, lang: Lang) {
  const hold = a.kind === "prestart_hold";
  return lang === "ta"
    ? `மன்னிக்கவும், புரியவில்லை. ஆம் அல்லது இல்லை என்று பதிலளிக்கவும்${hold ? " (அல்லது நிமிடங்கள்)" : ""}.`
    : `Sorry, I could not read that. Reply YES or NO${hold ? ", or a number of minutes" : ""}.`;
}
