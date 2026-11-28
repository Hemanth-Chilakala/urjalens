import { chromium, expect } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const executablePath =
  process.env.BROWSER_PATH ??
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});
const page = await context.newPage();
const errors = [],
  warnings = [],
  checks = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
  if (m.type() === "warning") warnings.push(m.text());
});
const base = process.env.BASE_URL ?? "http://127.0.0.1:5173";
mkdirSync("screenshots", { recursive: true });
async function ready() {
  await page.locator("h1").waitFor();
  await expect(page.locator(".skeleton")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
}
for (const route of [
  "overview",
  "heats",
  "actions",
  "scheduler",
  "savings",
  "carbon",
  "decarbonise",
  "impact",
  "evidence",
]) {
  await page.goto(`${base}/${route === "overview" ? "" : route}`);
  await ready();
  const layout = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    charts: document.querySelectorAll(".recharts-surface").length,
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(1440);
  await page.screenshot({ path: `screenshots/${route}-1440x900.png` });
  await page.screenshot({
    path: `screenshots/${route}-desktop-full.png`,
    fullPage: true,
  });
  checks.push({ route, ...layout });
}
await page.goto(`${base}/carbon`);
await ready();
const [download] = await Promise.all([
  page.waitForEvent("download"),
  page.getByRole("link", { name: "Download PDF" }).click(),
]);
await download.saveAs("screenshots/development-passport.pdf");
expect(
  readFileSync("screenshots/development-passport.pdf", "utf8").startsWith(
    "%PDF-1.4",
  ),
).toBe(true);
checks.push({ interaction: "Explicit development PDF download", passed: true });
await page.goto(`${base}/actions`);
await ready();
await page
  .locator(".action-controls select")
  .first()
  .selectOption("maintenance");
await expect(page.locator(".action-status").first()).toHaveText("Assigned");
await page.getByRole("button", { name: "View evidence" }).first().click();
await expect(
  page.locator(".evidence-window .recharts-surface").first(),
).toBeVisible();
await page.getByRole("button", { name: "Mark done" }).first().click();
await expect(page.locator(".action-list > li")).toHaveCount(2);
checks.push({ interaction: "Assign, evidence query, mark done", passed: true });
await page.goto(`${base}/heats`);
await ready();
await page.getByRole("button", { name: "SEC", exact: true }).click();
await page.locator(".table-link").first().click();
await expect(page.getByRole("dialog")).toBeVisible();
await expect(
  page.locator(".detail-drawer .recharts-surface").first(),
).toBeVisible();
await page.screenshot({ path: "screenshots/heat-drilldown-1440x900.png" });
await page.getByRole("button", { name: "Close drawer" }).click();
checks.push({ interaction: "Heat sort and phase trace drawer", passed: true });
const heatRows = page.locator(".clickable-row");
await expect(heatRows).toHaveCount(25);
await expect(page.locator(".table-footer")).toContainText(/Showing 25 of \d+/);
await page.getByRole("button", { name: /^Show \d+ more$/ }).click();
expect(await heatRows.count()).toBeGreaterThan(25);
checks.push({
  interaction: "Heats table paging (25 rows + show more)",
  passed: true,
});
await page.goto(`${base}/evidence`);
await ready();
const register = page.locator(".card", { hasText: "Assumptions register" });
await expect(register.locator("tbody tr")).toHaveCount(12);
await page.getByLabel("Search assumptions").fill("solar");
await expect(register.locator(".table-footer")).toContainText("match");
const matches = await register.locator("tbody tr").count();
expect(matches).toBeGreaterThan(0);
await page.getByLabel("Search assumptions").fill("");
await register
  .getByRole("button", { name: /^Show all \d+ assumptions$/ })
  .click();
expect(await register.locator("tbody tr").count()).toBeGreaterThan(12);
checks.push({
  interaction: "Assumptions collapsed to 12, search across all, show all",
  passed: true,
});
await page.goto(`${base}/scheduler`);
await ready();
await page.locator("#n_heats").focus();
await page.keyboard.press("ArrowRight");
await expect(page.locator(".range-controls label").first()).toContainText(
  "13 heats",
);
await page.waitForTimeout(900);
await expect(
  page.locator(".gantt").getByText("H13", { exact: true }).first(),
).toBeVisible();
await page
  .getByRole("button", { name: "Send plan to supervisor on WhatsApp" })
  .click();
await expect(
  page.getByRole("dialog", { name: "UrjaLens WhatsApp assistant" }),
).toBeVisible();
await expect(page.locator(".message").last()).toContainText(
  "Supervisor approval",
);
await page.getByRole("button", { name: "Close WhatsApp panel" }).click();
checks.push({
  interaction: "Debounced schedule solve and plan message",
  passed: true,
});
await page.goto(`${base}/decarbonise`);
await ready();
await page.locator("#solar-size").focus();
await page.keyboard.press("ArrowRight");
await expect(page.locator(".solar-selector")).toContainText("400");
await page.waitForTimeout(900);
await expect(page.locator(".solar-selector")).toContainText("6,00,000");
checks.push({ interaction: "Solar POST recalculation", passed: true });
await page.goto(`${base}/`);
await ready();
await page.getByRole("button", { name: /Guided tour/ }).click();
for (let i = 0; i < 6; i++) {
  await page.getByRole("button", { name: "Next screen" }).click();
  await page.waitForTimeout(250);
}
await expect(page).toHaveURL(/evidence/);
await page.getByRole("button", { name: "Finish tour" }).click();
expect(
  await page.evaluate(() => localStorage.getItem("urjalens-tour-seen")),
).toBe("1");
checks.push({
  interaction: "Seven-screen guided tour and remembered dismissal",
  passed: true,
});
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${base}/`);
await ready();
expect(
  await page.evaluate(() => document.documentElement.scrollWidth),
).toBeLessThanOrEqual(390);
await page.screenshot({ path: "screenshots/overview-390x844.png" });
await page.screenshot({
  path: "screenshots/overview-mobile-full.png",
  fullPage: true,
});
await page.getByRole("button", { name: "Open WhatsApp panel" }).click();
await expect(page.locator(".message").first()).toBeVisible();
await page.waitForTimeout(250);
await page.screenshot({ path: "screenshots/whatsapp-390x844.png" });
await page.locator("#bot-language").selectOption("ta");
await page
  .getByRole("button", { name: "Tomorrow’s plan", exact: true })
  .last()
  .click();
await expect(page.locator(".message").last()).toContainText("திட்டம் தயார்");
await page.locator("#bot-message").fill("H 7 SG 1.45");
await page.getByRole("button", { name: "Send message", exact: true }).click();
await expect(page.locator(".message").last()).toContainText("logged");
await page.getByRole("button", { name: "Close WhatsApp panel" }).click();
await page.getByRole("button", { name: "Toggle navigation" }).click();
await page.getByRole("link", { name: "Evidence", exact: true }).click();
await ready();
checks.push({
  interaction:
    "Mobile navigation, WhatsApp language, quick replies and heat log",
  passed: true,
});
for (const route of [
  "heats",
  "actions",
  "scheduler",
  "savings",
  "carbon",
  "decarbonise",
  "impact",
  "evidence",
]) {
  await page.goto(`${base}/${route}`);
  await ready();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `screenshots/${route}-390x844.png` });
}
checks.push({
  interaction: "All nine routes checked at phone width with no page overflow",
  passed: true,
});
writeFileSync(
  "screenshots/verification.json",
  JSON.stringify({ checks, errors, warnings }, null, 2),
);
console.log(JSON.stringify({ checks, errors, warnings }, null, 2));
await browser.close();
if (errors.length || warnings.length) process.exitCode = 1;
