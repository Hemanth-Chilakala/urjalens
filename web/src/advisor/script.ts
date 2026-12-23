/** Spells Tamil and Hindi letters out in English ones, so "சோலார்", "सोलर" and "solar" can meet. */

const TA: Record<string, string> = {
  அ: "a", ஆ: "a", இ: "i", ஈ: "i", உ: "u", ஊ: "u", எ: "e", ஏ: "e", ஐ: "ai", ஒ: "o", ஓ: "o", ஔ: "au",
  "ா": "a", "ி": "i", "ீ": "i", "ு": "u", "ூ": "u", "ெ": "e", "ே": "e", "ை": "ai", "ொ": "o", "ோ": "o", "ௌ": "au",
  க: "k", ங: "n", ச: "s", ஞ: "n", ட: "t", ண: "n", த: "th", ந: "n", ப: "p", ம: "m", ய: "y", ர: "r", ல: "l", வ: "v",
  ழ: "l", ள: "l", ற: "r", ன: "n", ஜ: "j", ஷ: "sh", ஸ: "s", ஹ: "h",
};
const HI: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o",
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n", ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", व: "v",
  श: "sh", ष: "sh", स: "s", ह: "h", "ं": "n", "ँ": "n",
};
const TA_SIGN = /[\u0BBE-\u0BCC]/;
const HI_SIGN = /[\u093E-\u094C]/;

function spell(word: string, table: Record<string, string>, sign: RegExp, stop: string, isConsonant: (c: string) => boolean): string {
  const text = word.normalize("NFC").replace(/\u093C/g, "");
  const parts: { s: string; loose: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === stop || c === "ஃ") continue;
    parts.push({ s: table[c] ?? (/[a-z0-9.]/.test(c) ? c : ""), loose: false });
    const next = text[i + 1];
    if (isConsonant(c) && next !== stop && !sign.test(next ?? "")) parts.push({ s: "a", loose: true });
  }
  return parts
    .filter((p, i) => {
      if (!p.loose || stop !== "्") return true;
      // Hindi drops the unwritten "a" at the end of a word and between "vowel-consonant" and "consonant-vowel".
      if (i === parts.length - 1) return i < 3;
      return !(i >= 2 && /[aeiou]/.test(parts[i - 2].s) && /[aeiou]/.test(parts[i + 2]?.s ?? "") && !parts[i + 2]?.loose);
    })
    .map((p) => p.s)
    .join("");
}

export const spellTamil = (w: string) => spell(w, TA, TA_SIGN, "்", (c) => /[க-ஹ]/.test(c));
export const spellHindi = (text: string) =>
  text
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[\u0900-\u0963\u0970-\u097F]+/g, (w) => spell(w, HI, HI_SIGN, "्", (c) => /[क-ह]/.test(c)));

/** The consonants of a word, with look-alike sounds joined: evlo, evvalavu; bhatti, भट्ठी. */
export function skeleton(latin: string): string {
  const s = latin
    .replace(/ph/g, "f").replace(/ck|q/g, "k").replace(/ch|sh|zh/g, (x) => (x === "zh" ? "l" : "s")).replace(/c(?=[eiy])/g, "s").replace(/x/g, "ks")
    .replace(/[cg]/g, "k").replace(/d/g, "t").replace(/[bf]/g, "p").replace(/[jz]/g, "s").replace(/w/g, "v");
  const first = /^[aeiou]/.test(s) ? ({ a: "a", e: "e", i: "e", o: "o", u: "o" } as Record<string, string>)[s[0]] : "";
  return first + s.replace(/[aeiouhy]/g, "").replace(/(.)\1+/g, "$1");
}
