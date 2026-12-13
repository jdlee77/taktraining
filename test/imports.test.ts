import { DOMParser } from "@xmldom/xmldom";
import { strToU8, zipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { fromScenario, newDraft, toYaml } from "../src/builder/draft.ts";
import { addImported, parseGpx, parseKml, readGeoFile } from "../src/builder/importer.ts";
import { findIssues } from "../src/builder/issues.ts";
import { RoadError, snapToRoads } from "../src/builder/roads.ts";
import { distance, resolve } from "../src/geo.ts";
import { parseScenario } from "../src/scenario.ts";

beforeAll(() => {
  (globalThis as { DOMParser?: unknown }).DOMParser ??= DOMParser;
});

const home = { lat: 27.95, lon: -82.46 };
const at = (east: number, north: number) => resolve({ east, north }, home);

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
  <Style id="red"><LineStyle><color>ff0000ff</color></LineStyle></Style>
  <StyleMap id="redmap"><Pair><key>normal</key><styleUrl>#red</styleUrl></Pair></StyleMap>
  <Folder>
    <Placemark><name>Gate</name><description>Main gate</description><Point><coordinates>-82.46,27.95,0</coordinates></Point></Placemark>
    <Placemark><name>MSR Tampa</name><styleUrl>#redmap</styleUrl>
      <LineString><coordinates>-82.46,27.95 -82.455,27.95 -82.45,27.955</coordinates></LineString></Placemark>
    <Placemark><name>Objective</name><Style><PolyStyle><color>8000ff00</color></PolyStyle></Style>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>-82.46,27.96 -82.45,27.96 -82.45,27.97 -82.46,27.96</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
    <Placemark><name>Both</name><MultiGeometry><Point><coordinates>-82.44,27.94</coordinates></Point>
      <LineString><coordinates>-82.44,27.94 -82.43,27.94</coordinates></LineString></MultiGeometry></Placemark>
    <Placemark><name>Recorded</name><gx:Track>
      <when>2026-01-01T00:00:00Z</when><when>2026-01-01T00:01:40Z</when>
      <gx:coord>-82.46 27.95 0</gx:coord><gx:coord>-82.45 27.95 0</gx:coord></gx:Track></Placemark>
  </Folder>
</Document></kml>`;

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="27.95" lon="-82.46"><name>Start</name><desc>Rally point</desc></wpt>
  <rte><name>Planned</name><rtept lat="27.95" lon="-82.46"/><rtept lat="27.96" lon="-82.46"/></rte>
  <trk><name>Drive</name><trkseg>
    <trkpt lat="27.95" lon="-82.46"><time>2026-01-01T00:00:00Z</time></trkpt>
    <trkpt lat="27.95" lon="-82.455"><time>2026-01-01T00:00:50Z</time></trkpt>
    <trkpt lat="27.955" lon="-82.455"><time>2026-01-01T00:03:50Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

describe("KML and GPX import", () => {
  it("reads KML points, lines, polygons, tracks and colours", () => {
    const imp = parseKml(KML);
    expect(imp.points.map((p) => p.name)).toEqual(["Gate", "Both"]);
    expect(imp.points[0].description).toBe("Main gate");
    expect(imp.lines.map((l) => l.name)).toEqual(["MSR Tampa", "Both", "Recorded"]);
    expect(imp.lines[0].color).toBe("#ff0000"); // aabbggrr through the StyleMap
    expect(imp.lines[2].points[1].time).toBe(Date.parse("2026-01-01T00:01:40Z"));
    expect(imp.polygons).toHaveLength(1);
    expect(imp.polygons[0].points).toHaveLength(3); // the repeated closing point is dropped
    expect(imp.polygons[0].color).toBe("#00ff00");
  });

  it("reads GPX waypoints, routes and tracks with times", () => {
    const imp = parseGpx(GPX);
    expect(imp.points).toEqual([{ lat: 27.95, lon: -82.46, name: "Start", description: "Rally point" }]);
    expect(imp.lines.map((l) => l.name)).toEqual(["Planned", "Drive"]);
    expect(imp.lines[1].points.every((p) => p.time !== undefined)).toBe(true);
  });

  it("opens KMZ files and refuses others", () => {
    const kmz = zipSync({ "doc.kml": strToU8(KML) });
    expect(readGeoFile("area.kmz", kmz).lines).toHaveLength(3);
    expect(readGeoFile("trip.gpx", strToU8(GPX)).points).toHaveLength(1);
    expect(() => readGeoFile("notes.txt", strToU8("hello"))).toThrow(/isn't a KML, KMZ or GPX/);
    expect(() => readGeoFile("bad.kml", strToU8("<kml><Placemark>"))).toThrow();
  });

  it("adds imported items to a draft as markers, Shapes and Routes", () => {
    const d = newDraft("Imported");
    const ids = addImported(d, parseKml(KML), { lines: "routes", polygons: "shapes", points: "markers", at: 60, actorType: "a-f-G-U-C", speed: 10 });
    expect(d.markers.map((m) => m.callsign)).toEqual(["GATE", "BOTH"]);
    expect(d.markers[0].remarks).toBe("Main gate");
    expect(d.routes.map((r) => r.name)).toEqual(["MSR Tampa", "Both", "Recorded"]);
    expect(d.routes[0].color).toBe("#ff0000");
    expect(d.shapes[0]).toMatchObject({ kind: "polygon", label: "Objective", fill: "#00ff00", at: 60 });
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect(findIssues(d).filter((i) => i.level === "error")).toEqual([]);
    // It exports and reads back.
    expect(() => parseScenario(toYaml(d))).not.toThrow();
  });

  it("makes Actor Paths that move as recorded", () => {
    const d = newDraft("Tracks");
    addImported(d, parseGpx(GPX), { lines: "actors", polygons: "skip", points: "skip", at: 0, actorType: "a-f-G-U-C", speed: 10 });
    const drive = d.actors.find((a) => a.callsign === "DRIVE")!;
    const first = distance(drive.path.points[0], drive.path.points[1]) / 50;
    const second = distance(drive.path.points[1], drive.path.points[2]) / 180;
    expect(drive.path.speed).toBeCloseTo(first, 1);
    expect(drive.path.points[1].speed).toBeCloseTo(second, 1);
    // An untimed route uses the chosen speed.
    expect(d.actors.find((a) => a.callsign === "PLANNED")!.path.speed).toBe(10);
    expect(d.markers).toHaveLength(0);
  });

  it("lines can become Shapes; repeated names get new callsigns", () => {
    const d = newDraft("Lines");
    const imp = parseKml(KML);
    imp.points.push({ ...imp.points[0] });
    addImported(d, imp, { lines: "shapes", polygons: "skip", points: "markers", at: 0, actorType: "a-f-G", speed: 5 });
    expect(d.shapes.every((s) => s.kind === "line" && !s.fill)).toBe(true);
    expect(d.markers.map((m) => m.callsign)).toEqual(["GATE", "BOTH", "GATE-2"]);
  });
});

/** A routing service that answers with a road bending north between the points. */
function fakeOsrm(calls: string[]) {
  return async (url: string) => {
    calls.push(url);
    const coords = url.split("/").at(-1)!.split("?")[0].split(";").map((c) => c.split(",").map(Number) as [number, number]);
    const geometry: [number, number][] = [];
    for (let i = 0; i < coords.length - 1; i++) {
      const [a, b] = [coords[i], coords[i + 1]];
      geometry.push([a[0], a[1] + 0.00001]);
      for (let k = 1; k < 10; k++) {
        const f = k / 10;
        geometry.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + 0.002 * Math.sin(Math.PI * f)]);
      }
    }
    const last = coords.at(-1)!;
    geometry.push([last[0], last[1] + 0.00001]);
    return {
      ok: true,
      status: 200,
      json: async () => ({ code: "Ok", routes: [{ geometry: { coordinates: geometry }, distance: 1 }], waypoints: coords.map((c) => ({ location: [c[0], c[1] + 0.00001] })) }),
    };
  };
}

describe("snapping to roads", () => {
  it("follows the road and keeps each waypoint's details", async () => {
    const calls: string[] = [];
    const points = [{ ...at(0, 0) }, { ...at(1000, 0), wait: 30, speed: 5 }, { ...at(2000, 0) }];
    const out = await snapToRoads(points, "https://example.test/route/v1/driving/", fakeOsrm(calls));
    expect(calls[0]).toMatch(/^https:\/\/example\.test\/route\/v1\/driving\/-82\.46\d*,27\.95\d*;.*overview=full&geometries=geojson/);
    expect(out.length).toBeGreaterThan(5);
    const kept = out.filter((p) => "wait" in p);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ wait: 30, speed: 5 });
    expect(distance(kept[0], points[1])).toBeLessThan(2); // moved onto the road
    expect(out.indexOf(kept[0])).toBeGreaterThan(1);
    expect(out.indexOf(kept[0])).toBeLessThan(out.length - 2);
    // The road bends north between the waypoints.
    expect(Math.max(...out.map((p) => p.lat))).toBeGreaterThan(home.lat + 0.0015);
  });

  it("explains what went wrong", async () => {
    const two = [at(0, 0), at(100, 0)];
    await expect(snapToRoads([at(0, 0)], "x")).rejects.toThrow(/at least two/);
    await expect(snapToRoads(Array.from({ length: 101 }, (_, i) => at(i, 0)), "x")).rejects.toThrow(/at most 100/);
    await expect(snapToRoads(two, "x", async () => { throw new TypeError("Failed to fetch"); })).rejects.toThrow(/needs the internet/);
    await expect(snapToRoads(two, "x", async () => ({ ok: false, status: 400, json: async () => ({ code: "NoRoute" }) }))).rejects.toThrow(/no road/);
    await expect(snapToRoads(two, "x", async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("x"); } }))).rejects.toBeInstanceOf(RoadError);
  });

  it("is remembered, and warned about in a relocatable Scenario", () => {
    const d = newDraft("Snapped");
    d.actors.push({ id: "v1", callsign: "V1", type: "a-f-G-U-C", appear: 0, snapped: true, path: { speed: 10, end: "hold", points: [at(0, 0), at(500, 0)] } });
    expect(findIssues(d).some((i) => /snapped to roads/.test(i.message))).toBe(false);
    d.placement = "relocatable";
    d.anchor = home;
    expect(findIssues(d).find((i) => /snapped to roads/.test(i.message))).toMatchObject({ level: "warning", itemId: "v1" });
    const back = fromScenario(parseScenario(toYaml(d)), home);
    expect(back.actors[0].snapped).toBe(true);
  });
});
