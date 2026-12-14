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
const later = parseScenario(`
version: 2
name: Later
placement: fixed
actors:
  - id: medic
    callsign: DOC
    type: a-f-G-U-C
    appear: 30
    team: { role: Medic, color: Cyan }
    path: { speed: 1, points: [{ lat: 27.95, lon: -82.46 }] }
timeline:
  - at: 10
    marker: { id: cp, callsign: CP, position: { lat: 27.95, lon: -82.46 }, until: 40 }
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

  it("shows an Actor from its appear time, as a TAK user with its Team Role", () => {
    const sent: string[] = [];
    const run = new Run(later, (x) => sent.push(x), { id: "r2" });
    run.advanceTo(29, now);
    expect(uids(sent)).toEqual(["taktraining.r2.cp"]);
    sent.length = 0;
    run.advanceTo(30, now);
    expect(uids(sent)).toEqual(["taktraining.r2.medic"]);
    expect(sent[0]).toContain('<__group name="Cyan" role="Medic"/>');
  });

  it("removes a marker at its remove time, and never shows one a Cue jump skipped entirely", () => {
    const sent: string[] = [];
    const run = new Run(later, (x) => sent.push(x), { id: "r3" });
    run.advanceTo(10, now);
    sent.length = 0;
    run.advanceTo(40, now);
    expect(deleted(sent)).toEqual(["taktraining.r3.cp"]);
    sent.length = 0;
    run.advanceTo(41, now);
    expect(deleted(sent)).toEqual([]);

    const jumped: string[] = [];
    const run2 = new Run(later, (x) => jumped.push(x), { id: "r4" });
    run2.jumpTo(50, now);
    expect(uids(jumped)).toEqual(["taktraining.r4.medic"]);
    expect(run2.itemCount).toBe(1);
  });

  it("reports an air Actor's altitude", () => {
    const air = parseScenario(`
version: 3
name: Air
placement: fixed
actors:
  - { id: uav, callsign: UAV, type: a-f-A-M-F-Q, path: { speed: 50, points: [{ lat: 27.95, lon: -82.46, alt: 450 }] } }
`);
    const sent: string[] = [];
    new Run(air, (x) => sent.push(x), { id: "r5" }).advanceTo(0, now);
    expect(sent[0]).toContain('hae="450.0"');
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

  it("sends an iconset icon with the CoT type, for TAK Clients that have the iconset", () => {
    const icon = "7f1e61be-f2f4-4b91-baad-b21f63da404b/Fire/engine.png";
    const withIcons = parseScenario(`
version: 5
name: Icons
placement: fixed
actors:
  - id: e1
    callsign: ENGINE-1
    type: a-f-G-E-V-U
    icon: ${icon}
    path: { speed: 1, points: [{ lat: 27.95, lon: -82.46 }] }
timeline:
  - at: 0
    marker: { id: icp, callsign: ICP, type: a-f-G-I, icon: 7f1e61be-f2f4-4b91-baad-b21f63da404b/Incident/icp.png, position: { lat: 27.95, lon: -82.46 } }
`);
    const sent: string[] = [];
    new Run(withIcons, (xml) => sent.push(xml), { id: "r1" }).advanceTo(0, now);
    expect(sent[0]).toContain('type="a-f-G-E-V-U"');
    expect(sent[0]).toContain(`<usericon iconsetpath="${icon}"/>`);
    expect(sent[1]).toContain('<usericon iconsetpath="7f1e61be-f2f4-4b91-baad-b21f63da404b/Incident/icp.png"/>');
    expect(() => parseScenario(`
name: Bad
placement: fixed
actors:
  - { id: a, callsign: A, type: a-f-G, icon: engine.png, path: { speed: 1, points: [{ lat: 1, lon: 1 }] } }
`)).toThrow(/iconset icon/);
  });
});
