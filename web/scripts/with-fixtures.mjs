// Runs a browser script against a fixture-mode Vite dev server that lives only
// for the duration of the script:  node scripts/with-fixtures.mjs scripts/verify.mjs
import { createServer } from "vite";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
process.env.VITE_USE_FIXTURES = "1";
const server = await createServer({ server: { port: 5173, strictPort: true } });
await server.listen();
process.env.BASE_URL ??= "http://127.0.0.1:5173";
const [script, ...args] = process.argv.slice(2);
process.argv = [process.argv[0], resolve(script), ...args];
try {
  await import(pathToFileURL(resolve(script)).href);
} finally {
  await server.close();
}
