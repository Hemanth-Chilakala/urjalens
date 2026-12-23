// Tab sessions in a real browser: a reload keeps the demo session, a copied tab gets its own.
//   BASE_URL=http://127.0.0.1:7860 node scripts/check-tabs.mjs
import { chromium, expect } from "@playwright/test";
const base = process.env.BASE_URL || "http://127.0.0.1:7860";
const id = (page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem("urjalens-session") ?? "null")?.session_id ?? null);
/** The session a page settles on, taken from what its own requests carry. */
const settled = async (page, not = null) => {
  await expect.poll(() => id(page).then((v) => v !== null && v !== not), { timeout: 15000 }).toBe(true);
  return id(page);
};
const ready = (page) => page.locator("main h1").first().waitFor({ timeout: 45000 });
const ok = (text) => console.log("ok  " + text);

// Back/forward cache on, as in a normal browser (Playwright turns it off).
const browser = await chromium.launch({ ignoreDefaultArgs: ["--disable-back-forward-cache"] });
try {
  await Promise.all([
    (async () => {
      const context = await browser.newContext();
      const a = await context.newPage();
      await a.goto(base + "/");
      await ready(a);
      const first = await settled(a);
      for (let i = 0; i < 5; i++) {
        await a.reload();
        await ready(a);
        expect(await id(a)).toBe(first);
      }
      ok("five reloads keep the session");
      await a.goto(base + "/xray");
      await ready(a);
      expect(await id(a)).toBe(first);
      await a.goBack();
      await ready(a);
      await a.goForward();
      await ready(a);
      await a.waitForTimeout(800);
      expect(await id(a)).toBe(first);
      ok("full page load, back and forward keep the session");

      const [b] = await Promise.all([context.waitForEvent("page"), a.evaluate(() => void window.open(location.href, "_blank"))]);
      await ready(b);
      const second = await settled(b, first);
      expect(second).not.toBe(first);
      expect(await id(a)).toBe(first);
      await b.reload();
      await ready(b);
      await b.waitForTimeout(800);
      expect(await id(b)).toBe(second);
      await a.reload();
      await ready(a);
      await a.waitForTimeout(800);
      expect(await id(a)).toBe(first);
      ok("a copied tab gets its own session, and both survive a reload");

      // Requests really carry two different tokens.
      const token = async (page) => {
        const [r] = await Promise.all([page.waitForRequest((q) => q.url().includes("/api/") && !!q.headers()["x-urjalens-session"]), page.goto(base + "/actions")]);
        return r.headers()["x-urjalens-session"].split(".")[0];
      };
      expect(await token(a)).not.toBe(await token(b));
      ok("requests from the two tabs carry different sessions");
    })(),
    ...[
      ["blocked sessionStorage", () => Object.defineProperty(window, "sessionStorage", { get() { throw new DOMException("blocked", "SecurityError"); } })],
      ["refused Web Locks", () => { LockManager.prototype.request = () => Promise.reject(new DOMException("blocked", "SecurityError")); }],
      ["no Web Locks", () => Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined })],
    ].map(async ([name, breakIt]) => {
      const context = await browser.newContext();
      await context.addInitScript(breakIt);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      for (const go of [() => page.goto(base + "/actions"), () => page.reload()]) {
        const [answer] = await Promise.all([page.waitForResponse((r) => r.url().includes("/api/actions")), go()]);
        expect(answer.status()).toBe(200);
        await ready(page);
      }
      expect(errors).toEqual([]);
      ok(name + ": the app still loads and reloads");
    }),
  ]);
} finally {
  await browser.close();
}
