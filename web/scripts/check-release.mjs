import { chromium,expect } from "@playwright/test";
import { readFileSync } from "node:fs";
const study=JSON.parse(readFileSync(new URL("../../docs/paired_holds.json",import.meta.url),"utf8"));
const root=process.argv[2];
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:"reduce"});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(root+"/demo.html",{waitUntil:"domcontentloaded",timeout:60000});
 const v=page.locator("video");
 await expect(v).toBeVisible();
 await page.waitForFunction(()=>document.querySelector("video").readyState>=1,null,{timeout:30000});
 const test=await v.evaluate(async v=>{
 v.muted=true;v.currentTime=163;await v.play();
 return [v.duration,v.videoWidth,v.videoHeight]});
 console.log("Video",test);
 await page.waitForFunction(()=>document.querySelector("video").currentTime>163.4);
 await v.evaluate(v=>v.pause());
 await page.setViewportSize({width:390,height:844});
 await page.screenshot({path:'../work/watch-mobile.png'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
 await page.getByRole('link',{name:'Replay the mould delay'}).click();
 await page.getByRole('button',{name:'Replay a mould delay',exact:true}).click();
 await page.getByRole('button',{name:'Yes, will delay',exact:true}).click();
 await page.getByRole('button',{name:'Whole day',exact:true}).click();
 await expect(page.locator('.lab-gate')).toContainText(`${study.guided.delta.toFixed(1)} kWh`);
 await page.goto(root+'/evidence');
 await page.locator('.benchmark summary').click();
 await expect(page.locator('.benchmark details')).toContainText('Matched');
 await page.getByLabel('Simulated delay').selectOption('90');
 await expect(page.locator('.pair-grid .excluded')).toHaveCount(study.summary.find(r=>r.durationMin===90).lateBoth);
 await page.goto(root+'/');
 await expect(page.getByRole('link',{name:'Watch demo (4:17)'})).toBeVisible({timeout:30000});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
 expect(errors).toEqual([]);
 console.log('Passed mobile player, seek, lab decision, meter check, delay test, homepage');
}finally{await browser.close()}
