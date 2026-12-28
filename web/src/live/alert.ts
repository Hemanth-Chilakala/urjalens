/** What the phone shows and reads for a warning. The safety line comes once, whichever lab sent it. */
import type { Lang, LiveAdvisory } from "./protocol.ts";
import { STRINGS } from "./strings.ts";

export function alertParts(a: LiveAdvisory, l: Lang) {
  const t = STRINGS[l];
  // An older lab sends no `safety`; its text carries the line instead.
  const safety = a.safety?.[l] ?? (a.kind === "prestart_hold" ? t.safeToWait : "");
  const due = t.deadline.replace("#", a.deadline);
  const why = a.why?.[l] ?? "";
  const pour = a.pour?.[l] ?? "";
  let text = a.text[l];
  for (const shown of [safety, pour]) if (shown) text = text.replace(shown, "");
  text = text.replace(/\s+/g, " ").trim();
  const more = text && text !== why ? text : "";
  const spoken = `${a.title[l]}. ${a.ask[l]} ${due}. ${[pour, safety, why, more].filter(Boolean).join(" ")}`;
  return { safety, pour, due, why, more, spoken };
}
