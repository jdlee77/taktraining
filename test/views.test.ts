import { describe, expect, it } from "vitest";
import { dataSyncNamesFor, DataSync, MemoryTokens, scenarioDataSyncs, viewDataSyncName } from "../src/datasync.ts";
import { NodeTakApi } from "../src/node/tak-api.ts";
import { Run, RunPlayer } from "../src/run.ts";
import { parseScenario, viewSuffix } from "../src/scenario.ts";
import { fakeTakApi } from "./support/fake-tak.ts";

const fire = parseScenario(`
version: 6
name: Structure fire
placement: fixed
views:
  - { id: command, name: Command }
  - { id: incident, name: Battalion chief }
  - { id: company, name: Company }
actors:
  - id: engine1
    callsign: E1
    type: a-f-G-U-C
    views: [incident, company]
    path: { speed: 10, points: [{ lat: 27.95, lon: -82.46 }, { lat: 27.951, lon: -82.46 }] }
  - id: bc
    callsign: BC1
    type: a-f-G-U-C
    path: { speed: 1, points: [{ lat: 27.95, lon: -82.461 }] }
timeline:
  - at: 0
    marker: { id: fire, callsign: FIRE, position: { lat: 27.951, lon: -82.46 } }
  - at: 0
    marker: { id: hydrant, callsign: HYD, position: { lat: 27.951, lon: -82.461 }, views: [company], until: 20 }
  - at: 5
    chat: { id: sizeup, from: bc, text: "Working fire", views: [command, incident] }
  - at: 5
    alert: { id: mayday, actor: engine1, kind: "911", views: [incident], until: 30 }
`);

const names = { command: "Fire-Command", incident: "Fire-BattalionChief", company: "Fire-Company" };
const dests = (xml: string) => [...xml.matchAll(/<dest mission="([^"]+)"\/>/g)].map((m) => m[1]);
const now = new Date("2026-12-14T12:00:00Z");

describe("Views", () => {
  it("names each View's Data Sync after the Scenario's", () => {
    expect(viewSuffix("Battalion chief")).toBe("BattalionChief");
    expect(viewDataSyncName("TAKTrainingFire", { name: "Higher HQ" })).toBe("TAKTrainingFire-HigherHQ");
    expect(dataSyncNamesFor(fire, "Fire").map((d) => d.name)).toEqual(Object.values(names));
    expect(dataSyncNamesFor(parseScenario("name: X\nplacement: fixed\n"), "X")).toEqual([{ name: "X" }]);
  });

  it("sends each item to its Views' Data Syncs, and to every View when it names none", () => {
    const sent: string[] = [];
    const created: [string, string[]][] = [];
    const run = new Run(fire, (x) => sent.push(x), { id: "r", viewDataSyncs: names, onCreated: (uid, to) => created.push([uid, to]) });
    run.advanceTo(6, now);
    const by = (uid: string) => sent.filter((x) => x.includes(`uid="taktraining.r.${uid}"`)).map(dests);
    expect(by("engine1")[0]).toEqual(["Fire-BattalionChief", "Fire-Company"]);
    expect(by("bc")[0]).toEqual(Object.values(names));
    expect(by("fire")[0]).toEqual(Object.values(names));
    expect(by("hydrant")[0]).toEqual(["Fire-Company"]);
    expect(by("mayday")[0]).toEqual(["Fire-BattalionChief"]);
    expect(dests(sent.find((x) => x.includes("Working fire"))!)).toEqual(["Fire-Command", "Fire-BattalionChief"]);
    expect(Object.fromEntries(created)["taktraining.r.hydrant"]).toEqual(["Fire-Company"]);

    // Removed and reset items are deleted from the same Data Syncs.
    sent.length = 0;
    run.advanceTo(21, now);
    expect(dests(sent.find((x) => x.includes('<link uid="taktraining.r.hydrant"'))!)).toEqual(["Fire-Company"]);
    sent.length = 0;
    run.reset(now);
    const deleteOf = (uid: string) => sent.find((x) => x.includes('type="t-x-d-d"') && x.includes(`<link uid="taktraining.r.${uid}"`))!;
    expect(dests(deleteOf("engine1"))).toEqual(["Fire-BattalionChief", "Fire-Company"]);
    expect(dests(deleteOf("fire"))).toEqual(Object.values(names));
  });

  it("refuses Views that aren't set up, and names that would clash", () => {
    const base = "name: X\nplacement: fixed\n";
    const marker = (views: string) => `timeline:\n  - at: 0\n    marker: { id: m, callsign: M, position: { lat: 1, lon: 1 }, views: ${views} }\n`;
    expect(() => parseScenario(base + marker("[command]"))).toThrow(/no Views to show it in/);
    expect(() => parseScenario(base + "views: [{ id: a, name: A }]\n" + marker("[b]"))).toThrow(/there's no View "b"/);
    expect(() => parseScenario(base + "views: [{ id: a, name: Fire crew }, { id: b, name: fire-crew }]\n")).toThrow(/share the Data Sync name ending "-FireCrew"/);
    expect(() => new Run(fire, () => {}, { viewDataSyncs: { command: "C" } })).toThrow(/no Data Sync for the Views Battalion chief, Company/);
  });

  it("creates one Data Sync per View and keeps each up to date", async () => {
    const api = await fakeTakApi();
    const tokens = new MemoryTokens();
    const dataSyncs = scenarioDataSyncs(fire, "Fire", (n) => new DataSync(n, new NodeTakApi(api.url), "tablet-1", tokens));
    const sent: string[] = [];
    const player = new RunPlayer(fire, (x) => sent.push(x), { id: "r", dataSyncs, tickMs: 60_000 });
    await player.start();
    expect([...api.dataSyncs.keys()]).toEqual(Object.values(names));
    expect([...player.dataSyncsFound.values()]).toEqual(["created", "created", "created"]);
    expect(player.dataSyncNames).toEqual(Object.values(names));
    // One identity message for the connection, before anything else.
    expect(sent.filter((x) => x.includes('uid="tablet-1"'))).toHaveLength(1);
    await player.reset(); // flushes the queued adds, then removes them
    expect([...api.dataSyncs.values()].every((items) => items.size === 0)).toBe(true);
    const adds = api.log.filter((l) => l.startsWith("PUT") && l.endsWith("/contents"));
    // bc and fire go to all three, engine1 to two, hydrant only to Company: 3 + 3 + 2 + 1.
    expect(adds).toHaveLength(9);
    api.close();
  });
});

describe("Views in the Builder's draft", async () => {
  const { fromScenario, toYaml, newDraft } = await import("../src/builder/draft.ts");

  it("round-trips Views and each item's Views through scenario.yaml", () => {
    const draft = fromScenario(fire, { lat: 0, lon: 0 });
    expect(draft.views.map((v) => v.id)).toEqual(fire.views.map((v) => v.id));
    const again = parseScenario(toYaml(draft));
    expect(again.version).toBe(6);
    expect(again.views).toEqual(fire.views);
    expect(again.actors.map((a) => a.views)).toEqual(fire.actors.map((a) => a.views));
    expect(again.timeline.map((e) => JSON.stringify(e).includes('"views"'))).toEqual(fire.timeline.map((e) => JSON.stringify(e).includes('"views"')));
  });

  it("writes an older format without Views, and drops Views that cover everything or no longer exist", () => {
    const d = newDraft("Plain");
    d.markers.push({ id: "m", callsign: "M", type: "b-m-p-s-m", lat: 1, lon: 1, at: 0 });
    expect(parseScenario(toYaml(d)).version).toBeLessThan(6);

    d.views = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
    d.markers[0].views = ["a", "b", "gone"];
    const s = parseScenario(toYaml(d));
    expect(s.version).toBe(6);
    expect(JSON.stringify(s.timeline[0])).not.toContain("views");
    d.markers[0].views = ["b", "gone"];
    expect(parseScenario(toYaml(d)).timeline[0]).toMatchObject({ marker: { views: ["b"] } });
  });
});
