import type { Lang } from "./protocol.ts";

const SPOKEN: Record<Lang, { rs: string; kwh: string; about: string; minus: string }> = {
  en: { rs: "$1 rupees", kwh: "units", about: "about ", minus: " to " },
  ta: { rs: "$1 ரூபாய்", kwh: "யூனிட்", about: "சுமார் ", minus: " முதல் " },
  hi: { rs: "$1 रुपये", kwh: "यूनिट", about: "लगभग ", minus: " से " },
};

/** Text for the speech engine: symbols it would skip or spell out become words. */
export function speakable(text: string, lang: Lang) {
  const w = SPOKEN[lang];
  return text
    .replace(/(\d),(?=\d)/g, "$1")
    .replace(/₹\s?(\d+)/g, w.rs)
    .replace(/kWh/g, w.kwh)
    .replace(/~/g, w.about)
    .replace(/(\d)-(?=\d)/g, `$1${w.minus}`)
    .replace(/\s*\(/g, ", ")
    .replace(/\)(?=[.,।]|$)/g, "")
    .replace(/\)/g, ",")
    .replace(/\s+/g, " ")
    .trim();
}

/** A voice for this language, or undefined so the button can stay hidden. */
export function voiceFor(lang: Lang): SpeechSynthesisVoice | undefined {
  if (!("speechSynthesis" in window)) return undefined;
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().replace("_", "-").split("-")[0] === lang);
  return voices.find((v) => /[-_]in/i.test(v.lang)) ?? voices[0];
}

export function speak(text: string, lang: Lang, onEnd: () => void) {
  const voice = voiceFor(lang);
  if (!voice) return onEnd();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(speakable(text, lang));
  u.voice = voice;
  u.lang = voice.lang.replace("_", "-");
  u.rate = 0.95;
  u.onend = u.onerror = onEnd;
  speechSynthesis.speak(u);
}
