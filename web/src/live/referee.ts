/**
 * One decision per room, run and warning. While a room is open, even before any phone joined,
 * an answer given on the lab screen waits until the relay says who answered first. With no room
 * it applies at once. Plain class, so the order of events can be tested without React or a network.
 */
import type { Decision, HostView } from "./protocol.ts";

export type Settled = "ours" | "theirs" | "unknown";
type Round = NonNullable<HostView["round"]>;

interface Held {
  rid: string;
  epoch: number;
  apply: () => void;
  settle: () => Promise<Settled>;
  /** True when the relay's decision is this very answer. */
  mine: (d: Decision) => boolean;
  since: number;
}

export class Referee {
  /** Warnings whose decision the lab has applied. */
  readonly applied = new Set<string>();
  private held: Held | null = null;
  private settling = false;
  private epoch = 0;
  private onChange: () => void;
  private now: () => number;
  /** The id of the warning the lab is waiting on right now. */
  current: () => string | undefined = () => undefined;

  constructor(onChange: () => void = () => undefined, now = () => performance.now()) {
    this.onChange = onChange;
    this.now = now;
  }

  /** Reset, a new shift or a new code: nothing that was on its way may apply any more. */
  invalidate() {
    this.epoch++;
    this.held = null;
    this.settling = false;
    this.onChange();
  }

  /** A token for an async callback; `valid` says whether it may still apply anything for `rid`. */
  token() {
    return this.epoch;
  }
  valid(token: number, rid: string, roundId?: string) {
    return token === this.epoch && this.current() === rid && (roundId === undefined || roundId === rid) && !this.applied.has(rid);
  }

  /**
   * The lab screen answered. `remote`: a room is open, so a phone may be answering the same warning.
   * `mine` tells this answer apart from an earlier one this screen gave to the same warning.
   */
  decide(
    rid: string,
    apply: () => void,
    settle: () => Promise<Settled>,
    remote: boolean,
    open: boolean,
    mine: (d: Decision) => boolean = (d) => d.by === "lab",
  ) {
    if (this.applied.has(rid) || this.held?.rid === rid) return;
    if (!remote) {
      this.applied.add(rid);
      apply();
      if (open) void settle();
      return;
    }
    this.held = { rid, epoch: this.epoch, apply, settle, mine, since: this.now() };
    this.onChange();
    if (open) void this.ask();
  }

  /** This screen's answer to `rid` is waiting for the relay. */
  holding(rid: string) {
    return this.held?.rid === rid && this.held.epoch === this.epoch;
  }

  /** How long the lab's own answer has been waiting for the relay, or null. */
  waiting() {
    return this.held && this.held.epoch === this.epoch ? this.now() - this.held.since : null;
  }

  private async ask() {
    const h = this.held;
    if (!h || this.settling) return;
    this.settling = true;
    const got = await h.settle();
    this.settling = false;
    if (this.held !== h) return;
    if (got === "ours") this.finish(h);
    else if (got === "theirs") this.drop();
    // "unknown": nothing reached us. The next view of the room decides, or the person at the screen does.
  }

  /** Each new view of the room: the relay's winner settles a held answer, and a lost settle is sent again. */
  seen(round: Round | null | undefined, open: boolean) {
    const h = this.held;
    if (!h || !open) return;
    if (round?.id === h.rid && round.decision) {
      if (h.mine(round.decision)) this.finish(h);
      else this.drop();
    } else void this.ask();
  }

  /** The phones cannot be reached: the caller retires the room first, then the lab's answer applies here only. */
  goSolo(retire: () => void) {
    const h = this.held;
    if (!h) return;
    this.held = null;
    retire();
    this.invalidate();
    if (this.current() === h.rid) {
      this.applied.add(h.rid);
      h.apply();
    }
  }

  private finish(h: Held) {
    this.held = null;
    if (h.epoch === this.epoch && this.current() === h.rid && !this.applied.has(h.rid)) {
      this.applied.add(h.rid);
      h.apply();
    }
    this.onChange();
  }

  private drop() {
    this.held = null;
    this.onChange();
  }
}
