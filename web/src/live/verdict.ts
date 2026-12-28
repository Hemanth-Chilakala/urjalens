/** The one sentence that says what the decision did, in all three languages. */
import { TARIFF, type QuietReason } from "../lab/model.ts";
import type { LiveOutcome, OutcomeReason, Words } from "./protocol.ts";

const grp = (v: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(v));

export const REASONS: Record<OutcomeReason, Words> = {
  meter_gap: {
    en: "A meter was offline, so the saving cannot be checked.",
    ta: "ஒரு மீட்டர் வேலை செய்யவில்லை. அதனால் சேமிப்பைச் சரிபார்க்க முடியாது.",
    hi: "एक मीटर बंद था, इसलिए बचत जाँची नहीं जा सकती।",
  },
  incomplete: {
    en: "The order was not finished.",
    ta: "ஆர்டர் முடியவில்லை.",
    hi: "ऑर्डर पूरा नहीं हुआ।",
  },
  late: {
    en: "The last pour came after the shift ended.",
    ta: "கடைசி ஊற்றல் ஷிப்ட் முடிந்த பிறகு நடந்தது.",
    hi: "आखिरी ढलाई शिफ्ट खत्म होने के बाद हुई।",
  },
  quality: {
    en: "One pour was outside the quality limits.",
    ta: "ஒரு ஊற்றல் தர வரம்புக்கு வெளியே இருந்தது.",
    hi: "एक ढलाई क्वालिटी की सीमा से बाहर थी।",
  },
  checks: {
    en: "The production or quality check failed.",
    ta: "உற்பத்தி அல்லது தரச் சோதனை தோல்வி.",
    hi: "उत्पादन या क्वालिटी की जाँच फेल हुई।",
  },
  no_saving: {
    en: "The energy charge did not go down.",
    ta: "மின் செலவு குறையவில்லை.",
    hi: "बिजली का खर्च कम नहीं हुआ।",
  },
};

export function verdict(o: LiveOutcome): Words {
  const kwh = o.none.kwh - o.act.kwh;
  const rs = o.none.rs - o.act.rs;
  const h = o.act.heats;
  const same = h === o.none.heats;
  const heats: Words = same
    ? { en: `Same ${h} heats.`, ta: `அதே ${h} ஹீட்கள்.`, hi: `उतनी ही ${h} हीट।` }
    : { en: `${h} heats, not ${o.none.heats}.`, ta: `${o.none.heats} அல்ல, ${h} ஹீட்கள்.`, hi: `${o.none.heats} नहीं, ${h} हीट।` };
  const join = (tail: Words): Words => ({ en: `${heats.en} ${tail.en}`, ta: `${heats.ta} ${tail.ta}`, hi: `${heats.hi} ${tail.hi}` });
  if (o.credited) {
    const n = grp(Math.abs(kwh));
    const energy: Words =
      Math.abs(kwh) < 0.5
        ? { en: "about the same energy", ta: "மின்சாரம் ஏறக்குறைய அதே அளவு", hi: "बिजली लगभग उतनी ही" }
        : kwh > 0
          ? { en: `${n} kWh less`, ta: `${n} kWh குறைவு`, hi: `${n} kWh कम` }
          : { en: `${n} kWh more`, ta: `${n} kWh அதிகம்`, hi: `${n} kWh ज़्यादा` };
    return join({
      en: `₹${grp(rs)} less energy charge, ${energy.en}.`,
      ta: `மின் கட்டணம் ₹${grp(rs)} குறைவு, ${energy.ta}.`,
      hi: `यूनिट चार्ज ₹${grp(rs)} कम, ${energy.hi}।`,
    });
  }
  if (Math.abs(kwh) < 0.05 && Math.abs(rs) < 0.5) {
    if (!o.advised && o.reason === "late")
      return {
        en: "UrjaLens sent no advice, because a later start could not help. Both shifts ran late. No saving is credited.",
        ta: "தாமதமாகத் தொடங்குவது உதவாது என்பதால் UrjaLens ஆலோசனை அனுப்பவில்லை. இரண்டு ஷிப்டுகளும் தாமதமாக முடிந்தன. சேமிப்பு கணக்கில் இல்லை.",
        hi: "देर से शुरू करने से फ़ायदा नहीं था, इसलिए UrjaLens ने सलाह नहीं भेजी। दोनों शिफ्ट देर से खत्म हुईं। कोई बचत नहीं गिनी गई।",
      };
    if (!o.advised)
      return {
        en: "UrjaLens sent no advice, so both shifts are the same. No saving is credited.",
        ta: "UrjaLens ஆலோசனை எதுவும் அனுப்பவில்லை. இரண்டு ஷிப்டுகளும் ஒன்றே. சேமிப்பு கணக்கில் இல்லை.",
        hi: "UrjaLens ने कोई सलाह नहीं भेजी, इसलिए दोनों शिफ्ट एक जैसी रहीं। कोई बचत नहीं गिनी गई।",
      };
    return join({
      en: "No change, so no saving.",
      ta: "மாற்றம் இல்லை. அதனால் சேமிப்பும் இல்லை.",
      hi: "कोई बदलाव नहीं, इसलिए कोई बचत नहीं।",
    });
  }
  const more = grp(-rs);
  const why: Words =
    o.reason === "no_saving" && rs < -0.5
      ? { en: `The energy charge went up by ₹${more}.`, ta: `மின் கட்டணம் ₹${more} அதிகரித்தது.`, hi: `यूनिट चार्ज ₹${more} बढ़ गया।` }
      : REASONS[o.reason ?? "checks"];
  return {
    en: `No saving credited. ${why.en}`,
    ta: `சேமிப்பு கணக்கில் இல்லை. ${why.ta}`,
    hi: `बचत नहीं गिनी गई। ${why.hi}`,
  };
}

/** Says so when the money came mostly from the time of day, not from using less energy. */
export function mostlyTiming(o: LiveOutcome): Words | null {
  const rs = o.none.rs - o.act.rs;
  if (!o.credited || (o.none.kwh - o.act.kwh) * TARIFF.energyRsPerKwh >= rs / 2) return null;
  return {
    en: "Most of this comes from melting in cheaper hours.",
    ta: "இதில் பெரும்பகுதி, மின் கட்டணம் குறைந்த நேரத்தில் உருக்கியதால் வந்தது.",
    hi: "इसका बड़ा हिस्सा सस्ते समय में पिघलाने से आया।",
  };
}

/** Why UrjaLens sent no warning, for the phone. The lab says the same in English. */
export const QUIET_WORDS: Record<QuietReason, Words> = {
  low_risk: {
    en: "A long wait for moulds was unlikely.",
    ta: "மோல்டுக்காக நீண்ட நேரம் காத்திருக்க வாய்ப்பு குறைவாக இருந்தது.",
    hi: "सांचों के लिए लंबा इंतज़ार होने की संभावना कम थी।",
  },
  furnace_unknown: {
    en: "Nobody confirmed that the furnace was hot, fully tapped and cleared to idle.",
    ta: "உலை சூடாக, முழுவதும் காலியாக, காத்திருக்க அனுமதியுடன் உள்ளது என்று யாரும் உறுதி செய்யவில்லை.",
    hi: "किसी ने पक्का नहीं किया कि भट्ठी गरम है, पूरी खाली है और रुकने की मंज़ूरी है।",
  },
  furnace_not_ready: {
    en: "The furnace was not cleared to idle.",
    ta: "உலை காத்திருக்க அனுமதி இல்லை.",
    hi: "भट्ठी को रुकने की मंज़ूरी नहीं थी।",
  },
  no_slack: {
    en: "The shift had no spare time, so a later start would only have delayed delivery.",
    ta: "ஷிப்டில் மீதி நேரம் இல்லை. தாமதமாகத் தொடங்கினால் டெலிவரி மட்டுமே தாமதமாகியிருக்கும்.",
    hi: "शिफ्ट में खाली समय नहीं था, इसलिए देर से शुरू करने से सिर्फ़ डिलीवरी देर होती।",
  },
  idle_limit: {
    en: "The furnace would have stood empty for too long.",
    ta: "உலை நீண்ட நேரம் காலியாக நின்றிருக்கும்.",
    hi: "भट्ठी बहुत देर तक खाली खड़ी रहती।",
  },
  no_net_saving: {
    en: "Waiting would have cost more than it saved, counting the power to reheat the lining.",
    ta: "லைனிங்கை மீண்டும் சூடாக்கும் மின்சாரத்தையும் சேர்த்தால், காத்திருப்பது சேமிப்பை விட அதிகம் செலவாகியிருக்கும்.",
    hi: "लाइनिंग को फिर गरम करने की बिजली गिनें तो रुकने में बचत से ज़्यादा खर्च होता।",
  },
};

/** What happened to a shift that got no warning: when it ended, and that nothing is credited. */
export function silentResult(o: LiveOutcome): Words {
  return o.reason === "late"
    ? {
        en: "Both shifts finished after 22:00. No saving is credited.",
        ta: "இரண்டு ஷிப்டுகளும் 22:00-க்குப் பிறகு முடிந்தன. சேமிப்பு கணக்கில் இல்லை.",
        hi: "दोनों शिफ्ट 22:00 के बाद खत्म हुईं। कोई बचत नहीं गिनी गई।",
      }
    : {
        en: "Both shifts are the same. No saving is credited.",
        ta: "இரண்டு ஷிப்டுகளும் ஒன்றே. சேமிப்பு கணக்கில் இல்லை.",
        hi: "दोनों शिफ्ट एक जैसी रहीं। कोई बचत नहीं गिनी गई।",
      };
}
