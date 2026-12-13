import { describe, expect, it } from "vitest";
import { loadScenario } from "../src/node/load.ts";
import { parseOffset, parseScenario } from "../src/scenario.ts";

describe("Scenario files", () => {
  it("loads the sample Scenario", async () => {
    const s = await loadScenario("scenarios/convoy-demo");
    expect(s.placement).toBe("relocatable");
    expect(s.actors[0].callsign).toBe("ALPHA-1");
    expect(s.timeline.map((e) => e.at)).toEqual([5, 60]);
  });

  it("parses offsets", () => {
    expect(parseOffset("+00:05")).toBe(5);
    expect(parseOffset("+01:02:03")).toBe(3723);
  });

  it("rejects absolute positions in a relocatable Scenario", () => {
    expect(() =>
      parseScenario(`
name: Bad
placement: relocatable
actors:
  - id: a
    callsign: A
    type: a-f-G
    route: { speed: 1, waypoints: [{ lat: 1, lon: 2 }] }
`),
    ).toThrow(/actors\.0\.path\.points\.0: a relocatable Scenario uses \{east, north\}/);
  });

  it("reads format 1 (route and waypoints) as a Path", () => {
    const s = parseScenario(`
name: Old
placement: fixed
actors:
  - id: a
    callsign: A
    type: a-f-G
    route: { speed: 3, waypoints: [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }] }
    end: disappear
`);
    expect(s.version).toBe(1);
    expect(s.actors[0].path).toEqual({ speed: 3, points: [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }], end: "disappear" });
    expect(s.actors[0].appear).toBe(0);
  });

  it("says when a Scenario needs a newer app", () => {
    expect(() => parseScenario("version: 99\nname: Future\nplacement: fixed\n", "future.zip")).toThrow(
      /future\.zip was made by a newer Scenario Builder \(format 99\)/,
    );
  });

  it("checks marker remove times and Team Roles", () => {
    expect(() =>
      parseScenario(`
name: Bad
placement: fixed
timeline:
  - at: 10
    marker: { id: x, callsign: X, position: { lat: 1, lon: 1 }, until: 5 }
`),
    ).toThrow(/until: a marker must be removed after it appears/);
    expect(() =>
      parseScenario(`
name: Bad
placement: fixed
actors:
  - { id: a, callsign: A, type: a-f-G, team: { role: Captain, color: Cyan }, path: { speed: 1, points: [{ lat: 1, lon: 1 }] } }
`),
    ).toThrow(/team\.role/);
  });

  it("rejects duplicate ids and unknown fields", () => {
    expect(() =>
      parseScenario(`
name: Bad
placement: fixed
timeline:
  - at: 1
    marker: { id: x, callsign: X, position: { lat: 1, lon: 1 } }
  - at: 2
    marker: { id: x, callsign: Y, position: { lat: 1, lon: 1 }, colour: red }
`),
    ).toThrow(/duplicate ids: x[\s\S]*colour|colour[\s\S]*duplicate ids: x/);
  });

  it("gives Followers their leader's Path, later by their delay", () => {
    const s = parseScenario(`
version: 3
name: Convoy
placement: fixed
actors:
  - id: lead
    callsign: LEAD
    type: a-f-G-E-V
    appear: 10
    path: { speed: 10, points: [{ lat: 1, lon: 1 }, { lat: 1, lon: 1.01, arrive: 100 }] }
  - { id: two, callsign: TWO, type: a-f-G-E-V, follow: { actor: lead, delay: 5 } }
  - { id: three, callsign: THREE, type: a-f-G-E-V, follow: { actor: two, delay: 5 } }
`);
    const [, two, three] = s.actors;
    expect(two.appear).toBe(15);
    expect(three.appear).toBe(20);
    expect(three.follow).toEqual({ actor: "two", delay: 5 });
    expect(three.path.points[1]).toMatchObject({ lat: 1, lon: 1.01, arrive: 110 });
  });

  it("rejects Followers with no leader, or following in a circle", () => {
    const base = "version: 3\nname: Bad\nplacement: fixed\nactors:\n";
    expect(() => parseScenario(base + "  - { id: a, callsign: A, type: a-f-G, follow: { actor: nobody, delay: 5 } }\n")).toThrow(/no Actor "nobody" to follow/);
    expect(() =>
      parseScenario(base + "  - { id: a, callsign: A, type: a-f-G, follow: { actor: b, delay: 5 } }\n  - { id: b, callsign: B, type: a-f-G, follow: { actor: a, delay: 5 } }\n"),
    ).toThrow(/round in a circle/);
  });
});
