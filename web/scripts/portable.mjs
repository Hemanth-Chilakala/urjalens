// A self-contained, double-clickable demonstration. It contains no API
// fixtures, credentials, real customer data, external scripts or network calls.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { writeFileSync } from "node:fs";
const result = await build({
  configFile:false, plugins:[react(),tailwind()],publicDir:false,
  define:{"process.env.NODE_ENV":JSON.stringify("production")},
  build:{write:false,cssCodeSplit:false,lib:{entry:"src/portable.tsx",name:"UrjaLens",formats:["iife"]}}
});
const files=[result].flat().flatMap(r=>r.output);
const js=files.filter(f=>f.type==="chunk");
const css=files.filter(f=>f.fileName.endsWith(".css"));
if(js.length!==1 || css.length!==1) throw Error("Unexpected portable assets");
const doc = `<!doctype html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'">
<title>UrjaLens • Offline experiments</title><style>${css[0].source}
.portable{display:flex;flex-wrap:wrap;align-items:center;background:#0b3d2e;color:white;padding:12px 3%;gap:12px 24px}
.portable strong{font-size:20px}
.portable span{margin-left:auto;color:#d5ecdf;font-size:12px}
.portable nav{display:flex;flex-wrap:wrap;gap:4px 14px}
.portable a{padding:6px 0;border-bottom:2px solid transparent}
.portable .active{border-color:#60e47b}
@media print{.portable{display:none}}
</style></head><body><div id="root"></div><script>${js[0].code.replace(/<\/script/gi,"<\\/script")}</script></body></html>`;
writeFileSync(process.argv[2] || "dist/UrjaLens_Offline.html",doc);
