import assert from "node:assert/strict";
import test from "node:test";
import { TabClaim, type Locks } from "../src/api/tab.ts";

/** One browser's locks, shared by its tabs: one holder at a time, then a queue. */
class Browser implements Locks {
  held = new Map<string, Promise<void>>();
  request(name: string, { signal }: { signal: AbortSignal }, cb: () => Promise<void>) {
    return new Promise<void>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("timeout", "AbortError")));
      const tryNow = () => {
        if (signal.aborted) return;
        const busy = this.held.get(name);
        if (busy) return void busy.then(tryNow);
        const run = cb().then(() => {
          this.held.delete(name);
          resolve();
        });
        this.held.set(name, run);
      };
      queueMicrotask(tryNow);
    });
  }
}
const open = (locks: Locks | null) => {
  const page = new EventTarget();
  return { page, claim: new TabClaim(locks, page, 30) };
};
const show = () => Object.assign(new Event("pageshow"), { persisted: true });
const settle = () => new Promise((r) => setTimeout(r, 60));

test("a copied tab is told the session is taken; the first tab keeps it", async () => {
  const browser = new Browser();
  const a = open(browser), b = open(browser);
  assert.equal(await a.claim.take("s1"), true);
  assert.equal(await b.claim.take("s1"), false);
  assert.equal(await b.claim.take("s2"), true);
  assert.equal(await a.claim.take("s1"), true);
});

test("a reload keeps the session, even when the old page lets go late", async () => {
  const browser = new Browser();
  const before = open(browser), after = open(browser);
  await before.claim.take("s1");
  const mine = after.claim.take("s1");
  setTimeout(() => before.page.dispatchEvent(new Event("pagehide")), 10);
  assert.equal(await mine, true);
});

test("back/forward: the page takes its session back, or is told it lost it", async () => {
  const browser = new Browser();
  const a = open(browser);
  let lost = 0;
  a.claim.onLost = () => lost++;
  await a.claim.take("s1");
  a.page.dispatchEvent(new Event("pagehide"));
  await settle();
  a.page.dispatchEvent(show());
  await settle();
  assert.equal(lost, 0);
  assert.equal(await open(browser).claim.take("s1"), false);

  a.page.dispatchEvent(new Event("pagehide"));
  await settle();
  assert.equal(await open(browser).claim.take("s1"), true);
  a.page.dispatchEvent(show());
  await settle();
  assert.equal(lost, 1);
});

test("a renewed session frees the old one", async () => {
  const browser = new Browser();
  const a = open(browser);
  await a.claim.take("s1");
  await a.claim.take("s2");
  assert.equal(await open(browser).claim.take("s1"), true);
  assert.equal(await open(browser).claim.take("s2"), false);
});

test("no Web Locks, or locks refused: the stored session is kept without waiting", async () => {
  assert.equal(await open(null).claim.take("s1"), true);
  const rejects: Locks = { request: () => Promise.reject(new DOMException("no", "SecurityError")) };
  assert.equal(await open(rejects).claim.take("s1"), true);
  const throws: Locks = { request: () => { throw new Error("blocked"); } };
  assert.equal(await open(throws).claim.take("s1"), true);
});
