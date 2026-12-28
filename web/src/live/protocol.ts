/** Messages of /api/live, shared by the lab screen and the phone page. */
import type { QuietReason } from "../lab/model.ts";
export type Lang = "en" | "ta" | "hi";
export type Words = Record<Lang, string>;
export const LANGS: Lang[] = ["ta", "en", "hi"];

/** The decision protocol of this lab screen. The relay refuses a screen that states another one. */
export const PROTOCOL = 2;

export type LivePhase = "waiting" | "running" | "alert" | "finishing" | "result";
export type Mode = "first" | "vote";

export interface LiveAdvisory {
  id: string;
  kind: string;
  title: Words;
  /** The decision as one short question. */
  ask: Words;
  /** The whole explanation, folded away on the phone. */
  text: Words;
  /** One line of reason, shown under the replies. */
  why?: Words;
  /** When waiting is safe at all. Shown before the replies and read aloud. */
  safety?: Words;
  /** Set only when the forecast says the delay does not move the shift's last pour. */
  pour?: Words;
  options: { id: string; label: Words }[];
  clock: string;
  deadline: string;
  allow_text: boolean;
}

export interface Decision {
  by: "phone" | "vote" | "lab";
  option: string | null;
  text: string | null;
  label: string | null;
  tie: boolean;
  yours?: boolean;
  /** Normalised summary shared with all phones (never raw typed words). */
  summary?: Words | null;
  kind?: "accept" | "modify" | "reject" | "overtime" | "noreply" | null;
  minutes?: number | null;
  start_clock?: string | null;
  /** Why a refusal was given, when the reply said so ("the furnace cannot wait"). */
  reason?: "cannot_wait" | null;
  /** The typed attempt that decided, for a text read by the lab. */
  rev?: number | null;
}

export interface BranchTotals {
  heats: number;
  kwh: number;
  rs: number;
}
export type OutcomeReason = "meter_gap" | "incomplete" | "late" | "quality" | "checks" | "no_saving";
export interface LiveOutcome {
  none: BranchTotals;
  act: BranchTotals;
  credited: boolean;
  /** False when UrjaLens had nothing useful to suggest. */
  advised: boolean;
  reason: OutcomeReason | null;
  checks: { id: "production" | "delivery" | "qa"; ok: boolean }[];
  /** Why no warning was sent, when none was. */
  quiet?: QuietReason | null;
}

interface Vote {
  mode: Mode;
  no_votes: boolean;
  tally: Record<string, number>;
  votes: number;
  seconds_left: number | null;
  decision: Decision | null;
}

export interface HostView {
  v: number;
  code: string;
  closed: boolean;
  present: number;
  joined: number;
  /** Number of the last publication the relay took. */
  seq?: number;
  round: (Vote & { id: string; texts: { label: string; text: string; rev: number }[] }) | null;
  poll_after_ms?: number;
}

export interface PhoneView {
  v: number;
  code: string;
  closed: boolean;
  you: string;
  lab_away: boolean;
  state: { phase: LivePhase; clock?: string | null };
  round:
    | (Vote & {
        advisory: LiveAdvisory;
        present: number;
        mine: {
          option: string | null;
          text: string;
          status: "counted" | "reading" | "unclear";
          note?: Words;
          /** A reply to tap that settles what the typed one left open. */
          offer?: { label: Words; text: Words };
        } | null;
      })
    | null;
  outcome: LiveOutcome | null;
  poll_after_ms?: number;
}

/** A failed call: `status` 0 means the server was not reached. */
export class LiveError extends Error {
  status: number;
  code: string;
  retryAfterMs: number;
  constructor(status: number, code: string, message: string, retryAfterMs = 0) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface CallOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** One JSON call with a timeout. Every failure is a LiveError. */
export async function call<T>(path: string, o: CallOptions = {}): Promise<T> {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  o.signal?.addEventListener("abort", stop);
  if (o.signal?.aborted) stop();
  const timer = setTimeout(stop, o.timeoutMs ?? 10000);
  try {
    const r = await fetch(`/api/live/${path}`, {
      method: o.method ?? "GET",
      cache: "no-store",
      headers: { ...(o.body === undefined ? {} : { "Content-Type": "application/json" }), ...o.headers },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: ctl.signal,
    });
    let data: { error?: string; detail?: unknown } | null = null;
    try {
      data = await r.json();
    } catch {
      // A proxy page or an empty body: handled by the checks below.
    }
    if (!r.ok || !data)
      throw new LiveError(
        r.ok ? 502 : r.status,
        data?.error ?? "unavailable",
        typeof data?.detail === "string" ? data.detail : `Server answered ${r.status}`,
        Number(r.headers.get("Retry-After") ?? 0) * 1000,
      );
    return data as T;
  } catch (e) {
    if (e instanceof LiveError) throw e;
    throw new LiveError(0, "offline", "Could not reach the server");
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", stop);
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 0.5, 1, 2, 4, then 6 s, with jitter so a room does not retry in step. */
export const backoffMs = (failures: number) =>
  Math.min(6000, 500 * 2 ** Math.max(0, failures - 1)) * (0.8 + Math.random() * 0.4);
