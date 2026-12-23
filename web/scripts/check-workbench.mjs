// End-to-end tests against a local, public-demo build. No external calls.
import { chromium, expect } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
const lost=JSON.parse(readFileSync(new URL("../../docs/paired_holds.json",import.meta.url),"utf8")).wide.losses[0];
const base = process.env.BASE_URL || "http://127.0.0.1:7860";
if (!["127.0.0.1","localhost"].includes(new URL(base).hostname)) throw Error("Expected local test server");
const browser=await chromium.launch({headless:true});
const ctx=await browser.newContext({viewport:{width:1440,height:940},reducedMotion:"reduce"});
const page=await ctx.newPage();
const out=process.env.CAPTURE_DIR || "screenshots/checks";
mkdirSync(out,{recursive:true});
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
const shot=async name=>page.screenshot({path:out+"/"+name+".png", animations:"disabled"});
const button=(name)=>page.getByRole("button",{name,exact:true}).first();
const narrow=async (route,width)=>{
  await page.setViewportSize({width,height:width<600?844:940});
  await page.waitForTimeout(240);
  const overflow=await page.evaluate(()=>[document.documentElement.scrollWidth-innerWidth,
    Array.from(document.querySelectorAll("main *")).filter(e=>e.getBoundingClientRect().right>innerWidth+2).slice(0,3).map(e=>[e.tagName,e.className?.baseVal || e.className, e.textContent.slice(0,24)])]);
  if(overflow[0]>1)errors.push(route+" overflow "+width+": "+JSON.stringify(overflow));
};
const goto=async route=>{
  await page.goto(base+"/"+route);
  await page.locator("main h1").first().waitFor({timeout:50000});
  await page.waitForTimeout(480);
};
const early=!!process.env.SKIP_LAB;
try {
  for(const route of ["evidence","xray","portfolio","advisor","scheduler",...(early?[]:["lab"])]){
    await page.setViewportSize({width:1440,height:940});
    await goto(route);
    console.log(route, (await page.locator("main h1").first().innerText()));
    if(route==="evidence"){
      await page.locator(".benchmark a[href='/heats']").waitFor({timeout:45000});
      await page.locator("#evidence-real").waitFor({timeout:45000});
      await page.locator(".benchmark summary").click();
      for(const a of ["comp_a","comp_b"]){
        await page.locator(".benchmark select").nth(1).selectOption(a);
        await expect(page.locator(".benchmark details")).toContainText("Matched");
      }
      await page.locator(".benchmark select").nth(1).selectOption("comp_a");
      await page.locator(".pair-grid").evaluate(e=>e.scrollIntoView({block:"center"}));
      // The grid must show exactly the runs the sentence counts.
      const [,lower,runs]=(await page.locator(".sim-grid-card output").innerText()).match(/(\d+) of (\d+)/).map(Number);
      expect(lower).toBeGreaterThan(0);
      await expect(page.locator(".pair-grid .saved")).toHaveCount(lower);
      await expect(page.locator(".pair-grid span")).toHaveCount(runs);
      await shot("paired");
      await page.evaluate(()=>scrollTo(0,0));
    }
    if(route==="xray"){
      await button("Try simulated example").click();
      await page.getByText("Budget Optimiser",{exact:true}).first().waitFor();
      await narrow("xray audit",390); await narrow("xray audit",1440);
      await shot("audit");
      await page.getByText("Budget Optimiser",{exact:true}).first().click();
      await button("₹5 lakh").click();
      await button("₹5 lakh").evaluate(e=>e.scrollIntoView({block:"center"}));
    }
    if(route==="advisor"){
      // The wording of the suggestions may change; a click on the first must always bring an answer card.
      await page.locator(".adv-prompts-wrap .adv-chip-btn").first().click();
      await expect(page.locator(".adv-evidence-label").first()).toBeVisible({timeout:30000});
      await page.evaluate(()=>scrollTo(0,0));
    }
    if(route==="lab"){
      await button("Replay a mould delay").click();
      await page.locator(".lab-grid").evaluate(e=>e.scrollIntoView({block:"start"}));
      await button("Yes, will delay").waitFor();
      await shot("lab-delay");
      await button("தமிழ்").click();
      await shot("lab-tamil");
      await button("English").click();
      await button("Yes, will delay").click();
      await button("Whole day").click();
      // The energy model owns the figure. The check owns the promise: less energy,
      // and every guard (output, delivery, quality) passes before it is shown.
      const gate=page.locator(".lab-gate");
      const energy=gate.locator(".lab-actual").nth(1);
      await expect(energy).toContainText(/[\d,.]+ kWh less/);
      const saved=Number((await energy.innerText()).match(/([\d,.]+) kWh less/)[1].replace(/,/g,""));
      expect(saved).toBeGreaterThan(0);
      for(const guard of ["✓ Same or more good castings","✓ Finished by 22:00","✓ QA no worse","✓ Lower energy charge"])
        await expect(gate).toContainText(guard);
      await page.locator("#lab-compare").evaluate(e=>e.scrollIntoView({block:"start"}));
      await shot("lab-result");
      // The losing example, and again after Reset: always the published row, never credited.
      for(const again of [false,true]){
        if(again){ await page.evaluate(()=>scrollTo(0,0)); await button("Reset").click(); }
        await button("See a warning that lost").click();
        await button("Yes, will delay").click();
        await button("Whole day").click();
        await expect(gate.locator(".lab-actual").nth(0)).toHaveText(`₹${Math.round(-lost.rs)} more`);
        await expect(gate.locator(".lab-actual").nth(1)).toHaveText(`${(-lost.delta).toFixed(1)} kWh more`);
        await expect(gate).toContainText("Not credited");
      }
      await page.evaluate(()=>scrollTo(0,0));
    }
    if(route==="scheduler"){
      await button("Open experiment").click();
      await button("Run experiment").click();
      await page.getByText("Plans at the same throughput").waitFor({timeout:90000});
      await page.getByText("Plans at the same throughput").evaluate(e=>e.scrollIntoView({block:"center"}));
    }
    await page.waitForTimeout(250);
    await shot(route);
    await narrow(route,1024);
    await narrow(route,390);
    if (route!=="scheduler") await page.evaluate(()=>scrollTo(0,0));
    await shot(route+"-mobile");
    console.log("checked",route,errors.slice(-1));
  }
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await ctx.setOffline(true);
  for(const path of early ? ["xray","portfolio"] : ["xray","portfolio","lab"]){
    await goto(path);
    await expect(page.locator(".offline-ribbon")).toBeVisible();
    console.log("offline reload",path);
  }
  if(errors.length) throw Error(errors.join("\n"));
}finally{await browser.close()}
