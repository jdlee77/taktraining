import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromScenario, newDraft, toPreviewScenario, toYaml, uniqueId, type Draft } from "../src/builder/draft.ts";
import { History } from "../src/builder/history.ts";
import { findIssues } from "../src/builder/issues.ts";
import { simplify } from "../src/builder/simplify.ts";
import {
  CATALOGUE, cotType, describeType, findSymbol, parseCotType, PINNED, searchSymbols, sidcFor, withAffiliation,
} from "../src/builder/symbols.ts";
import { distance, resolve } from "../src/geo.ts";
import { parseScenario } from "../src/scenario.ts";
import { snapshotAt } from "../src/snapshot.ts";
import { readScenarioZip, writeScenarioZip } from "../src/zip.ts";

const home = { lat: 27.95, lon: -82.46 };
const at = (east: number, north: number) => resolve({ east, north }, home);

function sampleDraft(): Draft {
  const d = newDraft("Night convoy");
  d.sides = [{ id: "convoy", name: "Convoy", color: "#3fa7ff" }];
  d.actors.push({
    id: "lead",
    callsign: "LEAD",
    type: "a-f-G-E-V",
    appear: 30,
    side: "convoy",
    team: { role: "Team Lead", color: "Cyan" },
    path: { speed: 10, end: "reverse", points: [{ ...at(0, 0) }, { ...at(500, 0), wait: 60, speed: 5 }, { ...at(500, 500) }] },
  });
  d.actors.push({
    id: "uav",
    callsign: "RAVEN",
    type: "a-f-A-M-F-Q",
    appear: 0,
    path: { speed: 40, end: "loop", points: [{ ...at(-200, -200) }, { ...at(800, -200) }, { ...at(800, 800) }] },
  });
  d.markers.push({ id: "cp", callsign: "CP 1", type: "b-m-p-c", ...at(500, 0), at: 10, until: 600, side: "convoy" });
  d.cues.push({ id: "c1", name: "Convoy halts", at: 80 });
  return d;
}

describe("symbols", () => {
  it("covers the whole 2525C warfighting set, air included", () => {
    expect(CATALOGUE.length).toBeGreaterThan(860);
    expect(searchSymbols("uav")[0]).toMatchObject({ dimension: "A", fn: "MFQ" });
    expect(searchSymbols("helicopter").some((s) => s.fn === "MH")).toBe(true);
    expect(searchSymbols("hostile ambulance")).toEqual([]); // Affiliation is chosen separately
    for (const [dim, fn] of PINNED) expect(CATALOGUE.some((s) => s.dimension === dim && s.fn === fn), `${dim} ${fn}`).toBe(true);
  });

  it("turns symbols into CoT types and back", () => {
    expect(cotType("h", "A", "MFQ")).toBe("a-h-A-M-F-Q");
    expect(parseCotType("a-h-A-M-F-Q")).toEqual({ affiliation: "h", dimension: "A", fn: "MFQ" });
    expect(parseCotType("b-m-p-s-m")).toBeNull();
    expect(withAffiliation("a-f-G-U-C-I", "n")).toBe("a-n-G-U-C-I");
    expect(sidcFor("a-f-A-M-F-Q")).toBe("SFAPMFQ--------");
    expect(sidcFor("a-h-G-I-B")).toBe("SHGPIB----H----"); // installations get their frame modifier
    expect(sidcFor("b-m-p-s-m")).toBeNull();
    expect(findSymbol("a-u-G-E-V-U-A")?.name).toBe("Ambulance");
    expect(describeType("a-h-A-M-F-Q")).toBe("Hostile · Air · Drone (RPV/UA)");
    expect(describeType("b-m-p-w")).toBe("Waypoint");
  });
});

describe("drawing Paths", () => {
  it("keeps a freehand stroke within the tolerance with far fewer points", () => {
    const stroke = Array.from({ length: 400 }, (_, i) => at(i * 2, 30 * Math.sin(i / 40)));
    const kept = simplify(stroke, 5);
    expect(kept.length).toBeLessThan(40);
    expect(kept[0]).toEqual(stroke[0]);
    expect(kept.at(-1)).toEqual(stroke.at(-1));
    const straight = simplify([at(0, 0), at(50, 0.5), at(100, 0)], 5);
    expect(straight).toHaveLength(2);
  });
});

describe("drafts", () => {
  it("export to a Scenario the Presenter app plays, and open again unchanged", () => {
    const d = sampleDraft();
    const yaml = toYaml(d);
    expect(yaml).toContain("version: 2");
    expect(yaml).toMatch(/- \{ lat: 27\.95, lon: -82\.46 \}/); // one waypoint per line
    expect(yaml).toContain('appear: "+00:30"');
    const s = parseScenario(yaml);
    expect(s.actors[0].path.points[1]).toMatchObject({ wait: 60, speed: 5 });
    expect((s.timeline[0] as { marker: { until?: number } }).marker.until).toBe(600);

    const back = fromScenario(s, { lat: 0, lon: 0 });
    expect(back.sides).toEqual(d.sides);
    expect(back.actors[0].side).toBe("convoy");
    expect(back.markers[0].side).toBe("convoy");
    expect(back.actors[0].team).toEqual({ role: "Team Lead", color: "Cyan" });
    expect(toYaml({ ...back, id: d.id, updated: d.updated, cues: back.cues.map((c, i) => ({ ...c, id: d.cues[i].id })) })).toBe(yaml);
  });

  it("export a relocatable Scenario around its design Anchor", () => {
    const d = { ...sampleDraft(), placement: "relocatable" as const, anchor: home };
    const s = parseScenario(toYaml(d));
    expect(s.actors[0].path.points[1]).toMatchObject({ east: 500, north: 0 });
    // Opened again, it's placed back around its design Anchor.
    const back = fromScenario(s, { lat: 0, lon: 0 });
    expect(distance(back.actors[0].path.points[1], at(500, 0))).toBeLessThan(0.2);
    // Without one, it goes where the Builder puts it.
    const { builder: _, ...withoutAnchor } = s;
    const placed = fromScenario(withoutAnchor, { lat: 10, lon: 10 });
    expect(placed.anchor).toEqual({ lat: 10, lon: 10 });
  });

  it("travel as zip files", () => {
    const yaml = toYaml(sampleDraft());
    const zip = readScenarioZip("night-convoy.zip", writeScenarioZip("night-convoy", yaml));
    expect(zip.key).toBe("night-convoy");
    expect(zip.text).toBe(yaml);
    expect(() => readScenarioZip("x.zip", new Uint8Array([1, 2, 3]))).toThrow(/isn't a zip/);
  });

  it("preview the same way a Run plays", () => {
    const s = toPreviewScenario(sampleDraft());
    expect(snapshotAt(s, 5, undefined).actors.map((a) => a.id)).toEqual(["uav"]);
    const later = snapshotAt(s, 30 + 50 + 10, undefined); // waiting at the checkpoint
    const lead = later.actors.find((a) => a.id === "lead")!;
    expect(lead.speed).toBe(0);
    expect(distance(lead.position, at(500, 0))).toBeLessThan(1);
    expect(later.markers.map((m) => m.id)).toEqual(["cp"]);
    expect(snapshotAt(s, 600, undefined).markers).toEqual([]);
  });

  it("make readable unique ids", () => {
    expect(uniqueId("ALPHA 1", ["alpha-1"])).toBe("alpha-1-2");
    expect(uniqueId("!!!", [])).toBe("item");
  });
});

describe("issues", () => {
  it("finds nothing wrong with a good draft", () => {
    expect(findIssues(sampleDraft())).toEqual([]);
  });

  it("blocks export on errors and points at the item", () => {
    const d = sampleDraft();
    d.actors[1].path.points = [];
    d.markers[0].until = 5;
    d.cues.push({ id: "c2", name: "convoy HALTS", at: 90 });
    const errors = findIssues(d).filter((i) => i.level === "error");
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ itemId: "uav", message: expect.stringMatching(/no Path/) }),
        expect.objectContaining({ itemId: "cp", message: expect.stringMatching(/removed before it appears/) }),
        expect.objectContaining({ itemId: "c2", message: expect.stringMatching(/Two Cues/) }),
      ]),
    );
  });

  it("warns about impossible speeds, shared callsigns, quiet stretches and late Cues", () => {
    const d = sampleDraft();
    d.actors[0].path.points[2].speed = 200; // 720 km/h for a truck
    d.markers[0].callsign = "LEAD";
    d.markers.push({ id: "late", callsign: "LATE", type: "b-m-p-w", ...at(0, 0), at: 3 * 3600 });
    const issues = findIssues(d);
    const text = issues.map((i) => `${i.level}: ${i.message}`).join("\n");
    expect(text).toMatch(/warning: LEAD moves at 720 km\/h/);
    expect(text).toMatch(/warning: 2 items are called LEAD/);
    expect(text).toMatch(/warning: Nothing happens from \+\d+:\d+ to \+3:00:00/);
    expect(text).toMatch(/warning: The Scenario runs for \+3:00:00/);

    const late = sampleDraft();
    late.cues.push({ id: "c9", name: "Too late", at: 99999 });
    expect(findIssues(late)).toEqual([expect.objectContaining({ level: "error", itemId: "c9" })]);
  });
});

describe("air Actors, timing and convoys", () => {
  function airDraft(): Draft {
    const d = sampleDraft();
    d.actors[1].path.points[0].alt = 150;
    d.actors[1].path.points[1].orbit = { radius: 300, duration: 120, direction: "counterclockwise" };
    d.actors[0].path.points[2].arrive = 200;
    d.actors.push({ id: "two", callsign: "TWO", type: "a-f-G-E-V", appear: 0, follow: { actor: "lead", delay: 6 }, path: { speed: 1, end: "hold", points: [] } });
    return d;
  }

  it("export in format 3 and open again unchanged", () => {
    const d = airDraft();
    const yaml = toYaml(d);
    expect(yaml).toContain("version: 3");
    expect(yaml).toContain("follow:\n      actor: lead\n      delay: 6");
    const s = parseScenario(yaml);
    expect(s.actors[2]).toMatchObject({ appear: 36, follow: { actor: "lead", delay: 6 } });
    expect(s.actors[1].path.points[1].orbit).toEqual({ radius: 300, duration: 120, direction: "counterclockwise" });
    const back = fromScenario(s, home);
    expect(back.actors[2].path.points).toEqual([]);
    expect(back.actors[2].follow).toEqual({ actor: "lead", delay: 6 });
    expect(back.actors[0].path.points[2].arrive).toBe(200);
    expect(toYaml({ ...back, id: d.id, updated: d.updated, cues: back.cues.map((c, i) => ({ ...c, id: d.cues[i].id })) })).toBe(yaml);
    expect(findIssues(d)).toEqual([]);
  });

  it("flags Followers without a leader or in a circle, arrivals that are too soon, and flying below sea level", () => {
    const d = airDraft();
    d.actors[1].path.points[2].alt = -10;
    d.actors[0].path.points[2].arrive = 40;
    let text = findIssues(d).map((i) => `${i.level}: ${i.message} [${i.itemId}]`).join("\n");
    expect(text).toMatch(/error: LEAD can't reach waypoint 3 by \+00:40: that's too soon. \[lead\]/);
    expect(text).toMatch(/warning: RAVEN is below sea level at waypoint 3/);

    const circle = airDraft();
    circle.actors[0].follow = { actor: "two", delay: 3 };
    text = findIssues(circle).map((i) => i.message).join("\n");
    expect(text).toMatch(/LEAD and TWO follow each other round in a circle/);
    const orphan = airDraft();
    orphan.actors[2].follow = { actor: "gone", delay: 3 };
    expect(findIssues(orphan)[0].message).toMatch(/TWO follows an Actor that's been deleted/);
  });
});

describe("undo", () => {
  it("steps back and forward through changes", () => {
    const h = new History<{ n: number }>();
    let state = { n: 1 };
    h.record(state);
    state = { n: 2 };
    h.record(state);
    state = { n: 3 };
    state = h.undo(state)!;
    expect(state).toEqual({ n: 2 });
    state = h.undo(state)!;
    expect(state).toEqual({ n: 1 });
    expect(h.undo(state)).toBeUndefined();
    state = h.redo(state)!;
    expect(state).toEqual({ n: 2 });
    h.record(state);
    expect(h.canRedo).toBe(false);
  });
});

describe("the sample Scenario", () => {
  it("opens in the Builder and exports without issues", () => {
    const s = parseScenario(readFileSync("scenarios/convoy-demo/scenario.yaml", "utf8"));
    const d = fromScenario(s, home);
    expect(findIssues(d).filter((i) => i.level === "error")).toEqual([]);
    expect(parseScenario(toYaml(d)).actors[0].path.points[2]).toMatchObject({ east: 300, north: 300, wait: 20 });
  });
});

describe("public safety symbols", () => {
  it("are all 2525C symbols TAK Clients draw, each listed once (the fire stand-ins aside)", async () => {
    const { PUBLIC_SAFETY } = await import("../src/builder/public-safety.ts");
    const { CATALOGUE, sidcFor, cotType } = await import("../src/builder/symbols.ts");
    const seen = new Set<string>();
    for (const g of PUBLIC_SAFETY) {
      expect(g.entries.length).toBeGreaterThan(0);
      for (const x of g.entries) {
        expect(CATALOGUE.some((s) => s.dimension === x.dimension && s.fn === x.fn), `${g.id} ${x.label}`).toBe(true);
        expect(sidcFor(cotType("f", x.dimension, x.fn))).toMatch(/^SF/);
        if (g.id === "fire") continue;
        const key = x.dimension + x.fn;
        expect(seen.has(key), `${x.label} listed twice`).toBe(false);
        seen.add(key);
      }
    }
    expect(seen.size).toBeGreaterThan(100);
  });

  it("are found by the words public safety Authors use", async () => {
    const { searchPublicSafety, NOT_YET } = await import("../src/builder/public-safety.ts");
    const labels = (q: string) => searchPublicSafety(q).map((r) => r.entry.label);
    expect(labels("sheriff")).toContain("Police unit");
    expect(labels("ems")).toContain("Ambulance");
    expect(labels("swat")).toContain("Tactical team (infantry)");
    expect(labels("bomb")).toContain("Bomb squad (EOD)");
    expect(labels("hazmat")).toContain("Decontamination unit");
    expect(labels("sar drone")).toEqual(["Search and rescue drone"]);
    expect(labels("fire engine")[0]).toBe("Fire engine (utility vehicle)");
    expect(labels("wildfire tanker")).toContain("Air tanker");
    expect(labels("helitack")).toEqual(["Helitack / water-drop helicopter"]);
    expect(NOT_YET.test("fire engine")).toBe(true);
    expect(NOT_YET.test("police")).toBe(false);
  });
});

describe("Routes, Shapes, alerts and Chat Messages in drafts", () => {
  const make = async () => {
    const { newDraft } = await import("../src/builder/draft.ts");
    const d = newDraft("Content");
    d.actors.push({ id: "lead", callsign: "LEAD", type: "a-f-G-U-C", appear: 0, path: { speed: 10, end: "hold", points: [{ lat: 27.95, lon: -82.46 }, { lat: 27.95, lon: -82.45 }] } });
    d.routes.push({ id: "msr", name: "MSR", points: [{ lat: 27.95, lon: -82.46, name: "SP" }, { lat: 27.95, lon: -82.45 }], method: "driving", direction: "infil", color: "#ffffff", at: 0, fromPath: "lead" });
    d.shapes.push({ id: "zone", kind: "circle", label: "Zone", points: [{ lat: 27.95, lon: -82.455 }], radius: 150, color: "#ff0000", fill: "#ff0000", opacity: 0.3, at: 10, until: 300 });
    d.shapes.push({ id: "pl", kind: "line", points: [{ lat: 27.94, lon: -82.46 }, { lat: 27.94, lon: -82.45 }], color: "#ff0000", fill: "#ff0000", opacity: 0.3, at: 0 });
    d.alerts.push({ id: "help", actor: "lead", kind: "ring-the-bell", at: 20, until: 40 });
    d.chats.push({ id: "hi", from: "lead", text: "Moving", at: 5 });
    return d;
  };

  it("round-trip through scenario.yaml as format 4", async () => {
    const { toYaml, fromScenario } = await import("../src/builder/draft.ts");
    const d = await make();
    const yaml = toYaml(d);
    expect(yaml).toContain("version: 4");
    const s = parseScenario(yaml);
    const line = s.timeline.find((e) => "shape" in e && e.shape.kind === "line") as { shape: { fill?: string } };
    expect(line.shape.fill).toBeUndefined(); // lines have no fill
    expect(s.timeline.map((e) => Object.keys(e)[1])).toEqual(["route", "shape", "chat", "shape", "alert"]);
    const back = fromScenario(s, { lat: 0, lon: 0 });
    expect(back.routes[0]).toMatchObject({ name: "MSR", fromPath: "lead", points: [{ name: "SP" }, {}] });
    expect(back.shapes.map((x) => x.kind)).toEqual(["line", "circle"]); // in time order
    expect(back.shapes[1]).toMatchObject({ radius: 150, until: 300, fill: "#ff0000" });
    expect(back.alerts[0]).toMatchObject({ actor: "lead", kind: "ring-the-bell", at: 20, until: 40 });
    expect(back.chats[0]).toMatchObject({ from: "lead", text: "Moving", at: 5 });
  });

  it("stay on format 2 or 3 when unused, and old drafts upgrade", async () => {
    const { toYaml, upgradeDraft } = await import("../src/builder/draft.ts");
    const d = await make();
    d.routes = []; d.shapes = []; d.alerts = []; d.chats = [];
    expect(toYaml(d)).toContain("version: 2");
    const old = { ...d } as Partial<typeof d>;
    delete old.routes; delete old.chats;
    const up = upgradeDraft(old as typeof d);
    expect(up.routes).toEqual([]);
    expect(up.chats).toEqual([]);
  });

  it("are checked by Issues", async () => {
    const { findIssues } = await import("../src/builder/issues.ts");
    const d = await make();
    expect(findIssues(d).filter((i) => i.level === "error")).toEqual([]);
    d.actors[0].path.points[1].lat += 0.01;
    expect(findIssues(d).map((i) => i.message)).toContainEqual(expect.stringMatching(/MSR was made from LEAD's Path, which has changed/));
    d.chats[0].text = "";
    d.alerts[0].until = 10;
    d.shapes[0].points = [];
    const messages = findIssues(d).map((i) => i.message);
    expect(messages).toContainEqual(expect.stringMatching(/Chat Message from LEAD has no text/));
    expect(messages).toContainEqual(expect.stringMatching(/alert is cancelled before it starts/));
    expect(messages).toContainEqual(expect.stringMatching(/Zone isn't finished/));
    d.actors = [];
    expect(findIssues(d).map((i) => i.message)).toContainEqual(expect.stringMatching(/alert is from an Actor that's been deleted/));
  });
});
