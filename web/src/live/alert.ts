/** What the phone shows and reads for a warning. The safety line comes once, whichever lab sent it. */
import type { Lang, LiveAdvisory } from "./protocol.ts";
import { STRINGS } from "./strings.ts";

export function alertParts(a: LiveAdvisory, l: Lang) {
  const t = STRINGS[l];
  // An older lab sends no `safety`; its text carries the line instead.
  const safety = a.safety?.[l] ?? (a.kind === "prestart_hold" ? t.safeToWait : "");
  const due = t.deadline.replace("#", a.deadline);
  const why = a.why?.[l] ?? "";
  const text = safety ? a.text[l].replace(safety, "").replace(/\s+/g, " ").trim() : a.text[l];
  const more = text && text !== why ? text : "";
  const spoken = `${a.title[l]}. ${a.ask[l]} ${due}. ${[safety, why, more].filter(Boolean).join(" ")}`;
  return { safety, due, why, more, spoken };
}
