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
    ).toThrow(/actors\.0\.route\.waypoints\.0: a relocatable Scenario uses \{east, north\}/);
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
