// The tablet console's Data Sync controls, in a real browser against the console's
// in-browser stand-in for the app and TAK Server. Skipped where Playwright isn't installed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Playwright = any;
let playwright: Playwright | undefined;
try {
  playwright = createRequire(import.meta.url)("playwright") as Playwright;
} catch {
  playwright = undefined;
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

describe.skipIf(!playwright)("the console's Data Syncs", () => {
  let dir: string;
  let server: Server;
  let url: string;
  let browser: Playwright;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "console-"));
    execFileSync(process.execPath, ["scripts/build-web.mjs", dir], { stdio: "ignore" });
    server = createServer((req, res) => {
      const path = normalize(decodeURIComponent(new URL(req.url!, "http://x").pathname)).replace(/^\/+/, "") || "index.html";
      try {
        res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(readFileSync(join(dir, path)));
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    browser = await playwright!.chromium.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    server?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("starts in a Data Sync this tablet made but lost the token for, then archives and deletes Data Syncs", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    const answers: string[] = [];
    page.on("dialog", (d: Playwright) => void d.accept(answers.shift() ?? ""));
    await page.route("**/*", (r: Playwright) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
    await page.goto(url);
    await page.click("#enroll");
    await page.fill("#lat", "27.95");
    await page.fill("#lon", "-82.46");
    await page.press("#lon", "Tab");
    const name: string = await page.inputValue("#data-sync-name");
    await page.evaluate((n: string) => {
      const m = (window as Playwright).__takMock;
      m.dataSyncs.set(n, new Set()); // made by this tablet; its token was never saved
      m.dataSyncs.set("SomeoneElses", new Set(["x"]));
      m.creators.set("SomeoneElses", "ANDROID-other");
    }, name);
    const lastLogs = () => page.$$eval("#log li", (ls: Element[]) => ls.slice(0, 3).map((l) => l.textContent).join(" | "));

    await page.click("#start");
    await page.waitForSelector("#reset:not([disabled])");
    expect(await lastLogs()).toMatch(/taken it back.*\| .*Connecting|started in Data Sync/);
    await page.click("#reset");
    await page.waitForSelector("#start:not([disabled])");

    await page.click("#manage-data-syncs");
    await page.waitForSelector("#data-syncs-list li");
    expect(await page.$$eval("#data-syncs-list li strong", (s: Element[]) => s.map((x) => x.textContent))).toEqual(expect.arrayContaining([name, "SomeoneElses"]));

    await page.click("#data-syncs-list li:has-text('SomeoneElses') >> text=Archive");
    await page.waitForFunction(() => (window as Playwright).__takMock.saved.length === 1);
    expect(await page.evaluate(() => (window as Playwright).__takMock.saved[0].name)).toBe("SomeoneElses.zip");

    // Someone else's needs its name typed.
    answers.push("wrong");
    await page.click("#data-syncs-list li:has-text('SomeoneElses') >> text=Delete");
    await page.waitForFunction(() => document.querySelector("#data-syncs-status")?.textContent?.includes("didn't match"));
    answers.push("SomeoneElses");
    await page.click("#data-syncs-list li:has-text('SomeoneElses') >> text=Delete");
    await page.waitForFunction(() => !(window as Playwright).__takMock.dataSyncs.has("SomeoneElses"));

    await page.click(`#data-syncs-list li:has-text('${name}') >> text=Delete`);
    await page.waitForFunction((n: string) => !(window as Playwright).__takMock.dataSyncs.has(n), name);
    expect(await page.evaluate(() => (document.querySelector("#data-sync-name") as HTMLInputElement).readOnly)).toBe(false);
    expect(errors).toEqual([]);
    await page.close();
  }, 60_000);

  it("runs a Scenario with Views in one Data Sync per View", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    page.on("dialog", (d: Playwright) => void d.accept());
    const yaml = [
      "version: 6",
      "name: Structure fire",
      "placement: fixed",
      "views: [{ id: command, name: Command }, { id: incident, name: Battalion chief }, { id: company, name: Company }]",
      "actors:",
      "  - { id: e1, callsign: E1, type: a-f-G-U-C, views: [incident, company], path: { speed: 10, points: [{ lat: 27.95, lon: -82.46 }, { lat: 27.951, lon: -82.46 }] } }",
      "  - { id: bc, callsign: BC1, type: a-f-G-U-C, path: { speed: 1, points: [{ lat: 27.95, lon: -82.461 }] } }",
      "timeline:",
      "  - { at: 0, marker: { id: hyd, callsign: HYD, position: { lat: 27.951, lon: -82.461 }, views: [company] } }",
    ].join("\n");
    await page.addInitScript((text: string) => {
      if (localStorage.getItem("taktraining.imported")) return;
      localStorage.setItem("taktraining.imported", JSON.stringify({ "structure-fire": text }));
      localStorage.setItem("taktraining.selected", "structure-fire");
    }, yaml);
    await page.route("**/*", (r: Playwright) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
    await page.goto(url);
    await page.click("#enroll");
    const base = "TAKTrainingStructureFire";
    const all = [`${base}-Command`, `${base}-BattalionChief`, `${base}-Company`];
    expect(await page.$$eval("#data-sync .view-list code", (c: Element[]) => c.map((x) => x.textContent))).toEqual(all);

    await page.click("#start");
    await page.waitForSelector("#reset:not([disabled])");
    const contents = () =>
      page.evaluate((names: string[]) => names.map((n) => [...((window as Playwright).__takMock.dataSyncs.get(n) ?? [])].length), all);
    // Command sees BC1; the Battalion chief also E1; Company also the hydrant.
    await page.waitForFunction((names: string[]) => names.every((n) => (window as Playwright).__takMock.dataSyncs.has(n)), all);
    expect(await contents()).toEqual([1, 2, 3]);
    await page.click("#reset");
    await page.waitForSelector("#start:not([disabled])");
    expect(await contents()).toEqual([0, 0, 0]);

    await page.click("#delete-data-sync");
    await page.waitForFunction((names: string[]) => names.every((n) => !(window as Playwright).__takMock.dataSyncs.has(n)), all);
    expect(errors).toEqual([]);
    await page.close();
  }, 60_000);
});
