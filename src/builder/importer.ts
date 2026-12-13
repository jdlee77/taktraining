/**
 * Bringing in lines, areas and points from KML, KMZ and GPX files (Google Earth,
 * ATAK exports, GPS trackers), and turning them into Paths, Routes, Shapes and markers.
 */
import { strFromU8, unzipSync } from "fflate";
import { distance } from "../geo.ts";
import type { LatLon } from "../scenario.ts";
import { allIds, uniqueId, type Draft, type DraftPoint } from "./draft.ts";
import { simplify } from "./simplify.ts";

export interface ImportedLine {
  name: string;
  /** `time` (ms since 1970) when the file records when each point was reached. */
  points: (LatLon & { time?: number })[];
  color?: string;
}
export interface ImportedPolygon {
  name: string;
  points: LatLon[];
  color?: string;
}
export interface ImportedPoint extends LatLon {
  name: string;
  description?: string;
}
export interface Imported {
  lines: ImportedLine[];
  polygons: ImportedPolygon[];
  points: ImportedPoint[];
}

export class ImportError extends Error {}

/** Read a .kml, .kmz or .gpx file. */
export function readGeoFile(fileName: string, bytes: Uint8Array): Imported {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".kmz")) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(bytes);
    } catch {
      throw new ImportError(`${fileName} isn't a KMZ file.`);
    }
    const kml = Object.keys(files).find((f) => f.toLowerCase() === "doc.kml") ?? Object.keys(files).find((f) => f.toLowerCase().endsWith(".kml"));
    if (!kml) throw new ImportError(`${fileName} has no KML inside.`);
    return parseKml(strFromU8(files[kml]));
  }
  const text = strFromU8(bytes);
  if (lower.endsWith(".gpx") || /<gpx[\s>]/.test(text)) return parseGpx(text);
  if (lower.endsWith(".kml") || /<kml[\s>]/.test(text)) return parseKml(text);
  throw new ImportError(`${fileName} isn't a KML, KMZ or GPX file.`);
}

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new ImportError("The file isn't valid XML.");
  return doc;
}

const elements = (parent: Document | Element, tag: string): Element[] => Array.from(parent.getElementsByTagName(tag));
const childText = (el: Element, tag: string): string | undefined => {
  for (const c of Array.from(el.childNodes)) if ((c as Element).tagName === tag) return c.textContent?.trim() || undefined;
  return undefined;
};
const valid = (p: LatLon) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;

/** "lon,lat[,alt] lon,lat …" */
function kmlCoordinates(text: string | null | undefined): LatLon[] {
  return (text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => {
      const [lon, lat] = t.split(",").map(Number);
      return { lat, lon };
    })
    .filter(valid);
}

/** KML colours are aabbggrr. */
function kmlColor(text: string | undefined): string | undefined {
  if (!text || !/^[0-9a-fA-F]{8}$/.test(text)) return undefined;
  return `#${text.slice(6, 8)}${text.slice(4, 6)}${text.slice(2, 4)}`.toLowerCase();
}

export function parseKml(text: string): Imported {
  const doc = parseXml(text);
  const styles = new Map<string, string | undefined>();
  for (const s of elements(doc, "Style")) {
    const id = s.getAttribute("id");
    const line = elements(s, "LineStyle")[0];
    const poly = elements(s, "PolyStyle")[0];
    if (id) styles.set(id, kmlColor(line ? elements(line, "color")[0]?.textContent?.trim() : poly ? elements(poly, "color")[0]?.textContent?.trim() : undefined));
  }
  for (const m of elements(doc, "StyleMap")) {
    const id = m.getAttribute("id");
    const normal = elements(m, "Pair").find((p) => elements(p, "key")[0]?.textContent?.trim() === "normal");
    const url = normal && elements(normal, "styleUrl")[0]?.textContent?.trim().replace(/^#/, "");
    if (id && url) styles.set(id, styles.get(url));
  }
  const out: Imported = { lines: [], polygons: [], points: [] };
  elements(doc, "Placemark").forEach((pm, i) => {
    const name = childText(pm, "name") ?? `Item ${i + 1}`;
    const inline = elements(pm, "LineStyle")[0] ?? elements(pm, "PolyStyle")[0];
    const url = elements(pm, "styleUrl")[0]?.textContent?.trim().replace(/^#/, "");
    const color = (inline && kmlColor(elements(inline, "color")[0]?.textContent?.trim())) ?? (url ? styles.get(url) : undefined);
    const description = childText(pm, "description");
    for (const p of elements(pm, "Point")) {
      const [at] = kmlCoordinates(elements(p, "coordinates")[0]?.textContent);
      if (at) out.points.push({ ...at, name, ...(description ? { description } : {}) });
    }
    for (const l of elements(pm, "LineString")) {
      const points = kmlCoordinates(elements(l, "coordinates")[0]?.textContent);
      if (points.length >= 2) out.lines.push({ name, points, ...(color ? { color } : {}) });
    }
    for (const poly of elements(pm, "Polygon")) {
      const outer = elements(poly, "outerBoundaryIs")[0] ?? poly;
      const points = kmlCoordinates(elements(outer, "coordinates")[0]?.textContent);
      // A ring ends where it starts; Shapes close themselves.
      if (points.length > 1 && distance(points[0], points.at(-1)!) < 0.5) points.pop();
      if (points.length >= 3) out.polygons.push({ name, points, ...(color ? { color } : {}) });
    }
    // Google Earth and ATAK tracks: <when> times with <gx:coord> positions.
    for (const t of elements(pm, "gx:Track")) {
      const whens = elements(t, "when").map((w) => Date.parse(w.textContent ?? ""));
      const points = elements(t, "gx:coord")
        .map((c, j) => {
          const [lon, lat] = (c.textContent ?? "").trim().split(/\s+/).map(Number);
          return { lat, lon, ...(Number.isFinite(whens[j]) ? { time: whens[j] } : {}) };
        })
        .filter(valid);
      if (points.length >= 2) out.lines.push({ name, points, ...(color ? { color } : {}) });
    }
  });
  return out;
}

export function parseGpx(text: string): Imported {
  const doc = parseXml(text);
  const point = (el: Element) => {
    const time = Date.parse(childText(el, "time") ?? "");
    return { lat: Number(el.getAttribute("lat")), lon: Number(el.getAttribute("lon")), ...(Number.isFinite(time) ? { time } : {}) };
  };
  const out: Imported = { lines: [], polygons: [], points: [] };
  elements(doc, "wpt").forEach((w, i) => {
    const p = point(w);
    if (!valid(p)) return;
    const description = childText(w, "desc");
    out.points.push({ lat: p.lat, lon: p.lon, name: childText(w, "name") ?? `Waypoint ${i + 1}`, ...(description ? { description } : {}) });
  });
  elements(doc, "rte").forEach((r, i) => {
    const points = elements(r, "rtept").map(point).filter(valid);
    if (points.length >= 2) out.lines.push({ name: childText(r, "name") ?? `Route ${i + 1}`, points });
  });
  elements(doc, "trk").forEach((t, i) => {
    const points = elements(t, "trkpt").map(point).filter(valid);
    if (points.length >= 2) out.lines.push({ name: childText(t, "name") ?? `Track ${i + 1}`, points });
  });
  return out;
}

export type LinesAs = "actors" | "routes" | "shapes" | "skip";
export interface ImportChoices {
  lines: LinesAs;
  polygons: "shapes" | "skip";
  points: "markers" | "skip";
  /** When the new items appear, in seconds into the Run. */
  at: number;
  /** CoT type for new Actors. */
  actorType: string;
  /** Speed (m/s) for new Actors whose line has no times. */
  speed: number;
}

/** How closely imported lines are kept, in metres. */
export const IMPORT_TOLERANCE = 3;

/**
 * Add what was imported to the draft. A line with a time at every point becomes a Path
 * that moves as recorded: each Leg gets the speed it was driven at. Returns the new ids.
 */
export function addImported(d: Draft, imp: Imported, choice: ImportChoices): string[] {
  const added: string[] = [];
  const id = (text: string) => {
    const x = uniqueId(text, [...allIds(d), ...added]);
    added.push(x);
    return x;
  };
  const callsigns = new Set([...d.actors, ...d.markers].map((x) => x.callsign));
  const callsign = (name: string) => {
    let c = name.trim().toUpperCase().slice(0, 24) || "IMPORTED";
    for (let n = 2; callsigns.has(c); n++) c = `${name.trim().toUpperCase().slice(0, 21)}-${n}`;
    callsigns.add(c);
    return c;
  };

  for (const line of choice.lines === "skip" ? [] : imp.lines) {
    const points = simplify(line.points, IMPORT_TOLERANCE);
    if (choice.lines === "actors") {
      const timed = points.every((p) => p.time !== undefined);
      const path: DraftPoint[] = points.map((p) => ({ lat: p.lat, lon: p.lon }));
      let speed = choice.speed;
      if (timed) {
        const legSpeed = (i: number) => distance(points[i], points[i + 1]) / Math.max(1, (points[i + 1].time! - points[i].time!) / 1000);
        speed = Math.max(0.5, legSpeed(0));
        for (let i = 1; i < points.length - 1; i++) path[i].speed = Math.max(0.5, Math.round(legSpeed(i) * 100) / 100);
      }
      const cs = callsign(line.name);
      d.actors.push({ id: id(cs), callsign: cs, type: choice.actorType, appear: choice.at, path: { speed: Math.round(speed * 100) / 100, end: "hold", points: path } });
    } else if (choice.lines === "routes") {
      const pts = points.map((p) => ({ lat: p.lat, lon: p.lon }));
      d.routes.push({ id: id(`route-${line.name}`), name: line.name, points: pts, method: "driving", direction: "infil", color: line.color ?? "#ffffff", at: choice.at });
    } else {
      d.shapes.push({ id: id(line.name), kind: "line", label: line.name, points: points.map((p) => ({ lat: p.lat, lon: p.lon })), color: line.color ?? "#ff3b30", opacity: 0.2, at: choice.at });
    }
  }
  for (const poly of choice.polygons === "skip" ? [] : imp.polygons) {
    const pts = simplify(poly.points, IMPORT_TOLERANCE);
    const color = poly.color ?? "#ff3b30";
    d.shapes.push({ id: id(poly.name), kind: "polygon", label: poly.name, points: pts, color, fill: color, opacity: 0.2, at: choice.at });
  }
  for (const p of choice.points === "skip" ? [] : imp.points) {
    const cs = callsign(p.name);
    d.markers.push({ id: id(cs), callsign: cs, type: "b-m-p-s-m", lat: p.lat, lon: p.lon, at: choice.at, ...(p.description ? { remarks: p.description } : {}) });
  }
  return added;
}
