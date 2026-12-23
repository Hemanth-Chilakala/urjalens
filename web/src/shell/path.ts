/** The guided path: five stops, in the order a judge asks the questions. */
export interface Stop {
  route: string;
  page: string;
  title: string;
  look: string;
  /** Outlined when present; the path still works if a page changes. */
  target: string;
  /** A fold to open first, when the stop asks for something inside it. */
  unfold?: string;
}
export const stops: Stop[] = [
  {
    route: "/lab",
    page: "Factory lab",
    title: "Stop the wait",
    look: "Press “Replay a mould delay” and answer the warning as the supervisor. Then see the same shift with and without your decision.",
    target: ".lab-banner",
  },
  {
    route: "/scheduler",
    page: "Scheduler",
    title: "Plan the next day around the peak",
    look: "Move the Heats slider. The plan re-solves within mould stock, furnace time and contract demand, and shows the rupee arithmetic.",
    target: "#schedule-controls",
    unfold: "#schedule-controls details",
  },
  {
    route: "/savings",
    page: "Savings",
    title: "Check that the saving is real",
    look: "The estimate compares each day with what the plant would have used for the same tonnes. A quiet day earns no credit.",
    target: "#mv-verified",
  },
  {
    route: "/impact",
    page: "Impact",
    title: "Would an owner pay for it?",
    look: "One year of savings, the full cost and a worse case. Payback includes equipment that earns nothing back.",
    target: ".impact-hero",
  },
  {
    route: "/evidence",
    page: "Evidence",
    title: "Check the claims, and the misses",
    look: "See what ran on real meter data, what is simulated, and the fit test that failed.",
    target: "#evidence-real",
  },
];
export const SEEN_KEY = "urjalens-tour-seen";
export const STEP_KEY = "urjalens-path-step";
export const PATH_EVENT = "urjalens:path";
/** The main call to action opens stop 1, unless the visitor closed the path. */
export const offerPath = () => window.dispatchEvent(new Event(PATH_EVENT));
export function readStore(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeStore(key: string, value: string | null) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private windows can refuse storage; the path still works for this visit.
  }
}
export function storedStep(): number | null {
  const raw = readStore(STEP_KEY);
  const n = raw == null ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 && n < stops.length ? n : null;
}
