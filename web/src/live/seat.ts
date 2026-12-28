/**
 * A phone's place in one room. Every join and every end of a room starts a new seat, and a
 * request belongs to the seat it was sent from: once the seat is gone, its late success, its
 * error and its retry change nothing, and it is never sent again to another room.
 * Plain code without the page, so the order of events can be tested with a controlled network.
 */
import { LiveError, backoffMs, call, sleep, type PhoneView } from "./protocol.ts";

export class Seats {
  private n = 0;
  private ctl: AbortController | null = null;

  /** A new seat: whatever the previous one still had on its way is dropped. */
  next() {
    this.n++;
    this.ctl?.abort();
    this.ctl = new AbortController();
    const n = this.n;
    const { signal } = this.ctl;
    return { signal, stale: () => n !== this.n || signal.aborted };
  }
}
export type Ticket = ReturnType<Seats["next"]>;

/** A view of another room never replaces the one shown; versions only compare within one room. */
export function takesView(code: string, shown: PhoneView | null, v: PhoneView) {
  if (v.code !== code) return false;
  return !(shown && shown.code === v.code && v.v < shown.v);
}

export type Sent = { ok: true; view: PhoneView } | { ok: false; error: "taken" | "failed" | "stale" };

/**
 * Send one reply from `ticket`'s seat, with that seat's room code and phone token, retrying a lost
 * connection a few times. Safe to repeat: the relay keeps one reply per phone and warning.
 */
export async function sendReply(
  ticket: Ticket,
  room: { code: string; token: string },
  body: { advisory_id: string; option?: string; text?: string },
  wait: (ms: number) => Promise<void> = sleep,
): Promise<Sent> {
  for (let tries = 1; ; tries++) {
    if (ticket.stale()) return { ok: false, error: "stale" };
    try {
      const view = await call<PhoneView>(`rooms/${room.code}/reply`, {
        method: "POST",
        headers: { "X-Live-Phone": room.token },
        body,
        timeoutMs: 8000,
        signal: ticket.signal,
      });
      return ticket.stale() ? { ok: false, error: "stale" } : { ok: true, view };
    } catch (e) {
      if (ticket.stale()) return { ok: false, error: "stale" };
      const status = e instanceof LiveError ? e.status : 0;
      // 409: somebody was faster. The next poll shows who.
      if (status === 409) return { ok: false, error: "taken" };
      if ((status === 0 || status >= 500 || status === 429) && tries < 4) {
        await wait(backoffMs(tries));
        continue;
      }
      return { ok: false, error: "failed" };
    }
  }
}
