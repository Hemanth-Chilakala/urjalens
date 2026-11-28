// Full-page screenshots of every route at 1440x900 and 390x844.
// Run fixture-mode Vite first, then: node scripts/screenshots.mjs [outDir]
// Set SUNDAY=1 to freeze the page clock on a Sunday (non-production day).
import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
const executablePath =
  process.env.BROWSER_PATH ??
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
const out = process.argv[2] ?? "screenshots/polish";
const base = process.env.BASE_URL ?? "http://127.0.0.1:5173";
const routes = [
  "overview",
  "heats",
  "actions",
  "scheduler",
  "savings",
  "carbon",
  "decarbonise",
  "impact",
  "evidence",
];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const report = [];
for (const [w, h] of [
  [1440, 900],
  [390, 844],
]) {
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    reducedMotion: "reduce",
  });
  await context.addInitScript(() =>
    localStorage.setItem("urjalens-tour-seen", "1"),
  );
  const page = await context.newPage();
  if (process.env.SUNDAY)
    await page.clock.setFixedTime(new Date("2026-11-29T11:00:00+05:30"));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning")
      errors.push(`${m.type()}: ${m.text()}`);
  });
  for (const route of routes) {
    errors.length = 0;
    await page.goto(`${base}/${route === "overview" ? "" : route}`);
    await page.locator("h1").waitFor();
    await page.locator(".skeleton").first().waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    const m = await page.evaluate(() => {
      const kpis = [...document.querySelectorAll(".kpi")].map(
        (e) => e.getBoundingClientRect().bottom,
      );
      return {
        height: document.documentElement.scrollHeight,
        scrollWidth: document.documentElement.scrollWidth,
        kpiBottom: kpis.length ? Math.max(...kpis) : null,
      };
    });
    const suffix = process.env.SUNDAY ? "-sunday" : "";
    await page.screenshot({
      path: `${out}/${route}-${w}${suffix}.png`,
      fullPage: true,
    });
    report.push({ route, width: w, ...m, errors: [...errors] });
  }
  await context.close();
}
await browser.close();
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
