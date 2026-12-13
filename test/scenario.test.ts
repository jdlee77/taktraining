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
});
