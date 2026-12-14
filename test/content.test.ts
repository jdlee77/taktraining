import { describe, expect, it } from "vitest";
import { argb, buildAlert, buildChat, buildRoute, buildShape } from "../src/cot.ts";
import { Run } from "../src/run.ts";
import { parseScenario, SCENARIO_FORMAT } from "../src/scenario.ts";
import { snapshotAt } from "../src/snapshot.ts";

const yaml = `
version: 4
name: Content
placement: fixed
actors:
  - id: lead
    callsign: LEAD
    type: a-f-G-U-C
    path: { speed: 10, points: [{ lat: 27.95, lon: -82.46 }, { lat: 27.95, lon: -82.45 }] }
timeline:
  - at: 0
    route:
      id: msr
      name: MSR Blue
      points: [{ lat: 27.95, lon: -82.46, name: SP }, { lat: 27.951, lon: -82.455 }, { lat: 27.95, lon: -82.45, name: RP }]
      until: 100
  - at: 10
    shape: { id: zone, kind: circle, label: "Hot zone", points: [{ lat: 27.95, lon: -82.455 }], radius: 200, fill: "#ff0000" }
  - at: 20
    alert: { id: help, actor: lead, kind: "911", until: 60 }
  - at: 30
    chat: { id: hello, from: lead, text: "Contact <front> & right" }
  - at: 40
    shape: { id: box, kind: rectangle, points: [{ lat: 27.94, lon: -82.47 }, { lat: 27.945, lon: -82.465 }], until: 50 }
`;
const now = new Date("2026-12-13T12:00:00Z");
const later = (s: number) => new Date(now.getTime() + s * 1000);
const types = (xml: string[]) => xml.map((x) => /<event[^>]* type="([^"]+)"/.exec(x)![1]);

describe("format 4 content", () => {
  it("parses Routes, Shapes, Alerts and Chat Messages", () => {
    const s = parseScenario(yaml);
    expect(s.timeline.map((e) => Object.keys(e).find((k) => k !== "at"))).toEqual(["route", "shape", "alert", "chat", "shape"]);
    expect(s.timeline[0]).toMatchObject({ route: { method: "driving", direction: "infil", color: "#ffffff" } });
  });

  it("rejects mistakes", () => {
    const bad = (timeline: string) => () => parseScenario(yaml.replace(/timeline:[\s\S]*/, `timeline:\n${timeline}`));
    expect(bad(`  - at: 0\n    shape: { id: c, kind: circle, points: [{ lat: 1, lon: 1 }] }`)).toThrow(/needs a radius/);
    expect(bad(`  - at: 0\n    shape: { id: p, kind: polygon, points: [{ lat: 1, lon: 1 }, { lat: 1, lon: 2 }] }`)).toThrow(/at least 3 corners/);
    expect(bad(`  - at: 0\n    alert: { id: a, actor: ghost }`)).toThrow(/no Actor "ghost"/);
    expect(bad(`  - at: 9\n    alert: { id: a, actor: lead, until: 5 }`)).toThrow(/cancelled after it starts/);
    expect(bad(`  - at: 0\n    chat: { id: c, from: lead, text: "" }`)).toThrow();
    expect(() => parseScenario(yaml.replace("version: 4", `version: ${SCENARIO_FORMAT + 1}`))).toThrow(/newer Scenario Builder/);
  });

  it("builds the CoT ATAK expects", () => {
    expect(argb("#ff0000")).toBe(-65536);
    expect(argb("#ffffff", 0)).toBe(0xffffff);
    const route = buildRoute({
      uid: "r", name: "R", method: "walking", direction: "exfil", color: "#00ff00", time: now, staleAfter: 60,
      points: [{ lat: 1, lon: 2 }, { lat: 1.5, lon: 2.5 }, { lat: 3, lon: 4, name: "CP1" }, { lat: 5, lon: 6 }],
    });
    expect(route).toContain('type="b-m-r"');
    expect(route.match(/type="b-m-p-w"/g)).toHaveLength(3); // start, CP1, end
    expect(route.match(/type="b-m-p-c"/g)).toHaveLength(1);
    expect(route).toContain('callsign="Start"');
    expect(route).toContain('method="Walking"');
    expect(route).toContain('direction="Exfil"');
    const poly = buildShape({ uid: "p", kind: "polygon", label: "AO", points: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }], color: "#0000ff", fill: "#0000ff", opacity: 0.5, time: now, staleAfter: 60 });
    expect(poly).toContain('type="u-d-f"');
    expect(poly.match(/<link point=/g)).toHaveLength(4); // closed
    expect(poly).toContain("<fillColor");
    const line = buildShape({ uid: "l", kind: "line", label: "", points: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }], color: "#0000ff", fill: "#0000ff", opacity: 0.5, time: now, staleAfter: 60 });
    expect(line.match(/<link point=/g)).toHaveLength(2);
    expect(line).not.toContain("<fillColor");
    const circle = buildShape({ uid: "c", kind: "circle", label: "Z", points: [{ lat: 0, lon: 0 }], radius: 50, color: "#ff0000", opacity: 0.25, time: now, staleAfter: 60 });
    expect(circle).toContain('type="u-d-c-c"');
    expect(circle).toContain('<ellipse major="50.0" minor="50.0"');
    const alert = { uid: "a", kind: "in-contact" as const, actorUid: "x", actorType: "a-f-G", callsign: "LEAD", position: { lat: 0, lon: 0 }, time: now, staleAfter: 60 };
    expect(buildAlert(alert)).toContain('type="b-a-o-opn"');
    expect(buildAlert(alert)).toContain('<emergency type="In Contact">LEAD</emergency>');
    expect(buildAlert(alert, { cancel: true })).toContain('type="b-a-o-can"');
    expect(buildAlert(alert, { cancel: true })).toContain('<emergency cancel="true">');
    const chat = buildChat({ messageId: "m1", senderUid: "x", senderType: "a-f-G", callsign: "LEAD", text: "hi & bye", position: { lat: 0, lon: 0 }, time: now, dataSync: "Ex" });
    expect(chat).toContain('uid="GeoChat.x.All Chat Rooms.m1"');
    expect(chat).toContain('type="b-t-f"');
    expect(chat).toContain('senderCallsign="LEAD"');
    expect(chat).toContain(">hi &amp; bye</remarks>");
    expect(chat).toContain('<marti><dest mission="Ex"/></marti>');
  });

  it("plays them: Lasting Events stay up to date, alerts repeat and cancel", () => {
    const s = parseScenario(yaml);
    const sent: string[] = [];
    const run = new Run(s, (x) => sent.push(x), { id: "r" });
    run.advanceTo(0, now);
    expect(types(sent)).toEqual(["a-f-G-U-C", "b-m-r"]);
    sent.length = 0;
    run.advanceTo(20, later(20));
    expect(types(sent)).toEqual(["a-f-G-U-C", "u-d-c-c", "b-a-o-tbl"]);
    sent.length = 0;
    run.advanceTo(21, later(21)); // too soon to repeat the alert
    expect(types(sent)).toEqual(["a-f-G-U-C"]);
    sent.length = 0;
    run.advanceTo(36, later(36)); // repeated, and the chat goes out
    expect(types(sent)).toEqual(["a-f-G-U-C", "b-a-o-tbl", "b-t-f"]);
    expect(sent[2]).toContain("Contact &lt;front&gt; &amp; right");
    expect(sent[2]).toContain('<link uid="taktraining.r.lead"');
    sent.length = 0;
    run.advanceTo(45, later(45));
    expect(types(sent)).toContain("u-d-r");
    sent.length = 0;
    run.advanceTo(60, later(60));
    expect(types(sent)).toEqual(["a-f-G-U-C", "b-a-o-can", "t-x-d-d"]); // alert cancelled, box removed
    sent.length = 0;
    run.advanceTo(100, later(100));
    expect(sent.filter((x) => x.includes('type="t-x-d-d"')).map((x) => /<link uid="([^"]+)"/.exec(x)![1])).toEqual(["taktraining.r.msr"]);
    expect(run.complete).toBe(true);
    sent.length = 0;
    run.reset(later(101));
    expect(types(sent)).toEqual(["t-x-d-d", "t-x-d-d"]); // the actor and the circle
  });

  it("drops skipped Chat Messages on a jump, but brings alerts up to date", () => {
    const s = parseScenario(yaml);
    const sent: string[] = [];
    const run = new Run(s, (x) => sent.push(x), { id: "r" });
    run.advanceTo(0, now);
    sent.length = 0;
    run.jumpTo(45, later(1));
    expect(types(sent)).not.toContain("b-t-f");
    expect(types(sent)).toContain("b-a-o-tbl");
    expect(types(sent)).toContain("u-d-r");
    sent.length = 0;
    run.reset(later(2));
    expect(types(sent)[0]).toBe("b-a-o-can"); // Reset cancels the alert
  });

  it("chat lands when a jump arrives exactly on it", () => {
    const s = parseScenario(yaml);
    const sent: string[] = [];
    const run = new Run(s, (x) => sent.push(x), { id: "r" });
    run.jumpTo(30, now);
    expect(types(sent)).toContain("b-t-f");
  });

  it("shows them in snapshots", () => {
    const s = parseScenario(yaml);
    const at45 = snapshotAt(s, 45, undefined);
    expect(at45.routes.map((r) => r.name)).toEqual(["MSR Blue"]);
    expect(at45.shapes.map((x) => x.id)).toEqual(["zone", "box"]);
    expect(at45.shapes[1].points).toHaveLength(4);
    expect(at45.alerts).toEqual([{ id: "help", actor: "lead", kind: "911" }]);
    expect(at45.chats.map((c) => c.callsign)).toEqual(["LEAD"]);
    expect(snapshotAt(s, 70, undefined).alerts).toEqual([]);
  });
});
