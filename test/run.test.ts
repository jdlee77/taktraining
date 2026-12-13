import { describe, expect, it } from "vitest";
import { Run } from "../src/run.ts";
import { parseScenario } from "../src/scenario.ts";

const scenario = parseScenario(`
name: Test
placement: relocatable
actors:
  - id: walker
    callsign: WALKER
    type: a-f-G-U-C
    route: { speed: 10, waypoints: [{ east: 0, north: 0 }, { east: 100, north: 0 }] }
    end: disappear
  - id: sentry
    callsign: SENTRY
    type: a-h-G
    route: { speed: 1, waypoints: [{ east: 0, north: 50 }] }
timeline:
  - at: "+00:05"
    marker: { id: rally, callsign: "RALLY & <GO>", position: { east: 0, north: 0 } }
`);
const anchor = { lat: 27.95, lon: -82.46 };
const now = new Date("2026-12-13T12:00:00Z");

function play() {
  const sent: string[] = [];
  const run = new Run(scenario, (xml) => sent.push(xml), { anchor, id: "r1" });
  return { run, sent };
}
const uids = (xml: string[]) => xml.map((x) => /<event[^>]* uid="([^"]+)"/.exec(x)![1]);
const deleted = (xml: string[]) =>
  xml.filter((x) => x.includes('type="t-x-d-d"')).map((x) => /<link uid="([^"]+)"/.exec(x)![1]);

describe("Run", () => {
  it("needs an Anchor for a relocatable Scenario", () => {
    expect(() => new Run(scenario, () => {})).toThrow(/needs an Anchor/);
  });

  it("reports Actor positions and fires timeline events on time", () => {
    const { run, sent } = play();
    run.advanceTo(0, now);
    expect(uids(sent)).toEqual(["taktraining.r1.walker", "taktraining.r1.sentry"]);
    expect(sent[0]).toContain('<contact callsign="WALKER"/>');
    expect(sent[0]).toContain('type="a-f-G-U-C"');

    sent.length = 0;
    run.advanceTo(5, now);
    expect(uids(sent)).toContain("taktraining.r1.rally");
    expect(sent.find((x) => x.includes("rally"))).toContain('callsign="RALLY &amp; &lt;GO&gt;"');

    sent.length = 0;
    run.advanceTo(6, now);
    expect(uids(sent)).not.toContain("taktraining.r1.rally"); // fires once
  });

  it("removes an Actor whose end is 'disappear' when its route finishes", () => {
    const { run, sent } = play();
    run.advanceTo(0, now);
    sent.length = 0;
    run.advanceTo(10, now);
    expect(deleted(sent)).toEqual(["taktraining.r1.walker"]);
    sent.length = 0;
    run.advanceTo(11, now);
    expect(uids(sent)).toEqual(["taktraining.r1.sentry"]);
  });

  it("Reset removes everything the Run created that is still on TAK Clients, then stops", () => {
    const { run, sent } = play();
    run.advanceTo(0, now);
    run.advanceTo(5, now);
    sent.length = 0;
    run.reset(now);
    expect(deleted(sent).sort()).toEqual(
      ["taktraining.r1.rally", "taktraining.r1.sentry", "taktraining.r1.walker"].sort(),
    );
    sent.length = 0;
    run.advanceTo(20, now);
    expect(sent).toEqual([]);
  });
});
