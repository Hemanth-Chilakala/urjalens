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
import { LiveError, backoffMs, call, type HostView, type LiveAdvisory, type LiveOutcome, type LivePhase, type Mode, type Words } from "./protocol.ts";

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
  clear?: boolean;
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

const SHORT_POLL_MS = 2500;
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

  constructor(onChange: (s: LinkState) => void, store: Store = sessionStore, now = () => performance.now(), claim = claimRoom) {
    this.onChange = onChange;
    this.store = store;
    this.now = now;
    this.claim = claim;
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

  private gone() {
    this.room = null;
    this.store.set(null);
    this.emit("lost");
  }

  private async pause(ms: number) {
    const signal = this.stopped.signal;
    await new Promise<void>((done) => {
      const t = setTimeout(end, ms);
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
    return call<T>(`rooms/${code}/${path}`, { ...o, headers: { "X-Live-Host": token }, signal: this.stopped.signal });
  }

  /** Resume this tab's room, or open a new one, then follow it until stopped. */
  async start() {
    this.room = this.store.get();
    if (this.room && !(await this.claim(this.room.code))) this.room = null;
    try {
      if (this.room) {
        try {
          this.accept(await this.request<HostView>("host?hold=0"));
        } catch (e) {
          if (!(e instanceof LiveError) || (e.status !== 404 && e.status !== 403)) throw e;
          this.room = null;
        }
      }
      if (!this.room) {
        const made = await call<HostView & { host_token: string }>("rooms", { method: "POST", signal: this.stopped.signal });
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
      else if (this.now() - quietSince > IDLE_AFTER_MS) return this.emit("idle");
      try {
        const next = await this.request<HostView>(used ? `host?since=${view!.v}` : "host?hold=0", { timeoutMs: 30_000 });
        failures = 0;
        this.accept(next);
        await this.pause(used ? (next.poll_after_ms ?? 0) || 50 : SHORT_POLL_MS);
      } catch (e) {
        if (this.stopped.signal.aborted) return;
        if (e instanceof LiveError && (e.status === 404 || e.status === 403)) return this.gone();
        failures++;
        if (failures > 1) this.emit("reconnecting");
        await this.pause(Math.max(backoffMs(failures), e instanceof LiveError ? e.retryAfterMs : 0));
      }
    }
  }

  /** Send in order; retry while the connection is down, give up when the room is gone. */
  private send(path: string, body: unknown): Promise<HostView | undefined> {
    const job = this.queue.then(async () => {
      for (let tries = 1; this.room && !this.stopped.signal.aborted; tries++) {
        try {
          return this.accept(await this.request<HostView>(path, { method: "POST", body }));
        } catch (e) {
          const status = e instanceof LiveError ? e.status : 0;
          if (status === 404 || status === 403) {
            this.gone();
            return undefined;
          }
          // 409: the round moved on, so the message no longer matters.
          if ((status >= 400 && status < 500 && status !== 429) || tries >= 5) return undefined;
          await this.pause(backoffMs(tries));
        }
      }
      return undefined;
    });
    this.queue = job;
    return job;
  }

  publish(body: PublishBody) {
    return this.send("publish", body);
  }
  settle(
    advisoryId: string,
    option: string | null,
    meta?: { summary?: Words; decision_kind?: "accept" | "modify" | "reject" | "overtime" | "noreply"; minutes?: number; start_clock?: string },
  ) {
    return this.send("settle", { advisory_id: advisoryId, option, ...meta });
  }
  /**
   * Settle on the relay before the lab changes anything. "ours": the relay took this answer.
   * "theirs": a phone or a vote got there first. "unknown": no answer came back, so nobody knows yet.
   */
  async settleFirst(advisoryId: string, option: string | null, meta?: Parameters<HostLink["settle"]>[2]): Promise<Settled> {
    const view = await this.settle(advisoryId, option, meta);
    const d = view?.round?.id === advisoryId ? view.round.decision : null;
    return !d ? "unknown" : d.by === "lab" ? "ours" : "theirs";
  }
  readText(
    advisoryId: string,
    label: string,
    understood: boolean,
    meta?: {
      summary?: Words;
      decision_kind?: "accept" | "modify" | "reject" | "overtime";
      minutes?: number;
      start_clock?: string;
      note?: Words;
      offer?: { label: Words; text: Words };
      rev?: number;
    },
  ) {
    return this.send("read", { advisory_id: advisoryId, label, understood, ...meta });
  }

  /** Forget the room so the next link opens a new code. Phones see it close. */
  async close() {
    const { room } = this;
    this.store.set(null);
    this.stop();
    if (room)
      await call(`rooms/${room.code}/close`, { method: "POST", headers: { "X-Live-Host": room.token } }).catch(() => undefined);
  }

  stop() {
    this.stopped.abort();
  }
}
