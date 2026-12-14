// Bundles the Scenario Builder into a static site: open builder.html in a browser.
import { build } from "esbuild";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { NOTICES_FILE, thirdPartyNotices } from "./notices.mjs";

const out = process.argv[2] ?? "dist/builder";
mkdirSync(out, { recursive: true });
const result = await build({
  metafile: true,
  entryPoints: ["src/builder/main.ts"],
  bundle: true,
  minify: true,
  sourcemap: "linked",
  target: ["chrome100", "safari15", "firefox100"],
  format: "iife",
  loader: { ".yaml": "text" },
  define: { __IN_APP__: "false" },
  outfile: `${out}/builder.js`,
  logLevel: "warning",
});
writeFileSync(`${out}/${NOTICES_FILE}`, thirdPartyNotices([result.metafile]));
cpSync("src/builder/index.html", `${out}/builder.html`);
cpSync("src/builder/builder.css", `${out}/builder.css`);
cpSync("node_modules/leaflet/dist/leaflet.css", `${out}/leaflet.css`);
cpSync("node_modules/leaflet/dist/images", `${out}/images`, { recursive: true });
console.log(`Scenario Builder built into ${out}: open ${out}/builder.html`);
