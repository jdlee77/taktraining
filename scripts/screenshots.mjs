// Takes the README's screenshots of the Scenario Builder (web) and the Presenter app's
// screens, into docs/images. Build first: npm run build:builder && npm run build:web.
// The app's screens are the pages bundled in the APK (assets/www), shown at a 10-inch
// tablet's size; the console's stand-in for the tablet's TAK Server connection is used.
// Needs the internet for map tiles.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const root = new URL("..", import.meta.url).pathname;
const OUT = join(root, "docs/images");
const draft = JSON.parse(await readFile(join(root, "scripts/fixtures/downtown-pursuit.draft.json"), "utf8"));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".txt": "text/plain" };
function serve(dir) {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
    try {
      const body = await readFile(join(dir, path));
      res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

const web = await serve(join(root, "dist/builder"));
const app = await serve(join(root, "android/app/src/main/assets/www"));
const browser = await chromium.launch();
const errors = [];

async function context(size) {
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 2 });
  await ctx.addInitScript((d) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("taktraining.builder.drafts", JSON.stringify({ [d.id]: d }));
    localStorage.setItem("taktraining.builder.current", d.id);
  }, draft);
  return ctx;
}
async function open(ctx, url) {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(url);
  await page.waitForTimeout(2500);
  return page;
}
const hideToast = (page) => page.evaluate(() => { const t = document.getElementById("toast"); if (t) t.hidden = true; });
async function shot(page, name) {
  await page.waitForTimeout(1500); // map tiles
  await page.screenshot({ path: join(OUT, name), type: "jpeg", quality: 85 });
  console.log("wrote docs/images/" + name);
}
async function playheadTo(page, text) {
  // Click along the ruler until the clock reads at least `text` (+MM:SS).
  const r = await page.locator("#ruler").boundingBox();
  const want = text.slice(1).split(":").reduce((a, b) => a * 60 + Number(b), 0);
  const total = (await page.textContent("#clock")).split("/")[1].trim().slice(1).split(":").reduce((a, b) => a * 60 + Number(b), 0);
  await page.mouse.click(r.x + r.width * Math.min(0.99, want / total), r.y + r.height - 2);
  await page.waitForTimeout(400);
}

// The web Builder: a finished Scenario mid-preview.
{
  const ctx = await context({ width: 1440, height: 900 });
  const page = await open(ctx, web.url + "builder.html");
  await page.click('[data-tab="items"]');
  await page.locator('#items li:has-text("In Contact")').first().click();
  await page.waitForTimeout(600);
  await hideToast(page);
  await shot(page, "builder.jpg");

  // The wizard's first step.
  await page.click("#drafts");
  await page.click("#wizard-draft");
  await page.waitForTimeout(600);
  await shot(page, "builder-wizard.jpg");
  await ctx.close();
}

// The symbol picker, on fire resources.
{
  const ctx = await context({ width: 1440, height: 900 });
  const page = await open(ctx, web.url + "builder.html");
  await page.click('[data-tab="items"]');
  await page.click("#add-actor");
  await page.selectOption("#symbol-dimension", "icons:Fire");
  await page.waitForTimeout(800);
  await shot(page, "builder-symbols.jpg");
  await ctx.close();
}

// The Builder on a phone: three screens side by side.
{
  const ctx = await browser.newContext({ ...devices["iPhone 14"] });
  await ctx.addInitScript((d) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("taktraining.builder.drafts", JSON.stringify({ [d.id]: d }));
    localStorage.setItem("taktraining.builder.current", d.id);
  }, draft);
  const page = await open(ctx, web.url + "builder.html");
  const screens = [];
  const grab = async () => {
    await page.waitForTimeout(1500);
    await hideToast(page);
    screens.push((await page.screenshot({ type: "png" })).toString("base64"));
  };
  await page.click('[data-ptab="items"]');
  await page.locator('#items li:has-text("In Contact")').first().click();
  await page.click('[data-ptab="map"]');
  await grab();
  await page.click('[data-ptab="items"]');
  await page.locator('#items li:has-text("AIR-1")').first().click();
  await grab();
  await page.click('[data-ptab="timeline"]');
  await grab();
  const strip = await browser.newPage({ viewport: { width: 1520, height: 860 }, deviceScaleFactor: 2 });
  await strip.setContent(`<body style="margin:0;background:#0b0f12;display:flex;gap:24px;justify-content:center;align-items:center;height:100vh">${screens
    .map((b) => `<img src="data:image/png;base64,${b}" style="height:800px;border-radius:28px;border:6px solid #2a3540">`).join("")}</body>`);
  await strip.waitForTimeout(300);
  await strip.screenshot({ path: join(OUT, "builder-phone.jpg"), type: "jpeg", quality: 85 });
  console.log("wrote docs/images/builder-phone.jpg");
  await strip.close();
  await ctx.close();
}

// The Presenter app: its Build screen, then the console playing the same Scenario.
{
  const ctx = await context({ width: 1280, height: 800 });
  const page = await open(ctx, app.url + "builder.html");
  await page.click("#add-to-library");
  await page.waitForTimeout(400);
  await hideToast(page);
  await page.click('[data-tab="items"]');
  await shot(page, "app-build.jpg");

  await page.click("#to-presenter");
  await page.waitForTimeout(2000);
  await page.click("#enroll");
  await page.waitForTimeout(500);
  await page.locator('#scenarios label:has-text("Downtown pursuit")').click();
  await page.waitForTimeout(500);
  await page.click("#start");
  await page.waitForTimeout(500);
  await page.locator('.speed label:has-text("10×")').click();
  await page.waitForTimeout(19000); // about +03:10 at 10×
  // The log's note about the stand-in server only appears outside the app.
  await page.evaluate(() => document.querySelectorAll("#log li").forEach((li) => /simulated TAK Server/.test(li.textContent) && li.remove()));
  // Tapping 10× scrolls the page; show the whole screen with the Scenario list and Run controls.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    const aside = document.querySelector("aside");
    aside.scrollTop = document.getElementById("scenario-section").offsetTop - aside.offsetTop - 8;
  });
  await shot(page, "app-console.jpg");
  await page.click("#reset");
  await page.waitForTimeout(1000);
  await ctx.close();
}

await browser.close();
web.server.close();
app.server.close();
if (errors.length) {
  console.error("page errors:", errors);
  process.exit(1);
}
