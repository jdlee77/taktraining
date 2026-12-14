// The Builder's phone layout, in a real browser at phone sizes. Skipped where Playwright
// isn't installed (it isn't a dependency): run it where it is, e.g. a development machine.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Playwright isn't a dependency, so it has no types here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Playwright = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;
let playwright: Playwright | undefined;
try {
  playwright = createRequire(import.meta.url)("playwright") as Playwright;
} catch {
  playwright = undefined;
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

describe.skipIf(!playwright)("the Builder on a phone", () => {
  let dir: string;
  let server: Server;
  let url: string;
  let browser: Playwright;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "builder-phone-"));
    execFileSync(process.execPath, ["scripts/build-builder.mjs", dir], { stdio: "ignore" });
    server = createServer((req, res) => {
      const path = normalize(decodeURIComponent(new URL(req.url!, "http://x").pathname)).replace(/^\/+/, "") || "builder.html";
      try {
        res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(readFileSync(join(dir, path)));
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/builder.html`;
    browser = await playwright!.chromium.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    server?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function open(device: string) {
    const context = await browser.newContext({ ...playwright!.devices[device] });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    page.on("dialog", (d: { accept(): Promise<void> }) => void d.accept());
    // Stay offline: no map tiles or routing.
    await page.route("**/*", (route: Playwright) => (route.request().url().startsWith(url.replace("builder.html", "")) ? route.continue() : route.abort()));
    await page.goto(url);
    await page.waitForSelector("#phone-nav");
    return { page, context, errors };
  }

  const fits = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const inView = (page: Page, selector: string) =>
    page.evaluate((s: string) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
    }, selector);

  for (const device of ["iPhone SE", "Pixel 7", "iPhone 14 landscape"]) {
    it(`reaches every part of the Builder on a ${device}`, async () => {
      const { page, context, errors } = await open(device);
      expect(await page.evaluate(() => document.body.classList.contains("phone"))).toBe(true);
      expect(await fits(page)).toBe(true);
      expect(await page.evaluate(() => document.querySelector("header")!.getBoundingClientRect().height)).toBeLessThan(70);

      // The sample, then each tab of the bar.
      await page.click("#start-sample");
      await page.click('#phone-nav [data-ptab="items"]');
      expect(await inView(page, "#add-actor")).toBe(true);
      await page.locator("#items li:not(.item-group)").first().click();
      expect(await page.evaluate(() => document.body.dataset.ptab)).toBe("selected");
      expect(await inView(page, "#editor input")).toBe(true);
      await page.click('#phone-nav [data-ptab="scenario"]');
      expect(await inView(page, "#description")).toBe(true);
      await page.click('#phone-nav [data-ptab="timeline"]');
      expect(await page.locator("#event-list li").count()).toBeGreaterThan(0);
      expect(await inView(page, "#event-list li")).toBe(true);
      await page.click('#phone-nav [data-ptab="map"]');
      expect(await page.locator("aside").isVisible()).toBe(false);
      expect(await page.locator("#event-list").isVisible()).toBe(false);

      // The ⋯ menu holds the header's buttons; dialogs fill the screen.
      await page.click("#phone-menu");
      expect(await inView(page, "#export")).toBe(true);
      await page.click("#settings");
      expect(await page.locator("#phone-menu").getAttribute("aria-expanded")).toBe("false");
      expect(await inView(page, "#save-settings")).toBe(false); // below the fold, but the dialog scrolls
      expect(await page.evaluate(() => {
        const r = document.getElementById("settings-dialog")!.getBoundingClientRect();
        return Math.round(r.width) === window.innerWidth;
      })).toBe(true);
      await page.click('#settings-dialog button[value="cancel"]');

      // Choosing a map tool gets the sheet out of the way.
      await page.click('#phone-nav [data-ptab="items"]');
      await page.click('.map-tools [data-tool="measure"]');
      expect(await page.evaluate(() => document.body.dataset.sheet)).toBe("closed");

      // Buttons in the header, the tab bar and the playback bar are big enough for a finger.
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("header > * button:not([hidden]), #phone-nav button, .timeline-bar button, .map-tools button")]
          .filter((b) => b.offsetParent && b.getBoundingClientRect().height < 40)
          .map((b) => b.id || b.textContent),
      );
      expect(small).toEqual([]);
      expect(await fits(page)).toBe(true);
      expect(errors).toEqual([]);
      await context.close();
    }, 60_000);
  }

  it("keeps the side-by-side layout on a laptop", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.route("**/*", (route: Playwright) => (route.request().url().startsWith(url.replace("builder.html", "")) ? route.continue() : route.abort()));
    await page.goto(url);
    expect(await page.evaluate(() => document.body.classList.contains("phone"))).toBe(false);
    expect(await page.locator("#phone-nav").isVisible()).toBe(false);
    expect(await page.locator("aside .tabs").isVisible()).toBe(true);
    // The header's buttons all fit beside the name.
    expect(await page.evaluate(() => {
      const bar = document.querySelector("header .toolbar")!;
      return bar.scrollWidth <= bar.clientWidth + 1 && bar.getBoundingClientRect().right <= window.innerWidth;
    })).toBe(true);
    // Export KML saves a .kml file of the draft.
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#export-kml")]);
    expect(download.suggestedFilename()).toMatch(/\.kml$/);
    const kml = readFileSync(await download.path(), "utf8");
    expect(kml).toContain("<kml xmlns=\"http://www.opengis.net/kml/2.2\"");
    await context.close();
  }, 60_000);

  it("sets up Views and what each item shows in", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    page.on("dialog", (d: { accept(): Promise<void> }) => void d.accept());
    await page.route("**/*", (route: Playwright) => (route.request().url().startsWith(url.replace("builder.html", "")) ? route.continue() : route.abort()));
    await page.goto(url);
    await page.click("#start-sample");
    await page.click('aside .tabs [data-tab="scenario"]');
    await page.selectOption("#view-preset", "Fire and EMS");
    expect(await page.locator("#views li").count()).toBe(3);
    expect(await page.textContent("#views-note")).toContain("-Command");

    // Keep the first Actor out of the Command View.
    await page.click('aside .tabs [data-tab="items"]');
    const actors = await page.locator("#items li:not(.item-group)").count();
    await page.locator("#items li:not(.item-group)").first().click();
    await page.uncheck('#editor [data-key="view-command"]');
    await page.click('aside .tabs [data-tab="items"]');
    await page.selectOption("#side-filter", "view:command");
    expect(await page.locator("#items li:not(.item-group)").count()).toBe(actors - 1);

    // The exported Scenario carries the Views.
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
    const { readScenarioZip } = await import("../src/zip.ts");
    const zip = readScenarioZip(download.suggestedFilename(), readFileSync(await download.path()));
    expect(zip.scenario.version).toBe(6);
    expect(zip.scenario.views.map((v: { id: string }) => v.id)).toEqual(["command", "incident", "company"]);
    expect(zip.scenario.actors[0].views).toEqual(["incident", "company"]);
    expect(errors).toEqual([]);
    await context.close();
  }, 60_000);
});
