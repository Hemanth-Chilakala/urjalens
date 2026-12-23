/** Tells a reloaded tab from a copied one.
 *
 * "Duplicate tab" and window.open copy sessionStorage, so the copy would carry
 * the first tab's demo session. Each tab therefore holds a Web Lock named after
 * its session while it is open. A reload finds the lock free. A copy finds it
 * taken, because the first tab is still there, and asks for its own session.
 *
 * Without Web Locks (blocked storage, a very old browser, plain http) nothing is
 * claimed and the stored session is kept, as before. */
export interface Locks {
  request(
    name: string,
    options: { signal: AbortSignal },
    held: () => Promise<void>,
  ): Promise<unknown>;
}
type Page = Pick<EventTarget, "addEventListener">;

/** A reload can start before the old page has let go. Only a copy waits this long. */
const WAIT_MS = 500;

function browserLocks(): Locks | null {
  try {
    return typeof navigator !== "undefined" && navigator.locks
      ? (navigator.locks as unknown as Locks)
      : null;
  } catch {
    return null;
  }
}

export class TabClaim {
  /** Another tab took the claim while this page sat in the back/forward cache. */
  onLost: () => void = () => {};
  private id: string | null = null;
  private letGo: (() => void) | null = null;
  private locks: Locks | null;
  private waitMs: number;

  constructor(
    locks: Locks | null = browserLocks(),
    page: Page | null = typeof window === "undefined" ? null : window,
    waitMs = WAIT_MS,
  ) {
    this.locks = locks;
    this.waitMs = waitMs;
    // Let go as the page is left, so the next page in this tab can claim at once.
    page?.addEventListener("pagehide", () => this.release());
    page?.addEventListener("pageshow", (e) => {
      const id = this.id;
      if (!(e as PageTransitionEvent).persisted || !id || this.letGo) return;
      void this.take(id).then((mine) => {
        if (!mine && this.id === id) this.onLost();
      });
    });
  }

  private release() {
    this.letGo?.();
    this.letGo = null;
  }

  /** True when this tab may use `id`; false when another open tab is using it. */
  take(id: string): Promise<boolean> {
    if (this.id === id && this.letGo) return Promise.resolve(true);
    this.release();
    this.id = id;
    const locks = this.locks;
    if (!locks) return Promise.resolve(true);
    return new Promise((resolve) => {
      const wait = new AbortController();
      const timer = setTimeout(() => wait.abort(), this.waitMs);
      const held = () =>
        new Promise<void>((done) => {
          clearTimeout(timer);
          if (this.id === id) this.letGo = done;
          else done(); // a newer session replaced this one meanwhile
          resolve(true);
        });
      const failed = () => {
        clearTimeout(timer);
        // Refused outright (blocked storage): nothing to compare with, so carry on.
        resolve(!wait.signal.aborted);
      };
      try {
        locks.request(`urjalens-tab:${id}`, { signal: wait.signal }, held).catch(failed);
      } catch {
        failed();
      }
    });
  }
}
