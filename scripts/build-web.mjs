// Bundles the Presenter console into the Android app's assets.
import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

const out = process.argv[2] ?? "android/app/src/main/assets/www";
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ["src/app/main.ts"],
  bundle: true,
  minify: true,
  sourcemap: "linked",
  target: ["chrome100"],
  format: "iife",
  loader: { ".yaml": "text" },
  outfile: `${out}/app.js`,
  logLevel: "warning",
});
cpSync("src/app/index.html", `${out}/index.html`);
cpSync("src/app/styles.css", `${out}/styles.css`);
cpSync("node_modules/leaflet/dist/leaflet.css", `${out}/leaflet.css`);
console.log(`Console built into ${out}`);
