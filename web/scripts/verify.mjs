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
await expect(page.locator(".demo-badge")).toHaveText(
  "Demo plant · simulated data",
);
await page.getByLabel("Product").selectOption("grey_fitting");
await expect(page.locator("#carbon-passport")).toContainText("Grey-iron pipe fitting");
await expect(page.locator("#carbon-passport")).toContainText("CN 7307 11 90 · classification to be confirmed by a customs broker");
await expect(page.locator(".unverified-banner")).toContainText("Simulated · unverified");
checks.push({ interaction: "Header demo badge, carbon product selector, unverified banner", passed: true });
await page.goto(`${base}/actions`);
await ready();
const inbox = page.locator("#action-inbox .action-list > li");
const before = await inbox.count();
await expect(inbox.first()).toContainText("Risk");
await expect(inbox.first().getByRole("button", { name: "Noted" })).toBeVisible();
await expect(inbox.first().getByRole("button", { name: "Mark done" })).toHaveCount(0);
await expect(page.locator("#action-inbox")).toContainText(/\d+ times · /);
await expect(page.locator(".metric", { hasText: "Demand-charge risk" })).toBeVisible();
// Wait for the stored assignment before opening evidence. The optimistic
// "Assigned" label can appear ahead of the server response and inbox refresh.
const assignment = page.waitForResponse(r =>
  r.request().method() === "POST" && r.url().includes("/api/actions/"));
await page
  .locator(".action-controls select")
  .first()
  .selectOption("maintenance");
expect((await assignment).ok()).toBeTruthy();
await expect(page.locator(".action-controls select").first()).toBeEnabled();
await expect(page.locator(".action-status").first()).toHaveText("Assigned");
await page.getByRole("button", { name: "View evidence" }).first().click();
await expect(
  page.locator(".evidence-window .recharts-surface").first(),
).toBeVisible({ timeout: 15000 });
await page.getByRole("button", { name: "Mark done" }).first().click();
await expect(inbox).toHaveCount(before - 1);
checks.push({
  interaction: "Risk card (chip, Noted), occurrences, assign, evidence query, mark done",
  passed: true,
});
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
const sendPlan = page.getByRole("button", {
  name: "Send to supervisor (simulator)",
});
await expect(sendPlan).toBeEnabled();
// Figures come from the API, so a corrected model does not need a new script.
const api = async (path) => {
  const r = await page.request.get(`${base}/api/${path}`);
  expect(r.ok()).toBeTruthy();
  return r.json();
};
const standard = await api("schedule/tomorrow");
const cycleMinutes = standard.heat_cycle.minutes;
await expect(page.locator(".cycle-note")).toContainText(`to ${cycleMinutes} min`);
await page.locator("#n_heats").focus();
await page.keyboard.press("ArrowRight");
await expect(page.locator(".range-controls label").first()).toContainText(
  "13 heats",
);
// The displayed solve is stale until the re-solve lands: sending is blocked.
await expect(sendPlan).toBeDisabled();
await expect(page.locator(".infeasible-box")).toContainText("No feasible plan for 13 heats");
await expect(sendPlan).toBeDisabled();
// The advice names the limit that binds, not one that cannot help.
const shiftMinutes = 16 * 60;
expect(13 * cycleMinutes).toBeGreaterThan(shiftMinutes);
await expect(page.locator(".infeasible-box")).toContainText(
  `fits at most ${Math.floor(shiftMinutes / cycleMinutes)} heats of ${cycleMinutes} minutes`,
);
await expect(page.locator(".infeasible-box")).toContainText("Move a heat to another shift");
await expect(page.locator(".infeasible-box")).not.toContainText(/contract demand/i);
for (let i = 0; i < 3; ++i) await page.locator("#n_heats").press("ArrowLeft");
await expect(page.locator(".range-controls label").first()).toContainText("10 heats");
await expect(sendPlan).toBeEnabled();
await expect(
  page.locator(".gantt").getByText("H10", { exact: true }).first(),
).toBeVisible();
await expect(page.locator(".supply-note")).toContainText("matched to 10 heats");
await sendPlan.click();
await expect(
  page.getByRole("dialog", { name: "UrjaLens WhatsApp assistant" }),
).toBeVisible();
await expect(page.locator(".message").last()).toContainText("Heat starts (10)");
await expect(page.locator(".message").last()).toContainText(
  "Custom plan sent from the Scheduler",
);
await expect(page.locator(".message").last().getByRole("button", {name: "Approve",exact:true})).toBeEnabled();
await page.getByRole("button", { name: "Close WhatsApp panel" }).click();
checks.push({
  interaction:
    "Sending blocked during solve and on infeasible 13 heats. Sends the displayed 10-heat plan.",
  passed: true,
});
await page.goto(`${base}/decarbonise`);
await ready();
await expect(page.locator(".solar-selector")).toContainText(
  "best tested size at the assumed roof limit",
);
await page.locator("#solar-size").focus();
const solarBefore = await page.locator(".solar-selector").innerText();
const solarPost = page.waitForResponse(
  (r) => r.request().method() === "POST" && r.url().includes("/api/renewables"),
);
await page.keyboard.press("ArrowLeft");
await expect(page.locator(".solar-selector")).toContainText("300");
const solar = await (await solarPost).json();
expect(solar.selected.saving_rs_yr).toBeGreaterThan(0);
const solarLakh = `₹${(solar.selected.saving_rs_yr / 1e5).toFixed(1)} lakh`;
expect(solarBefore).not.toContain(solarLakh);
await expect(page.locator(".solar-selector")).toContainText(solarLakh);
checks.push({ interaction: "Solar POST recalculation", passed: true });
await page.goto(`${base}/`);
await ready();
// The opening page repeats the API's figures, never its own.
const today = await api("overview");
const pair = today.sec_comparison?.primary;
const sec = pair ?? today.kpis.find((k) => k.id === "sec");
const impact = await api("impact");
const whole = (v) => Math.round(v).toLocaleString("en-IN");
const proofs = page.locator(".proofs");
await expect(proofs).toContainText(whole(sec.value));
await expect(proofs).toContainText(
  `₹${(impact.monte_carlo.bill_saved_rs.p50 / 1e5).toFixed(1)} lakh`,
);
await expect(proofs).toContainText(impact.monte_carlo.payback_months_all_capex.p50.toFixed(1));
await expect(proofs).toContainText(whole(impact.monte_carlo.t_co2_saved.p50));
await expect(page.getByRole("link", { name: /Run the shift yourself/ })).toHaveAttribute("href", "/lab");
await expect(page.getByRole("link", { name: /Watch the film/ }).first()).toHaveAttribute("href", "/demo.html");
// Five top-level items; every view is reachable from them.
await expect(page.locator(".main-nav a")).toHaveCount(5);
if (impact.payback_scenarios) {
  const half = impact.payback_scenarios.cases.find((c) => c.key === "half_gross_saving");
  await expect(proofs).toContainText(half.payback_months_all_in.toFixed(1));
}
const uncounted = today.uncounted_days ?? [];
if (uncounted.length)
  await expect(page.locator(".uncounted")).toContainText(
    uncounted.length === 1 ? "1 day does not count yet" : `${uncounted.length} days do not count yet`,
  );
checks.push({ interaction: "Opening figures match the API; two actions; five sections", passed: true });
const path = page.locator(".guided-path");
await page.getByRole("button", { name: /guided path/i }).click();
await expect(path).toBeVisible();
await expect(page).toHaveURL(/\/lab$/);
// Docked, not modal: the page under it still takes a click.
await expect(page.getByRole("dialog")).toHaveCount(0);
await expect(page.getByRole("button", { name: "See a warning that lost" })).toBeVisible();
await page.getByRole("button", { name: "Replay a mould delay" }).first().click();
const stops = ["/scheduler", "/savings", "/impact", "/evidence"];
for (const [i, stop] of stops.entries()) {
  await path.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`${stop}$`));
  await ready();
  const covered = await page.evaluate(() => {
    const strip = document.querySelector(".guided-path").getBoundingClientRect();
    const title = document.querySelector("main h1").getBoundingClientRect();
    return title.top < strip.bottom && title.bottom > strip.top;
  });
  expect(covered).toBe(false);
  if (i === 1) {
    const words = await path.innerText();
    await page.reload();
    await ready();
    await expect(path).toBeVisible();
    expect(await path.innerText()).toBe(words);
  }
}
await path.getByRole("button", { name: "Finish" }).click();
await expect(path).toHaveCount(0);
expect(
  await page.evaluate(() => localStorage.getItem("urjalens-tour-seen")),
).toBe("1");
await page.goto(`${base}/`);
await ready();
await expect(path).toHaveCount(0);
await page.getByRole("button", { name: /guided path/i }).click();
await path.getByRole("button", { name: "Close guided path" }).click();
await expect(path).toHaveCount(0);
await page.reload();
await ready();
await expect(path).toHaveCount(0);
checks.push({
  interaction:
    "Guided path: five stops, not modal, survives reload, finish and close are remembered",
  passed: true,
});
// An owner finds what it is, the first price, the yearly saving and the next
// step within two screen heights, on a laptop and on a phone.
const twoScreens = async (width, height) => {
  await page.setViewportSize({ width, height });
  await page.goto(`${base}/`);
  await ready();
  const start = page.locator(".owner-start");
  await expect(start).toContainText("₹25,000");
  await expect(start).toContainText(`₹${(impact.capex.kits.starter.installed_planning_rs / 1e5).toFixed(1)} lakh`);
  await expect(start).toContainText(`₹${(impact.monte_carlo.bill_saved_rs.p50 / 1e5).toFixed(1)} lakh`);
  await expect(start.getByRole("link", { name: /Energy X-Ray/ })).toHaveAttribute("href", "/xray");
  await expect(start.locator('a[href^="mailto:"]')).toBeVisible();
  const tops = await page.evaluate(() => {
    const top = (el) => (el ? el.getBoundingClientRect().top + scrollY : Infinity);
    const text = (sel, re) =>
      top([...document.querySelectorAll(sel)].find((e) => re.test(e.textContent)));
    return {
      what: top(document.querySelector("main h1")),
      price: text(".owner-steps li", /25,000/),
      yearly: text(".owner-full", /lakh a year/),
      next: top(document.querySelector(".owner-next")),
      limit: 2 * innerHeight,
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  // The acceptance sizes are 1366x768 and 390x844; narrower phones only must not scroll sideways.
  if (width !== 360)
    for (const k of ["what", "price", "yearly", "next"])
      expect(tops[k], `${k} at ${width}x${height}`).toBeLessThan(tops.limit);
  expect(tops.overflow).toBeLessThanOrEqual(0);
  // Every "For auditors" fold opens in place, with charts at full width and no sideways scroll.
  for (const route of ["", "impact", "savings"]) {
    await page.goto(`${base}/${route}`);
    await ready();
    const plain = await page.locator("main").innerText();
    for (const word of ["P50", "CV(RMSE)", "IPMVP", " twin"])
      expect(plain.includes(word), `${word} outside the fold on /${route}`).toBe(false);
    const fold = page.locator("details.auditors").first();
    await fold.locator("summary").click();
    await expect(fold).toHaveAttribute("open", "");
    const after = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      narrow: [...document.querySelectorAll("details.auditors .recharts-surface")].filter(
        (c) => c.getBoundingClientRect().width < 200,
      ).length,
    }));
    expect(after.overflow, `/${route} fold open at ${width}`).toBeLessThanOrEqual(0);
    expect(after.narrow).toBe(0);
  }
  // Guided path and Advisor anchors still land on visible content.
  await page.goto(`${base}/savings#mv-verified`);
  await ready();
  await expect(page.locator("#mv-verified")).toBeVisible();
  await page.goto(`${base}/impact`);
  await ready();
  await expect(page.locator(".impact-hero")).toBeVisible();
  if (impact.payback_scenarios) {
    const half = impact.payback_scenarios.cases.find((c) => c.key === "half_gross_saving");
    await expect(page.locator(".impact-hero")).toContainText(half.payback_months_all_in.toFixed(1));
  }
};
await twoScreens(1366, 768);
await twoScreens(390, 844);
await twoScreens(360, 780);
checks.push({
  interaction: "Owner answers within two screens at 1366, 390 and 360; folds open without overflow; anchors visible",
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
// At the frozen clock today's plan has started and is no longer approvable.
await expect(page.getByRole("button", { name: "Plan already started" })).toBeDisabled();
await expect(page.getByRole("link", { name: "Plan the next production day" }).first()).toHaveAttribute("href","/scheduler");
await page.getByRole("button", { name: "Open WhatsApp panel" }).click();
await expect(page.locator(".message").first()).toBeVisible();
await page.waitForTimeout(250);
await page.screenshot({ path: "screenshots/whatsapp-390x844.png" });
await page.locator("#bot-language").selectOption("ta");
await page
  .getByRole("button", { name: "Next day plan", exact: true })
  .last()
  .click();
await expect(page.locator(".message").last()).toContainText("அடுத்த உற்பத்தி நாள்");
await page.locator("#bot-message").fill("H 7 SG 1.45");
await page.getByRole("button", { name: "Send message", exact: true }).click();
await expect(page.locator(".message").last()).toContainText("ஹீட் 7 பொருத்தப்பட்டது (முன்னோட்டம்)");
await expect(page.locator(".message").last()).toContainText("SG500-7 · 1.45 t");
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
// A second browser gets its own demo session; an empty simulator opened for
// the first time sends one daily brief, and only once.
const fresh = await browser.newContext({
  viewport: { width: 390, height: 844 },
  reducedMotion: "reduce",
});
await fresh.addInitScript(() => localStorage.setItem("urjalens-tour-seen", "1"));
const judge = await fresh.newPage();
judge.on("pageerror", (e) => errors.push(e.message));
judge.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
  if (m.type() === "warning") warnings.push(m.text());
});
await judge.goto(`${base}/`);
await judge.getByRole("button", { name: "Plan already started" }).waitFor();
const sessions = await Promise.all(
  [page, judge].map((p) =>
    p.evaluate(() => JSON.parse(sessionStorage.getItem("urjalens-session") ?? "{}").session_id),
  ),
);
expect(sessions[0]).toMatch(/^demo-[0-9a-f]{24}$/);
expect(sessions[1]).toMatch(/^demo-[0-9a-f]{24}$/);
expect(sessions[0]).not.toBe(sessions[1]);
await judge.getByRole("button", { name: "Open WhatsApp panel" }).click();
await expect(judge.locator(".message.in .message-text")).toHaveText(["brief"]);
await expect(judge.locator(".message.out").filter({hasText: "Daily brief"})).toHaveCount(1);
// The brief ends with the three costliest open cards, in the API's order and with the API's rupees.
// A question ("were the moulds ready?") is never one of them.
const priced = (await api("actions?window=24h")).actions
  .filter((a) => a.status === "open" && a.kind !== "question" && a.rs_per_month > 0)
  .slice(0, 3);
expect(priced).toHaveLength(3);
const bubbles = judge.locator(".message.out");
await expect(bubbles.last()).toContainText("3. ");
const first = (await bubbles.count()) - priced.length;
for (const [i, a] of priced.entries()) {
  const bubble = bubbles.nth(first + i);
  await expect(bubble).toContainText(`${i + 1}. `);
  await expect(bubble).toContainText(`₹${whole(a.rs_per_month)}/month`);
}
const firstBrief = await judge.locator(".message-text").allTextContents();
await judge.screenshot({ path: "screenshots/whatsapp-first-open-390x844.png" });
await judge.getByRole("button", { name: "Close WhatsApp panel" }).click();
await judge.getByRole("button", { name: "Open WhatsApp panel" }).click();
await judge.waitForTimeout(600);
await expect(judge.locator(".message-text")).toHaveText(firstBrief);
await fresh.close();
checks.push({
  interaction:
    "Per-tab sessions differ and the first empty simulator open sends one brief",
  passed: true,
});
writeFileSync(
  "screenshots/verification.json",
  JSON.stringify({ checks, errors, warnings }, null, 2),
);
console.log(JSON.stringify({ checks, errors, warnings }, null, 2));
await browser.close();
if (errors.length || warnings.length) process.exitCode = 1;
