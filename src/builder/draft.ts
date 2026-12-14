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
  type AlertKind,
  type LatLon,
  type PathEnd,
  type RouteMethod,
  type ShapeKind,
  type Scenario,
  type TeamColor,
  type TeamRole,
} from "../scenario.ts";
import type { WizardAnswers } from "./wizard.ts";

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
  /** The Views that show this item, by id; left out for every View. */
  views?: string[];
  callsign: string;
  type: string;
  /** An iconset icon ("UID/group/file.png"), drawn by TAK Clients that have the iconset. */
  icon?: string;
  remarks?: string;
  team?: { role: TeamRole; color: TeamColor };
  /** Seconds into the Run. */
  appear: number;
  side?: string;
  /** Path speed (m/s) and end; a Follower's points are empty, it uses its leader's. */
  path: { speed: number; end: PathEnd; points: DraftPoint[] };
  /** Move along another Actor's Path, `delay` seconds behind it. */
  follow?: { actor: string; delay: number };
  /** The Path was snapped to roads (it doesn't fit roads elsewhere once relocated). */
  snapped?: boolean;
}

export interface DraftMarker extends LatLon {
  id: string;
  /** The Views that show this item, by id; left out for every View. */
  views?: string[];
  callsign: string;
  type: string;
  /** An iconset icon ("UID/group/file.png"), drawn by TAK Clients that have the iconset. */
  icon?: string;
  remarks?: string;
  at: number;
  until?: number;
  side?: string;
}

export interface DraftRoute {
  id: string;
  /** The Views that show this item, by id; left out for every View. */
  views?: string[];
  name: string;
  /** Named points are checkpoints. */
  points: (LatLon & { name?: string })[];
  method: RouteMethod;
  direction: "infil" | "exfil";
  color: string;
  remarks?: string;
  at: number;
  until?: number;
  side?: string;
  /** The Actor whose Path this Route was copied from, to warn when they no longer match. */
  fromPath?: string;
  /** Snapped to roads. */
  snapped?: boolean;
}

export interface DraftShape {
  id: string;
  /** The Views that show this item, by id; left out for every View. */
  views?: string[];
  kind: ShapeKind;
  label?: string;
  /** Circle: the centre. Rectangle: two opposite corners. Polygon and line: the points. */
  points: LatLon[];
  radius?: number;
  color: string;
  fill?: string;
  opacity: number;
  remarks?: string;
  at: number;
  until?: number;
  side?: string;
}

export interface DraftAlert {
  id: string;
  /** The Views that show this item, by id; left out for every View. */
  views?: string[];
  actor: string;
  kind: AlertKind;
  at: number;
  until?: number;
}

export interface DraftChat {
  id: string;
  /** The Views that show this item, by id; left out for every View. */
  views?: string[];
  from: string;
  text: string;
  at: number;
}

export interface DraftCue {
  id: string;
  name: string;
  at: number;
}

/** What one role sees, such as Command or Company. Each View gets its own Data Sync. */
export interface DraftView {
  id: string;
  name: string;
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
  routes: DraftRoute[];
  shapes: DraftShape[];
  alerts: DraftAlert[];
  chats: DraftChat[];
  cues: DraftCue[];
  sides: Side[];
  /** The Views, one Data Sync each; empty for a single Data Sync. */
  views: DraftView[];
  /**
   * The wizard's answers, if the wizard made this draft, and the Paths and Routes it
   * couldn't snap to roads. Kept in the Scenario's `builder` section.
   */
  wizard?: { answers: WizardAnswers; unsnapped?: string[] };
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
    routes: [],
    shapes: [],
    alerts: [],
    chats: [],
    cues: [],
    sides: [],
    views: [],
    updated: Date.now(),
  };
}

/** A draft saved by an older Builder, with what's been added since. */
export function upgradeDraft(d: Draft): Draft {
  return { ...d, routes: d.routes ?? [], shapes: d.shapes ?? [], alerts: d.alerts ?? [], chats: d.chats ?? [], views: d.views ?? [] };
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

export const allIds = (d: Draft) =>
  [...d.actors, ...d.markers, ...d.routes, ...d.shapes, ...d.alerts, ...d.chats].map((x) => x.id);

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
  for (const item of [...d.actors, ...d.markers, ...d.routes, ...d.shapes]) if (item.side) members[item.id] = item.side;

  const builder: Record<string, unknown> = {};
  if (d.anchor) builder.anchor = { lat: round(d.anchor.lat, 7), lon: round(d.anchor.lon, 7) };
  if (d.sides.length) builder.sides = d.sides.map((s) => ({ ...s }));
  if (Object.keys(members).length) builder.members = members;
  const routePaths = Object.fromEntries(d.routes.filter((r) => r.fromPath).map((r) => [r.id, r.fromPath]));
  if (Object.keys(routePaths).length) builder.routePaths = routePaths;
  const snapped = [...d.actors, ...d.routes].filter((x) => x.snapped).map((x) => x.id);
  if (snapped.length) builder.snapped = snapped;
  if (d.wizard) builder.wizard = JSON.parse(JSON.stringify(d.wizard));

  // An item's Views, left out when it shows in all of them (or the draft has none).
  const viewIds = new Set(d.views.map((v) => v.id));
  const views = (x: { views?: string[] }) => {
    const v = (x.views ?? []).filter((id) => viewIds.has(id));
    return v.length && v.length < viewIds.size ? { views: v } : {};
  };

  // Write the oldest format that holds everything, so older Presenter apps can still play it.
  const needs6 = d.views.length > 0;
  const needs5 = [...d.actors, ...d.markers].some((x) => x.icon);
  const needs4 = d.routes.length + d.shapes.length + d.alerts.length + d.chats.length > 0;
  const needs3 = d.actors.some((a) => a.follow || a.path.points.some((p) => p.alt !== undefined || p.arrive !== undefined || p.orbit));
  const until = (u: number | undefined) => (u !== undefined ? { until: at(u) } : {});
  const remarks = (r: string | undefined) => (r ? { remarks: r } : {});
  const timeline: { at: number; event: Record<string, unknown> }[] = [
    ...d.markers.map((m) => ({
      at: m.at,
      event: { marker: { id: m.id, callsign: m.callsign, type: m.type, ...(m.icon ? { icon: m.icon } : {}), position: pos(m), ...remarks(m.remarks), ...until(m.until), ...views(m) } },
    })),
    ...d.routes.map((r) => ({
      at: r.at,
      event: {
        route: {
          id: r.id,
          name: r.name,
          points: r.points.map((p) => ({ ...pos(p), ...(p.name ? { name: p.name } : {}) })),
          method: r.method,
          direction: r.direction,
          color: r.color,
          ...remarks(r.remarks),
          ...until(r.until),
          ...views(r),
        },
      },
    })),
    ...d.shapes.map((sh) => ({
      at: sh.at,
      event: {
        shape: {
          id: sh.id,
          kind: sh.kind,
          ...(sh.label ? { label: sh.label } : {}),
          points: sh.points.map(pos),
          ...(sh.kind === "circle" ? { radius: round(sh.radius ?? 100, 1) } : {}),
          color: sh.color,
          ...(sh.fill && sh.kind !== "line" ? { fill: sh.fill, opacity: round(sh.opacity, 2) } : {}),
          ...remarks(sh.remarks),
          ...until(sh.until),
          ...views(sh),
        },
      },
    })),
    ...d.alerts.map((a) => ({ at: a.at, event: { alert: { id: a.id, actor: a.actor, kind: a.kind, ...until(a.until), ...views(a) } } })),
    ...d.chats.map((c) => ({ at: c.at, event: { chat: { id: c.id, from: c.from, text: c.text, ...views(c) } } })),
  ];
  return {
    version: needs6 ? 6 : needs5 ? 5 : needs4 ? 4 : needs3 ? 3 : 2,
    name: d.name,
    ...(d.description.trim() ? { description: d.description.trim() } : {}),
    placement: forPreview ? "fixed" : d.placement,
    actors: d.actors.map((a) => ({
      id: a.id,
      callsign: a.callsign,
      type: a.type,
      ...(a.icon ? { icon: a.icon } : {}),
      ...(a.remarks ? { remarks: a.remarks } : {}),
      ...(a.team ? { team: { ...a.team } } : {}),
      ...views(a),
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
    ...(needs6 ? { views: d.views.map((v) => ({ id: v.id, name: v.name })) } : {}),
    timeline: timeline.sort((x, y) => x.at - y.at).map((e) => ({ at: at(e.at), ...e.event })),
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
  const b = (s.builder ?? {}) as { anchor?: LatLon; sides?: Side[]; members?: Record<string, string>; routePaths?: Record<string, string>; snapped?: string[]; wizard?: Draft["wizard"] };
  const routePaths = b.routePaths ?? {};
  const snapped = new Set(Array.isArray(b.snapped) ? b.snapped : []);
  const snappedField = (id: string) => (snapped.has(id) ? { snapped: true } : {});
  const anchor = s.placement === "relocatable" ? (isLatLon(b.anchor) ? b.anchor : fallbackAnchor) : isLatLon(b.anchor) ? b.anchor : null;
  const place = (p: Parameters<typeof resolve>[0]) => resolve(p, anchor ?? undefined);
  const members = b.members ?? {};
  const sides = Array.isArray(b.sides)
    ? b.sides.filter((x) => x && typeof x.id === "string" && typeof x.name === "string").map((x) => ({ id: x.id, name: x.name, color: typeof x.color === "string" ? x.color : "#4ea3ff" }))
    : [];
  const viewsField = (v: string[] | undefined) => (v?.length ? { views: [...v] } : {});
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
      ...(a.icon ? { icon: a.icon } : {}),
      ...(a.remarks ? { remarks: a.remarks } : {}),
      ...(a.team ? { team: { ...a.team } } : {}),
      ...viewsField(a.views),
      appear: a.follow ? 0 : a.appear,
      ...(sideOf(a.id) ? { side: sideOf(a.id) } : {}),
      ...(a.follow ? { follow: { ...a.follow } } : {}),
      ...snappedField(a.id),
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
    markers: s.timeline.flatMap((e) =>
      "marker" in e
        ? [{
            id: e.marker.id,
            ...viewsField(e.marker.views),
            callsign: e.marker.callsign,
            type: e.marker.type,
            ...(e.marker.icon ? { icon: e.marker.icon } : {}),
            ...(e.marker.remarks ? { remarks: e.marker.remarks } : {}),
            ...place(e.marker.position),
            at: e.at,
            ...(e.marker.until !== undefined ? { until: e.marker.until } : {}),
            ...(sideOf(e.marker.id) ? { side: sideOf(e.marker.id) } : {}),
          }]
        : [],
    ),
    routes: s.timeline.flatMap((e) =>
      "route" in e
        ? [{
            id: e.route.id,
            ...viewsField(e.route.views),
            name: e.route.name,
            points: e.route.points.map((p) => ({ ...place(p), ...(p.name ? { name: p.name } : {}) })),
            method: e.route.method,
            direction: e.route.direction,
            color: e.route.color,
            ...(e.route.remarks ? { remarks: e.route.remarks } : {}),
            at: e.at,
            ...(e.route.until !== undefined ? { until: e.route.until } : {}),
            ...(sideOf(e.route.id) ? { side: sideOf(e.route.id) } : {}),
            ...(typeof routePaths[e.route.id] === "string" ? { fromPath: routePaths[e.route.id] } : {}),
            ...snappedField(e.route.id),
          }]
        : [],
    ),
    shapes: s.timeline.flatMap((e) =>
      "shape" in e
        ? [{
            id: e.shape.id,
            ...viewsField(e.shape.views),
            kind: e.shape.kind,
            ...(e.shape.label ? { label: e.shape.label } : {}),
            points: e.shape.points.map(place),
            ...(e.shape.radius !== undefined ? { radius: e.shape.radius } : {}),
            color: e.shape.color,
            ...(e.shape.fill ? { fill: e.shape.fill } : {}),
            opacity: e.shape.opacity,
            ...(e.shape.remarks ? { remarks: e.shape.remarks } : {}),
            at: e.at,
            ...(e.shape.until !== undefined ? { until: e.shape.until } : {}),
            ...(sideOf(e.shape.id) ? { side: sideOf(e.shape.id) } : {}),
          }]
        : [],
    ),
    alerts: s.timeline.flatMap((e) =>
      "alert" in e ? [{ id: e.alert.id, ...viewsField(e.alert.views), actor: e.alert.actor, kind: e.alert.kind, at: e.at, ...(e.alert.until !== undefined ? { until: e.alert.until } : {}) }] : [],
    ),
    chats: s.timeline.flatMap((e) => ("chat" in e ? [{ id: e.chat.id, ...viewsField(e.chat.views), from: e.chat.from, text: e.chat.text, at: e.at }] : [])),
    cues: s.cues.map((c) => ({ id: randomId(), name: c.name, at: c.at })),
    sides,
    views: s.views.map((v) => ({ id: v.id, name: v.name })),
    ...(b.wizard && typeof b.wizard === "object" && b.wizard.answers ? { wizard: b.wizard } : {}),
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
