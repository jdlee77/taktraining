/**
 * The Scenario an Author is building. Drafts always hold real-world positions; a
 * relocatable Scenario is turned into positions relative to its design Anchor only
 * when it is written out.
 */
import { Document, isMap, Scalar, visit } from "yaml";
import { relativeTo, resolve } from "../geo.ts";
import {
  formatOffset,
  parseScenario,
  SCENARIO_FORMAT,
  type LatLon,
  type PathEnd,
  type Scenario,
  type TeamColor,
  type TeamRole,
} from "../scenario.ts";

export interface DraftOrbit {
  /** Metres. */
  radius: number;
  /** Seconds. */
  duration: number;
  direction: "clockwise" | "counterclockwise";
}

export interface DraftPoint extends LatLon {
  /** Metres per second from this waypoint on. */
  speed?: number;
  /** Seconds to stay here. */
  wait?: number;
  /** Metres above sea level from here on. */
  alt?: number;
  /** Run Time the Actor must reach this waypoint. */
  arrive?: number;
  orbit?: DraftOrbit;
}

export interface DraftActor {
  id: string;
  callsign: string;
  type: string;
  remarks?: string;
  team?: { role: TeamRole; color: TeamColor };
  /** Seconds into the Run. */
  appear: number;
  side?: string;
  /** Path speed (m/s) and end; a Follower's points are empty, it uses its leader's. */
  path: { speed: number; end: PathEnd; points: DraftPoint[] };
  /** Move along another Actor's Path, `delay` seconds behind it. */
  follow?: { actor: string; delay: number };
}

export interface DraftMarker extends LatLon {
  id: string;
  callsign: string;
  type: string;
  remarks?: string;
  at: number;
  until?: number;
  side?: string;
}

export interface DraftCue {
  id: string;
  name: string;
  at: number;
}

/** The Author's own grouping, such as "Convoy" or "OPFOR". Not sent to TAK Clients. */
export interface Side {
  id: string;
  name: string;
  color: string;
}

export interface Draft {
  id: string;
  name: string;
  description: string;
  placement: "fixed" | "relocatable";
  /** Where a relocatable Scenario was designed; its positions are written relative to this. */
  anchor: LatLon | null;
  actors: DraftActor[];
  markers: DraftMarker[];
  cues: DraftCue[];
  sides: Side[];
  /** When the draft was last changed (ms since 1970). */
  updated: number;
}

export function newDraft(name = "New Scenario"): Draft {
  return {
    id: randomId(),
    name,
    description: "",
    placement: "fixed",
    anchor: null,
    actors: [],
    markers: [],
    cues: [],
    sides: [],
    updated: Date.now(),
  };
}

export function randomId(): string {
  return globalThis.crypto.randomUUID().slice(0, 8);
}

/** An id made from `text` (lowercase, dashes) that isn't in `taken`. */
export function uniqueId(text: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

export const allIds = (d: Draft) => [...d.actors.map((a) => a.id), ...d.markers.map((m) => m.id)];

const round = (n: number, places: number) => Number(n.toFixed(places));

/**
 * The draft as the plain object a scenario.yaml holds. `forPreview` keeps real-world
 * positions whatever the placement, so the Builder can play it on its own map.
 */
export function toScenarioObject(d: Draft, { forPreview = false } = {}): Record<string, unknown> {
  const relative = d.placement === "relocatable" && !forPreview;
  if (relative && !d.anchor) throw new Error("A relocatable Scenario needs a design Anchor.");
  const pos = (p: LatLon) => {
    if (!relative) return { lat: round(p.lat, 7), lon: round(p.lon, 7) };
    const r = relativeTo(p, d.anchor!);
    return { east: round(r.east, 1), north: round(r.north, 1) };
  };
  const at = (seconds: number) => (forPreview ? seconds : formatOffset(seconds));

  const members: Record<string, string> = {};
  for (const item of [...d.actors, ...d.markers]) if (item.side) members[item.id] = item.side;

  const builder: Record<string, unknown> = {};
  if (d.anchor) builder.anchor = { lat: round(d.anchor.lat, 7), lon: round(d.anchor.lon, 7) };
  if (d.sides.length) builder.sides = d.sides.map((s) => ({ ...s }));
  if (Object.keys(members).length) builder.members = members;

  // Write the oldest format that holds everything, so older Presenter apps can still play it.
  const needs3 = d.actors.some((a) => a.follow || a.path.points.some((p) => p.alt !== undefined || p.arrive !== undefined || p.orbit));
  return {
    version: needs3 ? SCENARIO_FORMAT : 2,
    name: d.name,
    ...(d.description.trim() ? { description: d.description.trim() } : {}),
    placement: forPreview ? "fixed" : d.placement,
    actors: d.actors.map((a) => ({
      id: a.id,
      callsign: a.callsign,
      type: a.type,
      ...(a.remarks ? { remarks: a.remarks } : {}),
      ...(a.team ? { team: { ...a.team } } : {}),
      ...(a.follow
        ? { follow: { actor: a.follow.actor, delay: round(a.follow.delay, 1) } }
        : {
            ...(a.appear > 0 ? { appear: at(a.appear) } : {}),
            path: {
              speed: round(a.path.speed, 2),
              points: a.path.points.map((p) => ({
                ...pos(p),
                ...(p.speed !== undefined ? { speed: round(p.speed, 2) } : {}),
                ...(p.wait ? { wait: round(p.wait, 1) } : {}),
                ...(p.alt !== undefined ? { alt: round(p.alt, 1) } : {}),
                ...(p.arrive !== undefined ? { arrive: at(p.arrive) } : {}),
                ...(p.orbit ? { orbit: { radius: round(p.orbit.radius, 1), duration: round(p.orbit.duration, 1), direction: p.orbit.direction } } : {}),
              })),
              end: a.path.end,
            },
          }),
    })),
    timeline: [...d.markers]
      .sort((x, y) => x.at - y.at)
      .map((m) => ({
        at: at(m.at),
        marker: {
          id: m.id,
          callsign: m.callsign,
          type: m.type,
          position: pos(m),
          ...(m.remarks ? { remarks: m.remarks } : {}),
          ...(m.until !== undefined ? { until: at(m.until) } : {}),
        },
      })),
    cues: [...d.cues].sort((x, y) => x.at - y.at).map((c) => ({ name: c.name, at: at(c.at) })),
    ...(Object.keys(builder).length && !forPreview ? { builder } : {}),
  };
}

/** The draft as a Scenario the engine can play on the Builder's map (real-world positions). */
export function toPreviewScenario(d: Draft): Scenario {
  return parseScenario(JSON.stringify(toScenarioObject(d, { forPreview: true })), "preview");
}

/** The draft as scenario.yaml text. Each waypoint and position goes on one line. */
export function toYaml(d: Draft): string {
  const doc = new Document(toScenarioObject(d));
  visit(doc, {
    // "+01:30" is quoted so that no YAML reader mistakes it for a number.
    Scalar(_, node) {
      if (typeof node.value === "string" && /^\+\d/.test(node.value)) node.type = Scalar.QUOTE_DOUBLE;
    },
    Map(_, node) {
      if (isMap(node) && node.items.some((i) => ["lat", "east"].includes(String((i.key as { value?: unknown }).value))))
        node.flow = true;
    },
  });
  const header = `# Made with the TAK Training Scenario Builder.\n`;
  const text = header + doc.toString({ lineWidth: 0 });
  parseScenario(text, d.name); // never write a file the Presenter app can't read
  return text;
}

/**
 * Open a Scenario for editing. A relocatable Scenario is placed around its design
 * Anchor if it has one, otherwise around `fallbackAnchor` (such as the map's centre).
 */
export function fromScenario(s: Scenario, fallbackAnchor: LatLon): Draft {
  const b = (s.builder ?? {}) as { anchor?: LatLon; sides?: Side[]; members?: Record<string, string> };
  const anchor = s.placement === "relocatable" ? (isLatLon(b.anchor) ? b.anchor : fallbackAnchor) : isLatLon(b.anchor) ? b.anchor : null;
  const place = (p: Parameters<typeof resolve>[0]) => resolve(p, anchor ?? undefined);
  const members = b.members ?? {};
  const sides = Array.isArray(b.sides)
    ? b.sides.filter((x) => x && typeof x.id === "string" && typeof x.name === "string").map((x) => ({ id: x.id, name: x.name, color: typeof x.color === "string" ? x.color : "#4ea3ff" }))
    : [];
  const sideOf = (id: string) => (sides.some((x) => x.id === members[id]) ? members[id] : undefined);

  return {
    id: randomId(),
    name: s.name,
    description: s.description?.trim() ?? "",
    placement: s.placement,
    anchor,
    actors: s.actors.map((a) => ({
      id: a.id,
      callsign: a.callsign,
      type: a.type,
      ...(a.remarks ? { remarks: a.remarks } : {}),
      ...(a.team ? { team: { ...a.team } } : {}),
      appear: a.follow ? 0 : a.appear,
      ...(sideOf(a.id) ? { side: sideOf(a.id) } : {}),
      ...(a.follow ? { follow: { ...a.follow } } : {}),
      path: {
        speed: a.path.speed,
        end: a.path.end,
        // A Follower's Path is its leader's; it isn't kept twice.
        points: a.follow
          ? []
          : a.path.points.map((p) => {
              const { speed, wait, alt, arrive, orbit } = p;
              return {
                ...place(p),
                ...(speed !== undefined ? { speed } : {}),
                ...(wait ? { wait } : {}),
                ...(alt !== undefined ? { alt } : {}),
                ...(arrive !== undefined ? { arrive } : {}),
                ...(orbit ? { orbit: { radius: orbit.radius, duration: orbit.duration, direction: orbit.direction } } : {}),
              };
            }),
      },
    })),
    markers: s.timeline.map(({ at, marker }) => ({
      id: marker.id,
      callsign: marker.callsign,
      type: marker.type,
      ...(marker.remarks ? { remarks: marker.remarks } : {}),
      ...place(marker.position),
      at,
      ...(marker.until !== undefined ? { until: marker.until } : {}),
      ...(sideOf(marker.id) ? { side: sideOf(marker.id) } : {}),
    })),
    cues: s.cues.map((c) => ({ id: randomId(), name: c.name, at: c.at })),
    sides,
    updated: Date.now(),
  };
}

function isLatLon(p: unknown): p is LatLon {
  return !!p && typeof (p as LatLon).lat === "number" && typeof (p as LatLon).lon === "number";
}

/** A folder name for the exported zip, e.g. "night-convoy". */
export function folderName(d: Draft): string {
  return uniqueId(d.name, []);
}
