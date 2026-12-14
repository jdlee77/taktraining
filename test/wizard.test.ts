import { describe, expect, it } from "vitest";
import { actorStateAt, distance, planPath } from "../src/geo.ts";
import { parseScenario } from "../src/scenario.ts";
import { fromScenario, toPreviewScenario, toYaml } from "../src/builder/draft.ts";
import { findIssues } from "../src/builder/issues.ts";
import {
  beatsFor, buildDraft, defaultAnswers, missingPlaces, plan, summarize, WIZARD_TYPES, WizardError,
  type Snapper, type WizardAnswers, type WizardTypeId,
} from "../src/builder/wizard.ts";

const here = { lat: 27.95, lon: -82.46 };
const off = (east: number, north: number) => ({ lat: here.lat + north / 111_320, lon: here.lon + east / (111_320 * Math.cos((here.lat * Math.PI) / 180)) });

/** Every place a type asks for, tapped somewhere sensible. */
function answered(type: WizardTypeId, change: Partial<WizardAnswers> = {}): WizardAnswers {
  const a = defaultAnswers(type);
  const spots: Record<string, { lat: number; lon: number }> = {
    start: off(0, 0), end: off(1500, 1200), command: off(-400, -300), contact: off(700, 600),
    incident: off(0, 0), staging: off(-300, -300),
    cornerA: off(0, 0), cornerB: off(900, 700), base: off(-100, -100), found: off(600, 450),
    casualty: off(0, 0), hospital: off(3000, 2000), lz: off(400, 0), ambulance: off(-2000, 500),
    ignition: off(0, 0), water: off(-1500, 800),
  };
  for (const p of WIZARD_TYPES.find((t) => t.id === type)!.places) a.places[p.key] = spots[p.key];
  if (type === "custom") {
    a.custom = {
      beats: ["Start", "Contact", "End"],
      actors: [
        { callsign: "Bravo-1", kind: "unit", start: off(0, 0), end: off(800, 0), arriveBeat: "beat-2" },
        { callsign: "Raider", kind: "hostile-person", start: off(800, 300), end: off(800, 0), arriveBeat: "beat-2" },
        { callsign: "Hawk", kind: "aircraft", start: off(-3000, 0), end: off(800, 0), arriveBeat: "beat-3" },
      ],
    };
  }
  return { ...a, ...change };
}

const errors = (d: Parameters<typeof findIssues>[0]) => findIssues(d).filter((i) => i.level === "error").map((i) => i.message);

describe("the Scenario wizard", () => {
  for (const t of WIZARD_TYPES) {
    for (const extras of [{}, { air: true, alert: true }]) {
      it(`builds a ${t.name} Scenario that's ready to export${"air" in extras ? ", with air support and an alert" : ""}`, async () => {
        const a = answered(t.id, extras);
        const { draft, unsnapped } = await buildDraft(a, async (pts) => pts);
        expect(unsnapped).toEqual([]);
        expect(errors(draft)).toEqual([]);
        expect(draft.actors.length).toBeGreaterThan(0);
        expect(draft.cues.length).toBe(beatsFor(a).length);
        // It exports and reads back, answers and all.
        const back = fromScenario(parseScenario(toYaml(draft)), here);
        expect(back.actors.length).toBe(draft.actors.length);
        expect(back.wizard?.answers.type).toBe(t.id);
        // Nothing runs much past the length asked for, the air Actors' orbits aside.
        const s = toPreviewScenario(draft);
        for (const actor of s.actors) {
          const p = planPath(actor, undefined);
          const lastPin = Math.max(0, ...actor.path.points.map((q) => q.arrive ?? 0));
          expect(lastPin, actor.callsign).toBeLessThanOrEqual(a.length);
          expect(p.impossibleArrivals, actor.callsign).toEqual([]);
        }
        if ("air" in extras && t.id !== "custom") expect(draft.actors.some((x) => x.type.split("-")[2] === "A")).toBe(true);
        if ("alert" in extras && t.id !== "custom") expect(draft.alerts.length).toBe(1);
      });
    }
  }

  it("times the story: the suspect stops at its beat and the units follow behind", async () => {
    const a = answered("pursuit", { units: 3 });
    const { draft } = await buildDraft(a);
    const stop = beatsFor(a).find((b) => b.id === "stop")!.at;
    const s = toPreviewScenario(draft);
    const suspect = s.actors.find((x) => x.callsign === "SUSPECT-1")!;
    const atStop = actorStateAt(suspect, stop, undefined);
    expect(distance(atStop.position, a.places.end)).toBeLessThan(5);
    expect(draft.actors.filter((x) => x.follow?.actor === suspect.id).map((x) => x.callsign)).toEqual(["PATROL-1", "PATROL-2", "PATROL-3"]);
    expect(draft.actors.filter((x) => x.follow).map((x) => x.follow!.delay)).toEqual([15, 30, 45]);
  });

  it("uses the service's callsigns and symbols", async () => {
    const fire = (await buildDraft(answered("incident", { service: "fire", units: 2 }))).draft;
    expect(fire.actors.map((x) => x.callsign)).toEqual(["ENGINE-1", "ENGINE-2"]);
    expect(fire.actors[0].type).toBe("a-f-G-E-V-U");
    expect(fire.markers.map((m) => m.callsign)).toContain("STRUCTURE FIRE");
    const sar = (await buildDraft(answered("search", { units: 2 }))).draft;
    expect(sar.actors.map((x) => x.callsign)).toEqual(["SAR-1", "SAR-2"]);
  });

  it("grows a wildfire downwind in stages, each replacing the last", async () => {
    const { draft } = await buildDraft(answered("wildfire", { air: true }));
    const stages = draft.shapes.filter((s) => s.label?.startsWith("Fire perimeter"));
    expect(stages.length).toBe(4);
    for (let i = 0; i < 3; i++) expect(stages[i].until).toBe(stages[i + 1].at);
    expect(draft.actors.map((x) => x.callsign)).toEqual(expect.arrayContaining(["ENGINE-1", "CREW-1", "DOZER-1", "HELITACK-1", "TANKER-1"]));
  });

  it("asks for the places it needs before planning", () => {
    const a = defaultAnswers("pursuit");
    expect(missingPlaces(a).map((p) => p.key)).toEqual(["start", "end"]);
    expect(() => plan(a)).toThrow(WizardError);
    expect(() => plan({ ...defaultAnswers("custom") })).toThrow(/at least one Actor/);
  });

  it("leaves out what the Author unticked, and what depended on it", async () => {
    const a = answered("pursuit", { alert: true, units: 2 });
    const all = summarize(plan(a), a);
    const suspect = all.find((x) => x.label === "SUSPECT-1")!;
    const { draft } = await buildDraft({ ...a, excluded: [suspect.key] });
    expect(draft.actors.map((x) => x.callsign)).toEqual([]);
    expect(draft.alerts).toEqual([]);
    expect(draft.chats).toEqual([]);
  });

  it("uses the Author's chat text and beat times", async () => {
    const a = answered("pursuit");
    const chat = summarize(plan(a), a).find((x) => x.group === "Chat Messages")!;
    const { draft } = await buildDraft({ ...a, chatText: { [chat.key]: "Pursuit! Pursuit!" }, beatTimes: { stop: 200 } });
    expect(draft.chats.map((c) => c.text)).toContain("Pursuit! Pursuit!");
    expect(draft.cues.find((c) => c.name === "Suspect stops")!.at).toBe(190);
  });

  it("snaps ground Paths and Routes to roads, and warns about the ones it couldn't", async () => {
    const asked: string[] = [];
    const snap: Snapper = async (pts, profile) => {
      asked.push(profile);
      if (asked.length === 2) throw new Error("routing service refused");
      return [pts[0], { lat: pts[0].lat + 0.001, lon: pts[0].lon }, ...pts.slice(1)];
    };
    const a = answered("patrol");
    const { draft, unsnapped } = await buildDraft(a, snap);
    expect(asked).toEqual(["driving", "driving"]);
    expect(unsnapped.map((u) => u.reason)).toEqual(["routing service refused"]);
    expect(draft.actors[0].snapped).toBe(true);
    expect(draft.actors[0].path.points.some((p) => p.arrive !== undefined)).toBe(true);
    const warnings = findIssues(draft).filter((i) => i.level === "warning").map((i) => i.message);
    expect(warnings.some((w) => /wasn't snapped to roads/.test(w))).toBe(true);
  });

  it("keeps arrival times reachable when roads are much longer than the straight line", async () => {
    // A road detour 15 km out of the way on every snapped Path: the Engines' drives to their posts.
    const snap: Snapper = async (pts) => [pts[0], { lat: pts[0].lat + 0.135, lon: pts[0].lon }, ...pts.slice(1)];
    for (const size of [1500, 20000]) {
      const { draft } = await buildDraft(answered("wildfire", { options: { size } }), snap);
      const warnings = findIssues(draft).map((i) => i.message);
      expect(warnings.filter((w) => /km\/h/.test(w))).toEqual([]);
      expect(errors(draft)).toEqual([]);
    }
    // Without the detour, the default Engines keep their arrival times.
    const { draft } = await buildDraft(answered("wildfire"));
    expect(draft.actors.filter((x) => x.callsign.startsWith("ENGINE")).every((x) => x.path.points.at(-1)!.arrive !== undefined)).toBe(true);
  });

  it("names the arrival time when a pinned waypoint makes an Actor too fast", async () => {
    const { draft } = await buildDraft(answered("wildfire"));
    const engine = draft.actors.find((x) => x.callsign === "ENGINE-1")!;
    engine.path.points.at(-1)!.arrive = engine.appear + 10;
    const w = findIssues(draft).map((i) => i.message).find((m) => m.startsWith("ENGINE-1 has to move"));
    expect(w).toMatch(/to reach waypoint 3 by its arrival time, .*Clear that waypoint's arrival time, or make ENGINE-1 appear earlier/);
  });

  it("doesn't snap a relocatable Scenario, and places it round the first place tapped", async () => {
    let calls = 0;
    const { draft } = await buildDraft(answered("pursuit", { placement: "relocatable" }), async (pts) => (calls++, pts));
    expect(calls).toBe(0);
    expect(draft.anchor).toEqual(off(1500, 1200));
    expect(errors(draft)).toEqual([]);
  });

  it("draws fire resources and incident places with the TAK Training iconset", async () => {
    const { draft } = await buildDraft(answered("wildfire", { air: true }));
    const iconOf = (callsign: string) => [...draft.actors, ...draft.markers].find((x) => x.callsign === callsign)?.icon?.split("/").slice(1).join("/");
    expect(iconOf("ENGINE-1")).toBe("Fire/engine.png");
    expect(iconOf("CREW-1")).toBe("Fire/hand-crew.png");
    expect(iconOf("DOZER-1")).toBe("Fire/dozer.png");
    expect(iconOf("HELITACK-1")).toBe("Fire/helicopter.png");
    expect(iconOf("TANKER-1")).toBe("Fire/air-tanker.png");
    expect(iconOf("ICP")).toBe("Incident/icp.png");
    expect(iconOf("SPOT FIRE")).toBe("Incident/spot-fire.png");
    const yaml = toYaml(draft);
    expect(yaml).toContain("version: 5");
    const back = parseScenario(yaml);
    expect(back.actors.find((x) => x.callsign === "ENGINE-1")?.icon).toMatch(/\/Fire\/engine\.png$/);
    expect(fromScenario(back, here).markers.find((m) => m.callsign === "ICP")?.icon).toMatch(/\/Incident\/icp\.png$/);
    // Other services keep plain symbols for their units; a command post is a command post.
    const law = (await buildDraft(answered("pursuit", { air: true }))).draft;
    expect(law.actors.every((x) => !x.icon)).toBe(true);
    expect(law.markers.find((m) => m.callsign === "COMMAND POST")?.icon).toMatch(/\/Incident\/icp\.png$/);
  });
});
