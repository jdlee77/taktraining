/**
 * The draft as a KML file, for Google Earth, ATAK, WinTAK and other GIS tools.
 *
 * Folders hold Actors, Markers, Routes and Shapes. Each Actor gets its Path as a line,
 * and a timed track (gx:Track) so Google Earth's time slider plays the movement.
 * Markers, Routes and Shapes carry a TimeSpan from when they appear until they're
 * removed. Times count from `start`, the moment the Run would begin.
 */
import { actorStateAt, destination, planPath, rectangleCorners } from "../geo.ts";
import { formatOffset, type Actor, type LatLon, type Scenario } from "../scenario.ts";
import { toPreviewScenario, type Draft, type DraftShape } from "./draft.ts";
import { colorForType } from "./icons.ts";

export const KML_TYPE = "application/vnd.google-earth.kml+xml";

export interface KmlOptions {
  /** When the Run would start: the track and TimeSpans count from here. Default: now. */
  start?: Date;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** "#rrggbb" and an opacity (0–1) as KML's aabbggrr. */
export function kmlColor(hex: string, opacity = 1): string {
  let h = hex.trim().replace(/^#/, "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) h = "ffffff";
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255).toString(16).padStart(2, "0");
  return (a + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2)).toLowerCase();
}

const num = (n: number, places: number) => String(Number(n.toFixed(places)));
const coord = (p: LatLon, alt?: number) => `${num(p.lon, 7)},${num(p.lat, 7)}${alt !== undefined ? `,${num(alt, 1)}` : ""}`;
const iso = (start: Date, seconds: number) => new Date(Math.round(start.getTime() + seconds * 1000)).toISOString().replace(/\.000Z$/, "Z");

/** A polygon round a circle, close enough for a map (one corner every 5°). */
function circlePoints(center: LatLon, radius: number): LatLon[] {
  const out: LatLon[] = [];
  for (let b = 0; b < 360; b += 5) out.push(destination(center, b, radius));
  return out;
}

function shapeRing(sh: DraftShape): LatLon[] {
  if (sh.kind === "circle") return circlePoints(sh.points[0], sh.radius ?? 100);
  if (sh.kind === "rectangle") return rectangleCorners(sh.points[0], sh.points[1]);
  return sh.points;
}

/** Positions along an Actor's movement, with seconds into the Run, for a gx:Track. */
export function trackOf(actor: Actor): { t: number; at: LatLon; alt?: number; course: number }[] {
  const plan = planPath(actor, undefined);
  const times = new Set<number>([0]);
  for (const s of plan.stretches) {
    times.add(s.start);
    times.add(s.end);
    // Viewers draw straight lines between track points, so circling needs many.
    if (s.kind === "orbit") for (let t = s.start; t < s.end; t += 5) times.add(t);
  }
  // One lap of a loop is enough; the rest repeats it.
  const sorted = [...times].filter((t) => t >= 0 && t <= plan.duration).sort((a, b) => a - b);
  const out: { t: number; at: LatLon; alt?: number; course: number }[] = [];
  for (const local of sorted) {
    const t = actor.appear + local;
    // Just inside the end so a looping Path ends where its lap does, not back at the start.
    const s = actorStateAt(actor, plan.loops && local === plan.duration ? t - 1e-6 : t, undefined, plan);
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.t - t) < 1e-3) continue;
    out.push({ t, at: s.position, alt: s.alt, course: s.course });
  }
  return out;
}

interface Item {
  name: string;
  remarks?: string;
  at?: number;
  until?: number;
  extra?: [string, string][];
}

function description(item: Item): string {
  const rows: string[] = [];
  if (item.remarks) rows.push(esc(item.remarks).replace(/\n/g, "<br/>"));
  if (item.at !== undefined) rows.push(`Appears at ${formatOffset(item.at)}`);
  if (item.until !== undefined) rows.push(`Removed at ${formatOffset(item.until)}`);
  for (const [k, v] of item.extra ?? []) rows.push(`${esc(k)}: ${esc(v)}`);
  return rows.length ? `<description><![CDATA[${rows.join("<br/>").replace(/]]>/g, "]]&gt;")}]]></description>` : "";
}

function timeSpan(start: Date, at: number, until?: number): string {
  if (at <= 0 && until === undefined) return "";
  return `<TimeSpan>${at > 0 ? `<begin>${iso(start, at)}</begin>` : ""}${until !== undefined ? `<end>${iso(start, until)}</end>` : ""}</TimeSpan>`;
}

/** The whole draft as KML text. */
export function draftToKml(draft: Draft, { start = new Date(Math.floor(Date.now() / 1000) * 1000) }: KmlOptions = {}): string {
  // Timing needs a playable draft; without one, Paths are still drawn from the draft.
  let preview: Scenario | null = null;
  try {
    preview = toPreviewScenario(draft);
  } catch {
    preview = null;
  }
  const sideOf = (id?: string) => draft.sides.find((s) => s.id === id);
  // One <Style> per distinct look, by key.
  const styles = new Map<string, { id: string; body: string }>();
  const style = (key: string, body: string) => {
    let s = styles.get(key);
    if (!s) styles.set(key, (s = { id: `s${styles.size}`, body }));
    return `#${s.id}`;
  };
  const pointStyle = (color: string) =>
    style(`point|${color}`, `<IconStyle><color>${kmlColor(color)}</color><scale>1</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle>`);
  const lineStyle = (color: string, width = 3) => style(`line|${color}|${width}`, `<LineStyle><color>${kmlColor(color)}</color><width>${width}</width></LineStyle>`);
  const areaStyle = (color: string, fill: string | undefined, opacity: number) =>
    style(
      `area|${color}|${fill ?? ""}|${opacity}`,
      `<LineStyle><color>${kmlColor(color)}</color><width>2</width></LineStyle><PolyStyle><color>${kmlColor(fill ?? color, fill ? opacity : 0)}</color><fill>${fill ? 1 : 0}</fill></PolyStyle>`,
    );
  const trackStyle = (color: string) =>
    style(
      `track|${color}`,
      `<IconStyle><color>${kmlColor(color)}</color><Icon><href>http://maps.google.com/mapfiles/kml/shapes/track.png</href></Icon></IconStyle><LineStyle><color>${kmlColor(color, 0.6)}</color><width>2</width></LineStyle>`,
    );

  const folder = (name: string, parts: string[]) => (parts.length ? `<Folder><name>${esc(name)}</name>${parts.join("")}</Folder>` : "");

  // Actors: a Path line and a timed track for each.
  const paths: string[] = [];
  const tracks: string[] = [];
  for (const a of draft.actors) {
    const actor = preview?.actors.find((x) => x.id === a.id);
    const color = sideOf(a.side)?.color ?? colorForType(a.type);
    const pts = (actor ? actor.path.points : a.path.points) as (LatLon & { alt?: number })[];
    if (pts.length < 2) continue;
    const hasAlt = pts.some((p) => p.alt !== undefined);
    let lastAlt: number | undefined;
    const coords = pts.map((p) => {
      lastAlt = p.alt ?? lastAlt;
      return coord(p, hasAlt ? lastAlt ?? 0 : undefined);
    });
    const info: Item = {
      name: a.callsign,
      remarks: a.remarks,
      extra: [
        ["Type", a.type],
        ...(sideOf(a.side) ? ([["Side", sideOf(a.side)!.name]] as [string, string][]) : []),
        ...(a.follow ? ([["Follows", draft.actors.find((x) => x.id === a.follow!.actor)?.callsign ?? a.follow.actor]] as [string, string][]) : []),
        ["At the end", a.path.end],
      ],
    };
    paths.push(
      `<Placemark id="${esc(a.id)}-path"><name>${esc(a.callsign)}</name>${description(info)}<styleUrl>${lineStyle(color)}</styleUrl>` +
        `<LineString><tessellate>1</tessellate><altitudeMode>${hasAlt ? "absolute" : "clampToGround"}</altitudeMode><coordinates>${coords.join(" ")}</coordinates></LineString></Placemark>`,
    );
    const track = actor ? trackOf(actor) : [];
    if (track.length > 1) {
      const trackAlt = track.some((p) => p.alt !== undefined);
      tracks.push(
        `<Placemark id="${esc(a.id)}-track"><name>${esc(a.callsign)}</name>${description(info)}<styleUrl>${trackStyle(color)}</styleUrl>` +
          `<gx:Track><altitudeMode>${trackAlt ? "absolute" : "clampToGround"}</altitudeMode>` +
          track.map((p) => `<when>${iso(start, p.t)}</when>`).join("") +
          track.map((p) => `<gx:coord>${coord(p.at, trackAlt ? p.alt ?? 0 : undefined).replace(/,/g, " ")}</gx:coord>`).join("") +
          track.map((p) => `<gx:angles>${num(p.course, 1)} 0 0</gx:angles>`).join("") +
          `</gx:Track></Placemark>`,
      );
    }
  }

  const markers = draft.markers.map((m) => {
    const color = sideOf(m.side)?.color ?? colorForType(m.type);
    const info: Item = { name: m.callsign, remarks: m.remarks, at: m.at, until: m.until, extra: [["Type", m.type], ...(sideOf(m.side) ? ([["Side", sideOf(m.side)!.name]] as [string, string][]) : [])] };
    return `<Placemark id="${esc(m.id)}"><name>${esc(m.callsign)}</name>${description(info)}${timeSpan(start, m.at, m.until)}<styleUrl>${pointStyle(color)}</styleUrl><Point><coordinates>${coord(m)}</coordinates></Point></Placemark>`;
  });

  const routes = draft.routes.map((r) => {
    const info: Item = { name: r.name, remarks: r.remarks, at: r.at, until: r.until, extra: [["Method", r.method], ["Direction", r.direction]] };
    const span = timeSpan(start, r.at, r.until);
    const line = `<Placemark id="${esc(r.id)}"><name>${esc(r.name)}</name>${description(info)}${span}<styleUrl>${lineStyle(r.color, 4)}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${r.points.map((p) => coord(p)).join(" ")}</coordinates></LineString></Placemark>`;
    const checkpoints = r.points
      .map((p, i) => ({ p, i }))
      .filter(({ p, i }) => p.name || i === 0 || i === r.points.length - 1)
      .map(({ p, i }) => `<Placemark><name>${esc(p.name ?? (i === 0 ? "SP" : "VDO"))}</name>${span}<styleUrl>${pointStyle(r.color)}</styleUrl><Point><coordinates>${coord(p)}</coordinates></Point></Placemark>`);
    return folder(r.name, [line, ...checkpoints]);
  });

  const shapes = draft.shapes.map((sh) => {
    const name = sh.label || `${sh.kind[0].toUpperCase()}${sh.kind.slice(1)}`;
    const info: Item = { name, remarks: sh.remarks, at: sh.at, until: sh.until, extra: sh.kind === "circle" ? [["Radius", `${num(sh.radius ?? 100, 1)} m`]] : [] };
    const head = `<Placemark id="${esc(sh.id)}"><name>${esc(name)}</name>${description(info)}${timeSpan(start, sh.at, sh.until)}`;
    if (sh.kind === "line")
      return `${head}<styleUrl>${lineStyle(sh.color)}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${sh.points.map((p) => coord(p)).join(" ")}</coordinates></LineString></Placemark>`;
    const ring = shapeRing(sh);
    const closed = [...ring, ring[0]].map((p) => coord(p)).join(" ");
    return `${head}<styleUrl>${areaStyle(sh.color, sh.fill, sh.opacity)}</styleUrl><Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${closed}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
  });

  const body = [
    folder("Actor Paths", paths),
    folder("Actor movement", tracks),
    folder("Markers", markers),
    folder("Routes", routes),
    folder("Shapes", shapes),
  ].join("");
  const styleXml = [...styles.values()].map((x) => `<Style id="${x.id}">${x.body}</Style>`).join("");
  const desc = [draft.description.trim(), `Made with the TAK Training Scenario Builder. Times count from ${iso(start, 0)}, the start of the Run.`]
    .filter(Boolean)
    .map(esc)
    .join("<br/>");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>` +
    `<name>${esc(draft.name)}</name><description><![CDATA[${desc}]]></description><open>1</open>${styleXml}${body}</Document></kml>\n`
  );
}
