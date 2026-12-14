// Writes the TAK Training iconset zip (and a contact sheet to check the drawings) by
// drawing the icons in Chromium, the same way the Builder's Download iconset does.
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

// Playwright comes with the machine (it isn't a project dependency), so load it the CommonJS way.
const { chromium } = createRequire(import.meta.url)("playwright");

const out = process.argv[2] ?? "dist";
mkdirSync(out, { recursive: true });
const bundle = await build({
  stdin: {
    contents: `import { makeIconsetZip } from "./src/builder/iconset-png.ts"; import { ICONS } from "./src/iconset.ts"; window.makeIconsetZip = makeIconsetZip; window.ICONS = ICONS;`,
    resolveDir: ".",
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  write: false,
  logLevel: "warning",
});
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<!doctype html><body></body>");
await page.addScriptTag({ content: bundle.outputFiles[0].text });
const b64 = await page.evaluate(async () => {
  const bytes = await window.makeIconsetZip();
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
});
writeFileSync(`${out}/taktraining-iconset.zip`, Buffer.from(b64, "base64"));
// The contact sheet: each icon at ATAK's 32 px and at 64 px, with its name.
await page.setViewportSize({ width: 1200, height: 900 });
await page.evaluate(() => {
  document.body.style.cssText = "margin:12px;background:#9aa7b0;font:12px sans-serif;display:grid;grid-template-columns:repeat(6,1fr);gap:8px";
  for (const i of window.ICONS) {
    const d = document.createElement("div");
    d.style.cssText = "display:flex;align-items:center;gap:6px;background:#dfe6ea;padding:4px;border-radius:4px";
    const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(i.svg)}`;
    d.innerHTML = `<img src="${src}" width="32" height="32"><img src="${src}" width="64" height="64"><span>${i.label}</span>`;
    document.body.append(d);
  }
});
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/iconset-sheet.png`, fullPage: true });
await browser.close();
console.log(`Iconset written to ${out}/taktraining-iconset.zip (contact sheet: ${out}/iconset-sheet.png)`);
