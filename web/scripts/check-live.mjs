// Lab screens and phones through every story, against a real server. Two halves run side by side,
// each with its own room, one lab screen and two phones.
//   BASE_URL=http://127.0.0.1:9100 CAPTURE_DIR=/tmp/shots node scripts/check-live.mjs
// Asserts relationships, never the size of a saving: the figures belong to the simulation.
import { chromium, expect } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
const lost = JSON.parse(readFileSync(new URL("../../docs/paired_holds.json", import.meta.url), "utf8")).wide.losses[0];
const clock = (m) => `${String(6 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const base = process.env.BASE_URL || "http://127.0.0.1:7860";
const out = process.env.CAPTURE_DIR || "screenshots/live";
mkdirSync(out, { recursive: true });
const errors = [];
const watch = (page, name) => {
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => /Content Security Policy/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
};
/** Runs in the page: text drawn under 12 px, or under 4.5:1 on a plain background. */
function legibility() {
  const bad = new Set();
  const rgb = (c) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  for (const e of document.querySelectorAll(".lab-page *")) {
    if (![...e.childNodes].some((c) => c.nodeType === 3 && c.data.trim())) continue;
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    if (r.width < 2 || r.height < 2 || st.visibility === "hidden" || e.closest("option, title, .sr-only, :disabled")) continue;
    const svg = e.closest("svg");
    const size = parseFloat(st.fontSize) * (svg ? e.getScreenCTM().a : 1);
    const name = `${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""} in ${e.parentElement.getAttribute("class") ?? ""} "${e.textContent.trim().slice(0, 24)}"`;
    if (size < 11.9) bad.add(`${size.toFixed(1)} px ${name}`);
    if (svg) continue;
    let p = e, back;
    for (; p && !back; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.backgroundImage !== "none") break;
      const c = rgb(s.backgroundColor);
      if (c.length === 3 || c[3] === 1) back = c;
    }
    if (!back) continue;
    const [a, b] = [lum(rgb(st.color)), lum(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) bad.add(`contrast ${ratio.toFixed(1)} ${name}`);
  }
  return [...bad];
}

const browser = await chromium.launch();
const timings = {};
const timed = async (name, limit, act, seen) => {
  const seenAt = seen().then(() => performance.now());
  const from = performance.now();
  await act();
  timings[name] = Math.round((await seenAt) - from);
  if (timings[name] > limit) errors.push(`${name} took ${timings[name]} ms, limit ${limit}`);
};
/** `replies`: every way to answer, a dropped connection, a lost room. `endings`: the two honest stories and small screens. */
async function half(part) {
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(desk, "lab");
  const replies = part === "replies";
  // Both halves open and join the same way; one set of pictures is enough.
  const shot = async (page, name, o = {}) => (replies || name > "07") && page.screenshot({ path: `${out}/${name}.png`, ...o });
  const deskButton = (name) => desk.getByRole("button", { name, exact: true }).first();
  const inView = async (page, selector) => {
    await page.waitForTimeout(700);
    const b = await page.locator(selector).first().boundingBox();
    const { height } = page.viewportSize();
    if (!b || b.y < 0 || b.y + Math.min(b.height, 60) > height) errors.push(`${selector} is off screen: ${JSON.stringify(b)}`);
  };
  await desk.goto(`${base}/lab`);
  const label = await desk.locator(".live-panel .live-qr").first().getAttribute("aria-label", { timeout: 60000 });
  const code = label.match(/room (\w{5})/)[1];
  await shot(desk, "01-lab-opening");

  const phones = [];
  for (const [i, locale] of ["ta-IN", "ta-IN"].entries()) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale });
    // This machine has no Tamil voice, so the second phone gets a stand-in to test the button.
    if (i) await ctx.addInitScript(() => {
      window.spoken = [];
      const fake = { getVoices: () => [{ lang: "ta_IN", name: "stand-in" }], speak: (u) => window.spoken.push(u.text), cancel() {}, addEventListener() {} };
      Object.defineProperty(window, "speechSynthesis", { value: fake });
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    });
    const p = await ctx.newPage();
    watch(p, `phone ${i + 1}`);
    phones.push(p);
  }
  const [one, two] = phones;
  const fits = async (page, where) => {
    const bad = await page.evaluate(() => {
      const small = [...document.querySelectorAll("button, input")].filter((e) => { const r = e.getBoundingClientRect(); return r.height < 44 || r.width < 44; }).map((e) => e.textContent || e.id);
      return { over: document.documentElement.scrollWidth - innerWidth, small };
    });
    if (bad.over > 0 || bad.small.length) errors.push(`${where}: ${JSON.stringify(bad)}`);
  };
  const bytes = [];
  one.on("response", async (r) => /\.(js|css)$/.test(r.url()) && bytes.push(r.url().split("/").pop()));
  await one.goto(`${base}/phone/${code}`);
  await expect(one.locator("h1")).toHaveText("நீங்கள்தான் ஷிப்ட் மேற்பார்வையாளர்");
  await fits(one, "invite");
  await shot(one, "02-phone-invite");
  await one.locator("#ph-join").tap();
  await expect(one.locator("h1")).toHaveText("நீங்கள் சேர்ந்துவிட்டீர்கள்");
  await shot(one, "03-phone-waiting");
  if (bytes.some((b) => /dashboard|charts|react/.test(b))) errors.push(`phone loaded dashboard code: ${bytes}`);
  // The second phone types the code instead of scanning.
  await two.goto(`${base}/phone`);
  await two.locator("#ph-code").fill(code.toLowerCase());
  await shot(two, "04-phone-type-code");
  await two.locator(".ph-main").tap();
  await expect(desk.locator(".live-presence")).toHaveText("2 phones joined", { timeout: 6000 });
  await desk.getByRole("button", { name: "Show the QR code large" }).click();
  await shot(desk, "05-lab-qr-large");
  await desk.keyboard.press("Escape");
  await deskButton("தமிழ்").click();
  await shot(desk, "06-lab-two-phones");

  const record = desk.locator(".lab-record");
  const sizes = async (name) => {
    for (const [width, height] of [[1024, 900], [768, 1024], [390, 844], [360, 780], [1440, 900]]) {
      await desk.setViewportSize({ width, height });
      await desk.waitForTimeout(250);
      const over = await desk.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 1) errors.push(`${name} overflows at ${width}: ${over}`);
      errors.push(...(await desk.evaluate(legibility)).map((e) => `${name} ${width}: ${e}`));
      const cut = await desk.evaluate(() => [...document.querySelectorAll(".lab-record *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== "inline").map((e) => e.textContent.slice(0, 30)));
      if (cut.length) errors.push(`${name} ${width}, cut off: ${cut}`);
      await desk.evaluate(() => document.getElementById("lab-compare").scrollIntoView({ block: "start", behavior: "instant" }));
      await desk.waitForTimeout(150);
      await shot(desk, `${name}-${width}`);
    }
    console.log(`${name}: page height`, await desk.evaluate(() => document.documentElement.scrollHeight));
  };
  if (replies) {
  /* ----- signature story, first reply decides ----- */
  await deskButton("Replay a mould delay").click();
  await desk.waitForTimeout(1900);
  await shot(desk, "07-lab-moulds-fail");
  await inView(desk, ".lab-strip-line");
  await expect(one.locator(".ph-flag")).toBeVisible({ timeout: 12000 });
  await expect(two.locator(".ph-flag")).toBeVisible();
  await expect(one.locator("#ph-listen")).toHaveCount(0);
  await two.locator("#ph-listen").tap();
  expect((await two.evaluate(() => window.spoken))[0]).toMatch(/யூனிட்.*ரூபாய்/);
  // Read aloud keeps the safety line.
  expect((await two.evaluate(() => window.spoken))[0]).toContain("காத்திருக்க அனுமதியுடனும்");
  await fits(one, "alert");
  await inView(one, "#ph-r3");
  // Question first: title, question, deadline and the safety line, then all four replies on one 360x780 screen in Tamil.
  const order = await one.evaluate(() => ["h1", ".ph-ask", ".ph-due", ".ph-safe", "#ph-r0", "#ph-r3", ".ph-why", ".ph-more"].map((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? [q, r.top, r.bottom] : [q, null]; }));
  for (let i = 1; i < order.length; i++) if (!(order[i][1] > order[i - 1][1])) errors.push(`phone alert order: ${JSON.stringify(order)}`);
  if (order.slice(0, 6).some(([, , bottom]) => bottom > 780)) errors.push(`phone alert needs scrolling before the replies: ${JSON.stringify(order)}`);
  await expect(one.locator(".ph-due")).toHaveText("08:46 மணிக்குள் பதில் சொல்லுங்கள்");
  await expect(one.locator(".ph-why")).toContainText("10:00");
  await expect(one.locator(".ph-more p")).toBeHidden();
  await shot(one, "08-phone-alert");
  await shot(two, "08-phone-alert-listen");
  await shot(one, "08-phone-alert-full", { fullPage: true });
  await expect(desk.locator(".lab-strip-line")).toContainText("Start at 08:46 as planned, or at 09:31?");
  // Silence must not look like a hang: the sticky bar and the phone both say the demo clock waits.
  await expect(desk.locator(".lab-strip-wait")).toContainText("no reply by 08:46 means start as planned");
  await inView(desk, ".lab-strip-skip");
  await expect(one.locator(".ph-paused")).toContainText("08:46-க்குள் பதில் இல்லை என்றால் திட்டப்படி தொடங்கும்");
  await expect(one.locator("#ph-skip")).toHaveText("பதில் இல்லாமல் தொடரவும்");
  await expect(one.locator(".ph-pour")).toHaveText("கடைசி ஊற்றல் நேரம் மாறாது.");
  await shot(desk, "09-lab-warning");
  await inView(desk, ".lab-reply");
  await inView(desk, ".lab-strip-line");
  await timed("tap to lab chat (ms)", 1000, () => one.locator("#ph-r0").tap(), () => expect(desk.locator(".lab-bubble.via")).toBeVisible({ timeout: 5000 }));
  await desk.waitForTimeout(600);
  await shot(desk, "10-lab-reply-landed");
  await inView(desk, ".lab-bubble.via");
  await expect(one.locator("h1")).toHaveText("உங்கள் பதிலே முடிவானது");
  await shot(one, "11-phone-sent");
  await expect(two.locator("h1")).toHaveText("முதலில் முடிவு செய்தது: ஃபோன் 1");
  await shot(two, "12-phone-other-decided");
  await desk.waitForTimeout(4200);
  await shot(desk, "13-lab-running-twice");
  await expect(desk.locator(".lab-verdict.good")).toBeVisible({ timeout: 15000 });
  await inView(desk, ".lab-verdict");
  const [strip, card] = [await desk.locator(".lab-strip").boundingBox(), await desk.locator("#lab-compare").boundingBox()];
  if (card.y < strip.y + strip.height - 1) errors.push("the strip covers the result card");
  await expect(desk.locator("#lab-whence")).toContainText("In rupees");
  await expect(desk.locator("#lab-break-even")).toBeVisible();
  await shot(desk, "14-lab-result");
  await expect(one.locator(".ph-verdict.good")).toBeVisible();
  await fits(one, "result");
  await shot(one, "15-phone-result");
  await shot(one, "15-phone-result-full", { fullPage: true });
  const digits = async (l) => (await l.innerText()).match(/\d[\d,]*/g).join(" ");
  expect(await digits(one.locator(".ph-verdict"))).toBe(await digits(desk.locator(".lab-verdict")));
  await expect(record).toContainText("Delay 45 min, start 09:31");
  await expect(record).toContainText(/Decided by: Phone\s1/);
  await expect(record.locator(".lab-credit")).toHaveText("Credited");
  await expect(record.locator(".lab-record-checks li.lab-bad")).toHaveCount(0);
  // Decision, forecast, result, last pour and credit fit on one screen.
  const whole = await record.boundingBox();
  if (whole.y + whole.height > 900) errors.push(`the record runs off the screen: ${JSON.stringify(whole)}`);
  await sizes("16-record-win");

  /* ----- vote, with a tie ----- */
  await desk.evaluate(() => scrollTo(0, 0));
  await desk.getByLabel("Let the room vote").check();
  await desk.locator(".live-vote select").selectOption("10");
  await deskButton("Decide again").click();
  await expect(one.locator(".ph-vote")).toBeVisible({ timeout: 5000 });
  await inView(one, "#ph-r3");
  await shot(one, "17-phone-vote");
  await one.locator("#ph-r3").tap();
  await expect(desk.locator(".live-board")).toBeVisible();
  await expect(one.locator(".ph-tally")).toBeVisible();
  await desk.waitForTimeout(500);
  await shot(desk, "18-lab-vote");
  await shot(one, "19-phone-voted");
  await two.locator("#ph-r0").tap();
  await expect(desk.locator(".lab-bubble.via")).toContainText("Room vote (1 of 2, tie)");
  await expect(two.locator(".ph-tally .won")).toHaveText(/உலை காத்திருக்க முடியாது/);
  await expect(desk.locator(".lab-verdict.held")).toBeVisible({ timeout: 15000 });
  await expect(one.locator(".ph-verdict:not(.good)")).toBeVisible();
  await shot(two, "20-phone-no-saving");
  await expect(record).toContainText("Decided by: Room vote (1 of 2, tie)");

  /* ----- typed reply: first unclear, then spoken Tamil with a time to confirm ----- */
  await desk.evaluate(() => scrollTo(0, 0));
  await desk.getByLabel("Let the room vote").uncheck();
  await deskButton("Decide again").click();
  await one.locator("#ph-type").tap();
  await expect(one.locator(".ph-privacy")).toBeVisible();
  await one.locator("#ph-text").fill("hmm");
  await one.locator(".ph-textform button").tap();
  await expect(one.locator(".ph-error")).toContainText("UrjaLens-க்குப் புரியவில்லை");
  await expect(one.locator(".ph-error")).not.toContainText("லேப்");
  // The replies come back directly above the text box.
  const [last, box] = [await one.locator("#ph-r3").boundingBox(), await one.locator("#ph-text").boundingBox()];
  if (!(box.y > last.y && box.y - (last.y + last.height) < 24)) errors.push(`after "unclear" the text box is not right under the replies: ${JSON.stringify([last, box])}`);
  await shot(one, "21-phone-unclear");
  if (await one.locator("#ph-type").count()) await one.locator("#ph-type").tap();
  // The phone's own send comes back late, after a poll already brought the button (review finding 7).
  const slowReply = async (r) => { const resp = await r.fetch(); await new Promise((done) => setTimeout(done, 2500)); await r.fulfill({ response: resp }); };
  await one.route("**/api/live/rooms/*/reply", slowReply);
  await one.locator("#ph-text").fill("சரிங்க, 10 நிமிஷம் கழிச்சு ஆன் பண்றேன்");
  await one.locator(".ph-textform button").tap();
  await expect(one.locator("#ph-offer")).toHaveText("08:46-க்குப் பிறகு 10 நிமிடம், அதாவது 08:56?");
  await one.waitForTimeout(3000);
  await one.unroute("**/api/live/rooms/*/reply", slowReply);
  for (const id of ["#ph-offer", "#ph-r0", "#ph-r3", ".ph-textform button"]) await expect(one.locator(id)).toBeEnabled();
  await expect(one.locator(".ph-error")).toContainText("இப்போதிலிருந்து 10 நிமிடமா");
  await inView(one, "#ph-offer");
  await shot(one, "21-phone-ten-minutes");
  // Nothing changed until it is tapped.
  await expect(two.locator(".ph-flag")).toBeVisible();
  await expect(desk.locator(".lab-reply")).toBeVisible();
  await one.locator("#ph-offer").tap();
  await expect(desk.locator(".lab-bubble.out.via").last()).toContainText("10 நிமிடம் தாமதிக்கவும்");
  // Other phone receives the normalised decision with the actual start time, never Phone 1's typed text.
  await expect(two.locator(".ph-said.chosen")).toContainText("08:56");
  await expect(two.locator("body")).not.toContainText("கழிச்சு");

  /* ----- a dropped connection, a reload ----- */
  await one.context().setOffline(true);
  await expect(one.locator(".ph-notice")).toBeVisible({ timeout: 30000 });
  await shot(one, "22-phone-reconnecting");
  await one.context().setOffline(false);
  await expect(one.locator(".ph-notice")).toBeHidden({ timeout: 5000 });
  await two.reload();
  await expect(two.locator(".ph-tagline")).toContainText("2");
  await expect(desk.locator(".lab-verdict")).not.toContainText("Finishing", { timeout: 15000 });
  await expect(record).toContainText("Delay 10 min, start 08:56", { timeout: 15000 });
  await expect(record).not.toContainText("நிமிடம்");

  /* ----- a plain spoken refusal keeps the plan ----- */
  await desk.evaluate(() => scrollTo(0, 0));
  await deskButton("Decide again").click();
  await expect(one.locator(".ph-flag")).toBeVisible({ timeout: 8000 });
  await one.locator("#ph-type").tap();
  await one.locator("#ph-text").fill("வேணாம், இப்பவே போடுங்க");
  await one.locator(".ph-textform button").tap();
  await expect(one.locator("h1")).toHaveText("உங்கள் பதிலே முடிவானது");
  await shot(one, "30-phone-refused");
  await expect(record).toContainText("Start as planned, 08:46", { timeout: 15000 });
  // A refusal changes nothing: "no change", never "failed".
  await expect(record.locator(".lab-record-checks li.lab-bad")).toHaveCount(0);
  await expect(record.locator(".lab-record-checks")).toContainText("Lower energy charge: no change");
  await expect(record).not.toContainText("had no reply");
  await expect(one.locator(".ph-checks .same")).toHaveCount(1);
  await expect(one.locator(".ph-checks .bad")).toHaveCount(0);
  await expect(one.locator(".ph-checks")).not.toContainText("தோல்வி");
  await shot(one, "30-phone-refused-result");

  /* ----- a phone carries on without a reply ----- */
  await desk.evaluate(() => scrollTo(0, 0));
  await deskButton("Decide again").click();
  await expect(one.locator(".ph-flag")).toBeVisible({ timeout: 8000 });
  await two.locator("#ph-skip").tap();
  await expect(one.locator("h1")).toHaveText("பதில் இல்லை. திட்டம் மாறவில்லை.");
  await expect(record).toContainText("No reply. Plan unchanged", { timeout: 15000 });

  /* ----- nobody answers: the host carries on, both screens say so, the story finishes ----- */
  await desk.evaluate(() => scrollTo(0, 0));
  await deskButton("Decide again").click();
  await expect(one.locator(".ph-flag")).toBeVisible({ timeout: 8000 });
  await deskButton("Continue without a reply").click();
  await expect(one.locator("h1")).toHaveText("பதில் இல்லை. திட்டம் மாறவில்லை.");
  await expect(two.locator("h1")).toHaveText("பதில் இல்லை. திட்டம் மாறவில்லை.");
  await shot(one, "31-phone-no-reply");
  // The lab is in Tamil here, so its chat says it in Tamil.
  await expect(desk.locator(".lab-bubble.sys").last()).toContainText("பதில் இல்லை. திட்டம் மாறவில்லை.");
  await shot(desk, "31-lab-no-reply");
  await expect(record).toContainText("No reply. Plan unchanged", { timeout: 15000 });
  await expect(one.locator(".ph-verdict")).toBeVisible();

  /* ----- a tap and "Continue without a reply" at the same moment: one winner on every screen ----- */
  await desk.evaluate(() => scrollTo(0, 0));
  await deskButton("Decide again").click();
  await expect(one.locator(".ph-flag")).toBeVisible({ timeout: 8000 });
  // Both from inside the pages, so neither waits for the other's screen to settle.
  await Promise.all([
    one.evaluate(() => document.getElementById("ph-r0").click()),
    desk.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Continue without a reply").click()),
  ]);
  await expect(record).toBeVisible({ timeout: 15000 });
  await expect(one.locator(".ph-verdict")).toBeVisible({ timeout: 15000 });
  const phoneWon = (await record.innerText()).includes("Delay 45 min, start 09:31");
  if (!phoneWon) await expect(record).toContainText("No reply. Plan unchanged");
  await expect(record.locator(".lab-record-reply")).toHaveCount(1);
  for (const p of [one, two]) await expect(p.locator(".ph-said.chosen")).toContainText(phoneWon ? "ஆம், தாமதிக்கிறேன்" : "பதில் இல்லை. திட்டம் மாறவில்லை.");
  console.log("simultaneous tap and skip: winner", phoneWon ? "phone" : "lab");

  /* ----- the server forgets the room: the lab carries on and offers a new code ----- */
  const gone = (r) => r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"room_gone","detail":"gone"}' });
  await desk.route(`**/api/live/rooms/${code}/**`, gone);
  await two.route(`**/api/live/rooms/${code}/**`, gone);
  await two.reload();
  await desk.evaluate(() => scrollTo(0, 0));
  await expect(desk.locator(".live-panel.off")).toContainText("lab keeps working", { timeout: 25000 });
  await shot(desk, "26-lab-link-restarted");
  await deskButton("Get a new code").click();
  await expect(desk.locator(".live-code strong")).not.toHaveText(code);
  const nextCode = await desk.locator(".live-code strong").innerText();
  // Host can also rotate the room code while connected.
  await deskButton("New code").click();
  await expect(desk.locator(".live-code strong")).not.toHaveText(nextCode);

  /* ----- the relay stops answering just as the lab answers: nothing changes until the room is retired ----- */
  const fresh = await desk.locator(".live-code strong").innerText();
  await one.goto(`${base}/phone/${fresh}`);
  await one.locator("#ph-join").tap();
  await expect(desk.locator(".live-presence")).toHaveText("1 phone joined", { timeout: 8000 });
  await desk.evaluate(() => scrollTo(0, 0));
  await deskButton("Decide again").click();
  await expect(one.locator(".ph-flag")).toBeVisible({ timeout: 8000 });
  const cut = (r) => r.abort();
  await desk.route("**/api/live/rooms/*/settle", cut);
  await deskButton("Continue without a reply").click();
  await expect(desk.locator(".lab-reply-prompt[role=status]").last()).toContainText("Checking the phone link", { timeout: 3000 });
  // While the answer is being settled the timeline cannot move back or start again, and the page says why.
  for (const name of ["Reset", "Back 15 minutes", "Load guided incident day", "See a warning that lost"]) await expect(deskButton(name)).toBeDisabled();
  await expect(desk.locator(".lab-scrub input")).toBeDisabled();
  await expect(desk.locator(".lab-settling")).toContainText("Rewind, reset and replays are off");
  await desk.waitForTimeout(1500);
  await expect(one.locator(".ph-flag")).toBeVisible();
  await expect(desk.locator(".lab-bubble.sys")).toHaveCount(0);
  await expect(deskButton("Continue on this screen only")).toBeVisible({ timeout: 15000 });
  await shot(desk, "32-lab-phones-unreachable");
  await deskButton("Continue on this screen only").click();
  await expect(desk.locator(".live-code strong")).not.toHaveText(fresh, { timeout: 8000 });
  await expect(one.locator("h1")).toHaveText("இந்த அறை மூடப்பட்டது", { timeout: 15000 });
  await expect(record).toContainText("No reply. Plan unchanged", { timeout: 15000 });
  await desk.unroute("**/api/live/rooms/*/settle", cut);
  }
  if (!replies) {
  /* ----- no warning worth sending ----- */
  await desk.evaluate(() => scrollTo(0, 0));
  await deskButton("Try a 90-minute repair estimate").click();
  await expect(desk.locator(".lab-strip-line")).toContainText("No message sent", { timeout: 12000 });
  await expect(desk.locator(".lab-strip-note")).toHaveText(/^The mould report is simulated\. In a plant the moulding lead reports the stop, the repair estimate and the restart\.$/);
  await expect(desk.locator(".lab-chat-empty")).toContainText("no message sent");
  await shot(desk, "23-lab-no-warning");
  await expect(desk.locator(".lab-verdict.held")).toContainText("No saving is credited", { timeout: 15000 });
  await inView(desk, ".lab-verdict");
  await shot(desk, "24-lab-honest-result");
  // No warning went out: say so and why, keep the late result and zero credit, and list no checks.
  await expect(one.locator("h1")).toHaveText("எச்சரிக்கை தேவையில்லை");
  await expect(one.locator(".ph-lead").first()).toContainText("மீதி நேரம் இல்லை");
  await expect(one.locator(".ph-end")).toHaveText("இரண்டு ஷிப்டுகளும் 22:00-க்குப் பிறகு முடிந்தன. சேமிப்பு கணக்கில் இல்லை.");
  await expect(one.locator(".ph-checks")).toHaveCount(0);
  await expect(desk.locator(".lab-strip-note")).toHaveCount(0);
  await shot(one, "25-phone-honest-result");
  await expect(record).toContainText("No warning sent");
  await expect(record).toContainText("No change");
  await sizes("25-record-no-warning");

  /* ----- a warning that lost: answered from a phone, then from this screen after Reset ----- */
  const losing = async (name, reply) => {
    await desk.evaluate(() => scrollTo(0, 0));
    const from = performance.now();
    await deskButton("See a warning that lost").click();
    await expect(one.locator(".ph-flag")).toBeVisible({ timeout: 12000 });
    timings[`${name}, click to warning (ms)`] = Math.round(performance.now() - from);
    await reply();
    await expect(record).toBeVisible({ timeout: 15000 });
    await expect(record).toContainText(`Delay ${lost.delayMin} min, start`);
    await expect(record.locator(".lab-actual").nth(0)).toHaveText(`₹${Math.round(-lost.rs)} more`);
    await expect(record.locator(".lab-actual").nth(1)).toHaveText(`${(-lost.delta).toFixed(1)} kWh more`);
    await expect(record).toContainText(`${clock(lost.lastPour[0])} without, ${clock(lost.lastPour[1])} with`);
    await expect(record).toContainText("The forecast was wrong");
    await expect(record.locator(".lab-credit")).toHaveText("Not credited");
    await expect(desk.locator(".lab-verdict.held")).toContainText("The energy charge went up by ₹25");
    await expect(one.locator(".ph-verdict:not(.good)")).toBeVisible();
    await expect(one.locator(".ph-checks .bad")).toHaveCount(1);
  };
  await losing("losing story", async () => {
    await desk.waitForTimeout(600);
    await shot(desk, "28-lab-losing-warning");
    await shot(one, "28-phone-losing-warning");
    await fits(one, "losing warning");
    await one.locator("#ph-r0").tap();
  });
  await expect(record).toContainText(/Decided by: Phone\s1/);
  await inView(desk, ".lab-verdict");
  await shot(one, "29-phone-losing-result");
  await fits(one, "losing result");
  await sizes("29-record-lost");
  // Reset, then the story again, answered here from the keyboard.
  await deskButton("Reset").click();
  await deskButton("English").click();
  await losing("losing story after Reset", async () => {
    await deskButton("Yes, will delay").focus();
    await desk.keyboard.press("Enter");
  });
  await expect(record).toContainText(/Decided by: This\sscreen/);

  /* ----- small screens ----- */
  for (const width of [1440, 1024, 768, 390, 360]) {
    await desk.setViewportSize({ width, height: 844 });
    await desk.waitForTimeout(250);
    const over = await desk.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 1) errors.push(`lab overflows at ${width}: ${over}`);
    errors.push(...(await desk.evaluate(legibility)).map((e) => `${width}: ${e}`));
    await shot(desk, `27-lab-${width}`, { fullPage: true });
  }
  }
}
try {
  const done = await Promise.allSettled([half("replies"), half("endings")]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  console.log(timings);
  if (errors.length) throw Error(errors.join("\n"));
  console.log("Lab and two phones passed");
} catch (e) {
  if (errors.length) console.log("Collected:\n" + errors.join("\n"));
  throw e;
} finally {
  await browser.close();
}
