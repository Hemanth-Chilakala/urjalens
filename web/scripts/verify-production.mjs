import { chromium, expect } from "@playwright/test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fixtureRequest } from "../src/api/fixtures/index.ts";
const executablePath =
  process.env.BROWSER_PATH ??
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
const browser = await chromium.launch({ headless: true, executablePath });
const page = await browser.newPage();
let fail = true;
const requests = [];
const sessionHeaders = new Set();
await page.route("**/api/**", async (route) => {
  const url = new URL(route.request().url());
  requests.push(url.pathname);
  if (url.pathname === "/api/demo/session") {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        token: "demo-0123456789abcdef01234567.0123456789abcdef0123456789abcdef",
        session_id: "demo-0123456789abcdef01234567",
        header: "X-UrjaLens-Session",
      }),
    });
    return;
  }
  sessionHeaders.add(route.request().headers()["x-urjalens-session"] ?? "missing");
  if (url.pathname === "/api/overview" && fail) {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"detail":"Plant API temporarily unavailable"}',
    });
    return;
  }
  const body = route.request().postDataJSON() ?? undefined;
  const data = await fixtureRequest(
    url.pathname.slice(4) + url.search,
    body,
    "demo-0123456789abcdef01234567",
  );
  if (url.pathname === "/api/overview") {
    data.kpis[0].value = null;
    data.kpis[0].display = "NaN";
  }
  await route.fulfill({
    contentType: "application/json",
    body: JSON.stringify(data),
  });
});
await page.goto(process.env.PRODUCTION_URL ?? "http://127.0.0.1:4173");
await expect(
  page.getByRole("heading", { name: "We couldn’t load this data" }),
).toBeVisible();
await expect(page.locator(".error-card")).toContainText("503");
await expect(page.locator(".fixture-badge")).toHaveCount(0);
fail = false;
await page.getByRole("button", { name: "Try again" }).click();
await expect(
  page.getByRole("heading", { name: "Overview", level: 1 }),
).toBeVisible();
await expect(page.locator(".kpi-value").first()).toContainText("—");
expect(requests).toContain("/api/overview");
expect(requests).toContain("/api/plant");
// P3: every request carries the one server-issued session token.
expect(sessionHeaders.size).toBe(1);
expect([...sessionHeaders][0]).toMatch(/^demo-[0-9a-f]{24}\.[0-9a-f]{32}$/);
const bundles = readdirSync("dist/assets")
  .filter((f) => f.endsWith(".js") || f.endsWith(".css"))
  .map((file) => {
    const content = readFileSync(`dist/assets/${file}`);
    return { file, bytes: content.length, gzip: gzipSync(content).length };
  });
expect(bundles.some((b) => b.file.startsWith("pdf-"))).toBe(false);
for (const b of bundles.filter((b) => b.file.endsWith(".js"))) {
  expect(readFileSync(`dist/assets/${b.file}`, "utf8")).not.toContain(
    "No development fixture",
  );
}
const result = {
  passed: true,
  checks: [
    "Default build calls relative /api URLs",
    "No fixture badge or fixture modules in default build",
    "503 error details and retry",
    "Null KPI renders em dash",
    "Every request sends one server-issued X-UrjaLens-Session token",
  ],
  requests,
  session_header: [...sessionHeaders][0],
  bundles,
};
writeFileSync(
  "screenshots/production-verification.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
await browser.close();
