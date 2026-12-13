// Bundles the Presenter console and the Build screen (the Scenario Builder) into the Android app's assets.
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
// The Builder, as the app's Build screen: same page as on the web, plus the library and Test Run.
await build({
  entryPoints: ["src/builder/main.ts"],
  bundle: true,
  minify: true,
  target: ["chrome100"],
  format: "iife",
  loader: { ".yaml": "text" },
  define: { __IN_APP__: "true" },
  outfile: `${out}/builder.js`,
  logLevel: "warning",
});
cpSync("src/builder/index.html", `${out}/builder.html`);
cpSync("src/builder/builder.css", `${out}/builder.css`);
cpSync("node_modules/leaflet/dist/images", `${out}/images`, { recursive: true });
cpSync("src/app/index.html", `${out}/index.html`);
cpSync("src/app/styles.css", `${out}/styles.css`);
cpSync("node_modules/leaflet/dist/leaflet.css", `${out}/leaflet.css`);
console.log(`Console built into ${out}`);
