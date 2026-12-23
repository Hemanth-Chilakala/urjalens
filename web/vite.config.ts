import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
export default defineConfig({
  plugins: [react(), tailwind(), {
    name: "offline-workbench",
    apply: "build",
    writeBundle(options, bundle) {
      const dir = options.dir || "dist";
      const files = ["index.html", "lens.svg", "manifest.webmanifest",
        ...Object.keys(bundle).filter(k => /^assets\/.*\.(js|css)$/.test(k)).sort()];
      const hash = createHash("sha256");
      for (const file of files) hash.update(readFileSync(resolve(dir, file)));
      const template = readFileSync("scripts/offline-worker.js", "utf8");
      writeFileSync(resolve(dir, "sw.js"), template.replace("__BUILD__", hash.digest("hex").slice(0,16))
        .replace("__ASSETS__", JSON.stringify(files.map(f => "/" + f))));
    },
  }],
  server: { host: "127.0.0.1", proxy: { "/api": "http://127.0.0.1:8000" } },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) => (id.includes("recharts") ? "charts" : undefined),
      },
    },
  },
});
