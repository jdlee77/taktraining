// Builds the Scenario Builder as one self-contained index.html (scripts, styles
// and images inlined), for GitHub Pages or any static web host.
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { thirdPartyNotices } from "./notices.mjs";

const out = process.argv[2] ?? "dist/pages";
mkdirSync(out, { recursive: true });

const result = await build({
  metafile: true,
  entryPoints: ["src/builder/main.ts"],
  bundle: true,
  minify: true,
  write: false,
  target: ["chrome100", "safari15", "firefox100"],
  format: "iife",
  loader: { ".yaml": "text" },
  define: { __IN_APP__: "false" },
  logLevel: "warning",
});
const js = result.outputFiles[0].text;

const image = (name) => `data:image/png;base64,${readFileSync(`node_modules/leaflet/dist/images/${name}`).toString("base64")}`;
const leaflet = readFileSync("node_modules/leaflet/dist/leaflet.css", "utf8")
  .replace(/url\(images\/([\w-]+\.png)\)/g, (_, name) => `url(${image(name)})`);
const css = readFileSync("src/builder/builder.css", "utf8");

let html = readFileSync("src/builder/index.html", "utf8");
const swap = (tag, replacement) => {
  if (!html.includes(tag)) throw new Error(`index.html has no ${tag}`);
  html = html.replace(tag, () => replacement);
};
swap('<link rel="stylesheet" href="leaflet.css">', `<style>\n${leaflet}\n</style>`);
swap('<link rel="stylesheet" href="builder.css">', `<style>\n${css}\n</style>`);
// One file, so the notices go inside it; the Builder's Open-source licenses shows them.
const notices = thirdPartyNotices([result.metafile]).replace(/<\/(script)/gi, "<\\/$1");
swap('<script src="builder.js"></script>', `<script type="text/plain" id="third-party-notices">\n${notices}\n</script>\n<script src="builder.js"></script>`);
// "</script" inside the bundle would end the inline script early.
swap('<script src="builder.js"></script>', `<script>\n${js.replace(/<\/(script)/gi, "<\\/$1")}\n</script>`);

writeFileSync(`${out}/index.html`, html);
console.log(`Scenario Builder built into ${out}/index.html (${Math.round(html.length / 1024)} KB)`);
