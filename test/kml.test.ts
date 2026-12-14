import { DOMParser } from "@xmldom/xmldom";
import { strToU8 } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { newDraft, type Draft } from "../src/builder/draft.ts";
import { readGeoFile } from "../src/builder/importer.ts";
import { draftToKml, kmlColor } from "../src/builder/kml.ts";
import { distance, resolve } from "../src/geo.ts";

beforeAll(() => {
  (globalThis as { DOMParser?: unknown }).DOMParser ??= DOMParser;
});

const home = { lat: 27.95, lon: -82.46 };
const at = (east: number, north: number) => resolve({ east, north }, home);
const START = new Date("2026-03-01T14:00:00Z");

function sample(): Draft {
  const d = newDraft("Gate & <Fence> drill");
  d.description = "Two cars and a cordon.";
  d.sides = [{ id: "red", name: "Red Team", color: "#ff0000" }];
  d.actors = [
    {
      id: "car-1", callsign: "Car 1", type: "a-f-G-U-C", appear: 30, side: "red", remarks: "Lead car",
      path: { speed: 10, end: "hold", points: [{ ...at(0, 0) }, { ...at(1000, 0), wait: 20 }, { ...at(1000, 1000) }] },
    },
    { id: "car-2", callsign: "Car 2", type: "a-f-G-U-C", appear: 0, follow: { actor: "car-1", delay: 10 }, path: { speed: 10, end: "hold", points: [] } },
    {
      id: "heli", callsign: "Air 1", type: "a-f-A", appear: 0,
      path: { speed: 50, end: "loop", points: [{ ...at(0, 0), alt: 300 }, { ...at(2000, 0), orbit: { radius: 300, duration: 120, direction: "clockwise" } }] },
    },
  ];
  d.markers = [{ id: "cp", callsign: "CP", type: "a-f-G", ...at(100, 100), at: 60, until: 600, remarks: "Command post" }];
  d.routes = [{ id: "msr", name: "MSR Blue", points: [{ ...at(0, 0), name: "SP" }, { ...at(500, 0) }, { ...at(500, 500), name: "RP" }], method: "driving", direction: "infil", color: "#0000ff", at: 0 }];
  d.shapes = [
    { id: "cordon", kind: "circle", label: "Cordon", points: [at(1000, 0)], radius: 200, color: "#ffff00", fill: "#ffff00", opacity: 0.25, at: 120 },
    { id: "box", kind: "rectangle", points: [at(0, 0), at(100, 100)], color: "#00ff00", opacity: 0.2, at: 0 },
    { id: "phase", kind: "line", label: "PL Gold", points: [at(0, 200), at(500, 200)], color: "#ffaa00", opacity: 0.2, at: 0 },
  ];
  return d;
}

describe("KML export", () => {
  it("writes KML colours as aabbggrr", () => {
    expect(kmlColor("#ff8000")).toBe("ff0080ff");
    expect(kmlColor("#f80", 0.5)).toBe("800088ff");
    expect(kmlColor("nonsense", 0)).toBe("00ffffff");
  });

  it("is well-formed XML with every item in its folder", () => {
    const kml = draftToKml(sample(), { start: START });
    const doc = new DOMParser().parseFromString(kml, "application/xml");
    expect(doc.getElementsByTagName("parsererror").length).toBe(0);
    const folders = Array.from(doc.getElementsByTagName("Folder")).map((f) => f.getElementsByTagName("name")[0].textContent);
    expect(folders).toEqual(expect.arrayContaining(["Actor Paths", "Actor movement", "Markers", "Routes", "Shapes", "MSR Blue"]));
    expect(kml).toContain("<name>Gate &amp; &lt;Fence&gt; drill</name>");
    // A circle becomes a closed ring of points round it.
    const cordon = Array.from(doc.getElementsByTagName("Placemark")).find((p) => p.getAttribute("id") === "cordon")!;
    const ring = cordon.getElementsByTagName("coordinates")[0].textContent!.trim().split(" ");
    expect(ring.length).toBe(73);
    expect(ring[0]).toBe(ring[72]);
    // Side colour for Actors, red as aabbggrr.
    expect(kml).toContain("<color>ff0000ff</color>");
  });

  it("times Markers, Routes and Shapes from the start of the Run", () => {
    const kml = draftToKml(sample(), { start: START });
    expect(kml).toContain("<TimeSpan><begin>2026-03-01T14:01:00Z</begin><end>2026-03-01T14:10:00Z</end></TimeSpan>");
    expect(kml).toContain("<TimeSpan><begin>2026-03-01T14:02:00Z</begin></TimeSpan>");
  });

  it("gives each Actor a timed track that a KML reader brings back", () => {
    const kml = draftToKml(sample(), { start: START });
    const imported = readGeoFile("drill.kml", strToU8(kml));
    const tracks = imported.lines.filter((l) => l.points.some((p) => p.time !== undefined));
    expect(tracks.map((t) => t.name).sort()).toEqual(["Air 1", "Car 1", "Car 2"]);
    const car = tracks.find((t) => t.name === "Car 1")!;
    expect(car.points[0].time).toBe(START.getTime() + 30_000);
    // 1000 m at 10 m/s, 20 s wait, then another 1000 m.
    expect(car.points.at(-1)!.time).toBe(START.getTime() + (30 + 100 + 20 + 100) * 1000);
    expect(distance(car.points.at(-1)!, at(1000, 1000))).toBeLessThan(1);
    // The Follower sets off 10 s behind its leader.
    const follower = tracks.find((t) => t.name === "Car 2")!;
    expect(follower.points[0].time).toBe(START.getTime() + 40_000);
    // The orbit is drawn with many points, not a straight line.
    expect(tracks.find((t) => t.name === "Air 1")!.points.length).toBeGreaterThan(20);
    expect(kml).toContain("<altitudeMode>absolute</altitudeMode>");
    // Routes and Paths come back as lines too.
    expect(imported.lines.map((l) => l.name)).toEqual(expect.arrayContaining(["MSR Blue", "PL Gold"]));
    expect(imported.polygons.map((p) => p.name)).toEqual(expect.arrayContaining(["Cordon", "Rectangle"]));
    expect(imported.points.map((p) => p.name)).toEqual(expect.arrayContaining(["CP", "SP", "RP"]));
  });

  it("exports an empty draft", () => {
    const kml = draftToKml(newDraft("Empty"), { start: START });
    expect(kml).toContain("<name>Empty</name>");
    expect(kml).not.toContain("<Folder>");
  });
});
