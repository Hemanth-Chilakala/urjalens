/**
 * The lab screen's side of the phone link. It never blocks the lab: every
 * failure only changes `status`, and the simulation runs on without phones.
 *
 * Until a phone joins, the screen checks every 2.5 s with short requests and
 * gives up after 15 minutes, so a forgotten tab does not keep a server busy.
 * Once somebody is in, one request is held open and a reply arrives at once.
 */
import { TabClaim } from "../api/tab.ts";
import type { Settled } from "./referee.ts";
import {
  LiveError,
  PROTOCOL,
  backoffMs,
  call,
  type Decision,
  type HostView,
  type LiveAdvisory,
  type LiveOutcome,
  type LivePhase,
  type Mode,
  type Words,
} from "./protocol.ts";

export type LinkStatus =
  | "opening"
  | "open"
  | "reconnecting"
  | "lost" /* the server no longer knows the room */
  | "idle" /* nobody joined for a while */
  | "unavailable"; /* no relay here, or no connection when the lab opened */

export interface LinkState {
  status: LinkStatus;
  view: HostView | null;
  /** performance.now() when `view` arrived, to run the countdown locally. */
  at: number;
}

export interface PublishBody {
  /** The lab's shift. The relay starts a new round only for a new run, so sending a message again keeps its answers. */
  run: string;
  state?: { phase: LivePhase; clock?: string };
  advisory?: LiveAdvisory & { mode: Mode; vote_s: number };
  outcome?: LiveOutcome;
}

export interface Store {
  get(): { code: string; token: string } | null;
  set(room: { code: string; token: string } | null): void;
}

const KEY = "urjalens-live-room";
export const sessionStore: Store = {
  get() {
    try {
      const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
      return typeof v?.code === "string" && typeof v?.token === "string" ? v : null;
    } catch {
      return null;
    }
  },
  set(room) {
    try {
      if (room) sessionStorage.setItem(KEY, JSON.stringify(room));
      else sessionStorage.removeItem(KEY);
    } catch {
      // Private mode: a reload then simply opens a new room.
    }
  },
};

/** A copied tab starts with a copy of this tab's room. Only one of them may host it. */
const roomClaim = new TabClaim();
const claimRoom = (code: string) => roomClaim.take(`room-${code}`);

/** Sent with every lab request: the relay refuses a screen from before this decision protocol. */
const LAB = { "X-Live-Protocol": String(PROTOCOL) };
const SHORT_POLL_MS = 2500;

export type SettleMeta = {
  summary?: Words;
  decision_kind?: "accept" | "modify" | "reject" | "overtime" | "noreply";
  minutes?: number;
  start_clock?: string;
  reason?: "cannot_wait";
};
/** The relay's decision is this screen's own answer: by the lab, with the same content. */
export const sameAnswer = (d: Decision, option: string | null, meta?: SettleMeta) =>
  d.by === "lab" &&
  (d.option ?? null) === option &&
  (d.kind ?? null) === (meta?.decision_kind ?? null) &&
  (d.minutes ?? null) === (meta?.minutes ?? null);
const IDLE_AFTER_MS = 15 * 60_000;

export class HostLink {
  state: LinkState = { status: "opening", view: null, at: 0 };
  private room: { code: string; token: string } | null = null;
  private stopped = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  private onChange: (s: LinkState) => void;
  private store: Store;
  private now: () => number;
  private claim: (code: string) => Promise<boolean>;
  /** Number of the last publication. The relay ignores a lower one, so a message that arrives late never replaces a newer one. */
  private seq = 0;
  /** How long a pause of `ms` really lasts; tests pass a controlled clock. */
  private delay: (ms: number) => number;

  constructor(
    onChange: (s: LinkState) => void,
    store: Store = sessionStore,
    now = () => performance.now(),
    claim = claimRoom,
    delay = (ms: number) => ms,
  ) {
    this.onChange = onChange;
    this.store = store;
    this.now = now;
    this.claim = claim;
    this.delay = delay;
  }

  private emit(status: LinkStatus, view = this.state.view) {
    if (this.stopped.signal.aborted) return;
    this.state = { status, view, at: view === this.state.view ? this.state.at : this.now() };
    this.onChange(this.state);
  }

  /** Newer view of the current room; older answers arriving late are dropped. */
  private accept(view: HostView): HostView | undefined {
    const old = this.state.view;
    if (view.closed) {
      this.gone();
      return undefined;
    }
    if (old && old.code === view.code && view.v < old.v) return old;
    this.emit("open", view);
    return view;
  }

  /** The relay closed the unused room: the lab answers on its own until somebody asks for a new code. */
  private sleepNow() {
    this.room = null;
    this.store.set(null);
    this.emit("idle");
  }

  private gone() {
    this.room = null;
    this.store.set(null);
    this.emit("lost");
  }

  private async pause(ms: number) {
    const signal = this.stopped.signal;
    await new Promise<void>((done) => {
      const t = setTimeout(end, this.delay(ms));
      function end() {
        clearTimeout(t);
        signal.removeEventListener("abort", end);
        done();
      }
      signal.addEventListener("abort", end);
    });
  }

  private request<T>(path: string, o: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {}) {
    const { code, token } = this.room!;
    return call<T>(`rooms/${code}/${path}`, { ...o, headers: { "X-Live-Host": token, ...LAB }, signal: this.stopped.signal });
  }

  /** Resume this tab's room, or open a new one, then follow it until stopped. */
  async start() {
    this.room = this.store.get();
    if (this.room && !(await this.claim(this.room.code))) this.room = null;
    try {
      if (this.room) {
        try {
          const view = await this.request<HostView>("host?hold=0");
          // The page before this reload may still have a message on its way: start well above its numbers.
          this.seq = (view.seq ?? 0) + 1000;
          this.accept(view);
        } catch (e) {
          if (!(e instanceof LiveError) || (e.status !== 404 && e.status !== 403)) throw e;
          this.room = null;
        }
      }
      if (!this.room) {
        const made = await call<HostView & { host_token: string }>("rooms", { method: "POST", headers: LAB, signal: this.stopped.signal });
        this.room = { code: made.code, token: made.host_token };
        this.store.set(this.room);
        void this.claim(made.code);
        this.accept(made);
      }
    } catch {
      return this.emit("unavailable");
    }
    await this.follow();
  }

  private async follow() {
    let failures = 0;
    let quietSince = this.now();
    while (this.room && !this.stopped.signal.aborted) {
      const { view } = this.state;
      const used = !!view?.joined;
      if (used) quietSince = this.now();
      const idle = !used && this.now() - quietSince > IDLE_AFTER_MS;
      try {
        if (idle) {
          // Ask the relay to close the room only if still nobody joined. Until it says so, the relay keeps
          // deciding: a phone may have joined since the last poll.
          const last = await this.request<HostView>("close?unused=1", { method: "POST" });
          failures = 0;
          if (last.closed) return this.sleepNow();
          this.accept(last);
          continue;
        }
        const next = await this.request<HostView>(used ? `host?since=${view!.v}` : "host?hold=0", { timeoutMs: 30_000 });
        failures = 0;
        this.accept(next);
        await this.pause(used ? (next.poll_after_ms ?? 0) || 50 : SHORT_POLL_MS);
      } catch (e) {
        if (this.stopped.signal.aborted) return;
        if (e instanceof LiveError && (e.status === 404 || e.status === 403)) return idle ? this.sleepNow() : this.gone();
        failures++;
        if (failures > 1) this.emit("reconnecting");
        await this.pause(Math.max(backoffMs(failures), e instanceof LiveError ? e.retryAfterMs : 0));
      }
    }
  }

  /** Send in order; retry while the connection is down, give up when the room is gone. */
  private send(path: string, body: unknown): Promise<HostView | undefined> {
    return this.sendFor(path, body).then((r) => r.view);
  }
  /** As `send`, and says whether the relay took the message (`sent`) or it may help to send it again later (`again`). */
  private sendFor(path: string, body: unknown): Promise<{ view?: HostView; sent: boolean; again: boolean }> {
    const job = this.queue.then(async () => {
      for (let tries = 1; this.room && !this.stopped.signal.aborted; tries++) {
        try {
          return { view: this.accept(await this.request<HostView>(path, { method: "POST", body })), sent: true, again: false };
        } catch (e) {
          const status = e instanceof LiveError ? e.status : 0;
          if (status === 404 || status === 403) {
            this.gone();
            return { sent: false, again: false };
          }
          // 409: the round moved on, so the message no longer matters.
          if (status >= 400 && status < 500 && status !== 429) return { sent: false, again: false };
          if (tries >= 5) return { sent: false, again: true };
          await this.pause(backoffMs(tries));
        }
      }
      return { sent: false, again: false };
    });
    this.queue = job.then(() => undefined);
    return job;
  }

  /**
   * Publish, and keep trying while the relay is down and `current()` says this is still what
   * the lab shows. Resolves true only once the relay took it, so the caller never counts a lost
   * message as published. Sending it again is safe: the relay keeps the round of the same run.
   */
  async publish(message: PublishBody, current: () => boolean = () => true): Promise<boolean> {
    // One number per message, the same on every retry.
    const body = { ...message, seq: ++this.seq };
    for (let round = 0; ; round++) {
      const r = await this.sendFor("publish", body);
      if (r.sent) return true;
      if (!r.again || !this.room || this.stopped.signal.aborted || !current()) return false;
      await this.pause(Math.min(10_000, 1000 * 2 ** round));
      if (!this.room || this.stopped.signal.aborted || !current()) return false;
    }
  }
  settle(advisoryId: string, option: string | null, meta?: SettleMeta) {
    return this.send("settle", { advisory_id: advisoryId, option, ...meta });
  }
  /**
   * Settle on the relay before the lab changes anything. "ours": the relay took this very answer.
   * "theirs": a phone, a vote or an earlier answer from this screen got there first; the caller
   * applies that one from the relay's own content. "unknown": no answer came back, so nobody knows yet.
   */
  async settleFirst(advisoryId: string, option: string | null, meta?: SettleMeta): Promise<Settled> {
    const view = await this.settle(advisoryId, option, meta);
    const d = view?.round?.id === advisoryId ? view.round.decision : null;
    return !d ? "unknown" : sameAnswer(d, option, meta) ? "ours" : "theirs";
  }
  readText(
    advisoryId: string,
    label: string,
    understood: boolean,
    meta: {
      summary?: Words;
      decision_kind?: "accept" | "modify" | "reject" | "overtime";
      minutes?: number;
      start_clock?: string;
      reason?: "cannot_wait";
      note?: Words;
      offer?: { label: Words; text: Words };
      rev: number;
    },
  ) {
    return this.send("read", { advisory_id: advisoryId, label, understood, ...meta });
  }

  /** Forget the room so the next link opens a new code. Phones see it close. */
  async close() {
    this.stop();
    await this.retire();
  }

  private async retire() {
    const { room } = this;
    this.room = null;
    this.store.set(null);
    // The phones must hear that this room is over, so a lost message is sent again for a while.
    for (let tries = 1; room && tries <= 6; tries++) {
      try {
        await call(`rooms/${room.code}/close`, { method: "POST", headers: { "X-Live-Host": room.token, ...LAB } });
        return;
      } catch (e) {
        if (e instanceof LiveError && e.status >= 400 && e.status < 500 && e.status !== 429) return;
        await new Promise((done) => setTimeout(done, this.delay(backoffMs(tries))));
      }
    }
  }

  stop() {
    this.stopped.abort();
  }
}
