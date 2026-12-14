/**
 * The Scenario wizard: questions in, a full draft out. Each Scenario type knows the
 * places it needs (tapped on the map), its own questions and its story beats; `plan`
 * lays the type out from the answers, and `buildDraft` snaps ground Paths to roads and
 * turns the plan into an ordinary draft. Nothing here guesses a position from text:
 * every place comes from a tap, or is worked out from the tapped ones.
 */
import { ICONS, iconsetPath } from "../iconset.ts";
import { bearing, destination, distance } from "../geo.ts";
import type { AlertKind, LatLon, PathEnd } from "../scenario.ts";
import {
  newDraft, uniqueId,
  type Draft, type DraftActor, type DraftAlert, type DraftChat, type DraftCue, type DraftMarker, type DraftPoint, type DraftRoute, type DraftShape, type Side,
} from "./draft.ts";
import type { RoadProfile } from "./roads.ts";
import { cotType } from "./symbols.ts";

// ---- What the wizard asks -------------------------------------------------

export type Service = "law" | "fire" | "ems" | "military" | "sar";
export type WizardTypeId = "pursuit" | "patrol" | "incident" | "search" | "medevac" | "wildfire" | "custom";

export interface PlaceSpec {
  key: string;
  /** What to tap, e.g. "Tap where the suspect starts". */
  prompt: string;
  /** If left out, the wizard works it out from the other places. */
  optional?: boolean;
}

export interface QuestionSpec {
  key: string;
  label: string;
  kind: "choice" | "number" | "text";
  options?: { value: string; label: string }[];
  default: string | number;
  help?: string;
  /** For numbers. */
  min?: number;
  max?: number;
}

export interface BeatSpec {
  id: string;
  name: string;
  /** Where it falls by default, as a fraction of the total length. */
  at: number;
  /** Only with air support, or only with the climax alert. */
  needs?: "air" | "alert";
}

export interface WizardType {
  id: WizardTypeId;
  name: string;
  blurb: string;
  services: Service[];
  places: PlaceSpec[];
  questions: QuestionSpec[];
  beats: BeatSpec[];
  units: { min: number; max: number; default: number; label: string };
  /** Minutes. */
  length: number;
}

export interface CustomActor {
  callsign: string;
  kind: CustomKind;
  start: LatLon;
  end: LatLon;
  /** The beat it gets to its end point by. */
  arriveBeat: string;
}

export type CustomKind = "unit" | "vehicle" | "person" | "aircraft" | "boat" | "hostile-vehicle" | "hostile-person";

export interface WizardAnswers {
  type: WizardTypeId;
  name: string;
  /** What Participants should learn; becomes the description. */
  purpose: string;
  placement: "fixed" | "relocatable";
  /** Seconds. */
  length: number;
  service: Service;
  units: number;
  air: boolean;
  chats: boolean;
  alert: boolean;
  places: Record<string, LatLon>;
  options: Record<string, string | number>;
  /** Times the Author set for beats, in seconds, by beat id. */
  beatTimes: Record<string, number>;
  /** Chat text the Author changed, by chat key. */
  chatText: Record<string, string>;
  /** Beat names, and the chat line for a beat, as Claude suggested them (by beat id). */
  beatNames?: Record<string, string>;
  beatText?: Record<string, string>;
  /** What the Author told Claude about a place, by place key, to show when they tap it. */
  placeHints?: Record<string, string>;
  /** What the Author told Claude, and Claude's questions with the answers. */
  conversation?: { description: string; turns: { question: string; answer: string }[] };
  /** Keys of planned items the Author unticked. */
  excluded: string[];
  /** The Custom type's Actors and beat names. */
  custom?: { actors: CustomActor[]; beats: string[] };
}

export const SERVICES: Record<Service, {
  name: string;
  /** Callsign prefix, and 2525C function code, for vehicles, people on foot and aircraft. */
  vehicle: [string, string];
  foot: [string, string];
  air: [string, string, string];
  command: string;
  alert: AlertKind;
}> = {
  law: { name: "Law enforcement", vehicle: ["PATROL", "UULC"], foot: ["OFFICER", "UULC"], air: ["AIR", "A", "CH"], command: "COMMAND POST", alert: "in-contact" },
  fire: { name: "Fire", vehicle: ["ENGINE", "EVU"], foot: ["CREW", "UCE"], air: ["HELITACK", "A", "CH"], command: "ICP", alert: "ring-the-bell" },
  ems: { name: "EMS", vehicle: ["MEDIC", "EVUA"], foot: ["MEDIC", "USM"], air: ["MEDEVAC", "A", "MHO"], command: "EMS COMMAND", alert: "911" },
  military: { name: "Military", vehicle: ["ALPHA", "UCIM"], foot: ["ALPHA", "UCI"], air: ["EAGLE", "A", "MHU"], command: "TOC", alert: "in-contact" },
  sar: { name: "Search and rescue", vehicle: ["SAR", "UCVS"], foot: ["SAR", "UCVS"], air: ["RESCUE", "A", "MHH"], command: "ICP", alert: "ring-the-bell" },
};

const ALL: Service[] = ["law", "fire", "ems", "military", "sar"];

export const WIZARD_TYPES: WizardType[] = [
  {
    id: "pursuit",
    name: "Vehicle pursuit",
    blurb: "A suspect drives off, units follow, and it ends with a stop, a crash or a foot chase.",
    services: ["law", "military"],
    places: [
      { key: "start", prompt: "Tap where the suspect starts" },
      { key: "end", prompt: "Tap where the pursuit ends" },
      { key: "command", prompt: "Tap the command post (optional)", optional: true },
    ],
    questions: [
      { key: "suspect", label: "The suspect is", kind: "choice", default: "vehicle", options: [{ value: "vehicle", label: "In a vehicle" }, { value: "person", label: "On foot" }] },
      { key: "ending", label: "It ends with", kind: "choice", default: "stop", options: [{ value: "stop", label: "The suspect stopping" }, { value: "crash", label: "A crash" }, { value: "foot", label: "The suspect fleeing on foot" }] },
      { key: "headStart", label: "Seconds before the first unit joins", kind: "number", default: 15, min: 0, max: 300 },
    ],
    beats: [
      { id: "begin", name: "Pursuit begins", at: 0.05 },
      { id: "air", name: "Air unit arrives", at: 0.3, needs: "air" },
      { id: "stop", name: "Suspect stops", at: 0.55 },
      { id: "perimeter", name: "Perimeter set", at: 0.7 },
      { id: "contact", name: "Contact", at: 0.8, needs: "alert" },
    ],
    units: { min: 1, max: 6, default: 2, label: "Pursuing units" },
    length: 6,
  },
  {
    id: "patrol",
    name: "Patrol or convoy",
    blurb: "Units drive a route with checkpoints (SP, CP, RP), with a halt or contact on the way.",
    services: ALL,
    places: [
      { key: "start", prompt: "Tap the start point (SP)" },
      { key: "end", prompt: "Tap the release point (RP)" },
      { key: "contact", prompt: "Tap where they halt or make contact (optional)", optional: true },
    ],
    questions: [
      { key: "checkpoints", label: "Checkpoints between SP and RP", kind: "number", default: 2, min: 0, max: 6 },
      { key: "spacing", label: "Metres between vehicles", kind: "number", default: 50, min: 10, max: 500 },
      { key: "halt", label: "Seconds halted at the contact point", kind: "number", default: 60, min: 0, max: 900 },
    ],
    beats: [
      { id: "depart", name: "Depart SP", at: 0.05 },
      { id: "halt", name: "Halt", at: 0.45 },
      { id: "contact", name: "Contact", at: 0.47, needs: "alert" },
      { id: "air", name: "Air support on station", at: 0.55, needs: "air" },
      { id: "arrive", name: "Arrive at RP", at: 0.9 },
    ],
    units: { min: 1, max: 10, default: 4, label: "Vehicles" },
    length: 8,
  },
  {
    id: "incident",
    name: "Incident and perimeter",
    blurb: "Units respond to an incident from different directions, set up staging and command, and form a perimeter.",
    services: ALL,
    places: [
      { key: "incident", prompt: "Tap the incident" },
      { key: "staging", prompt: "Tap the staging area (optional)", optional: true },
      { key: "command", prompt: "Tap the command post (optional)", optional: true },
    ],
    questions: [
      { key: "label", label: "What happened", kind: "text", default: "", help: "Shown on the incident marker, e.g. STRUCTURE FIRE or SHOTS FIRED." },
      { key: "radius", label: "Perimeter radius (m)", kind: "number", default: 300, min: 50, max: 3000 },
      { key: "from", label: "Units come from about this far (m)", kind: "number", default: 2500, min: 300, max: 20000 },
    ],
    beats: [
      { id: "reported", name: "Incident reported", at: 0.03 },
      { id: "first", name: "First unit on scene", at: 0.3 },
      { id: "command", name: "Command established", at: 0.38 },
      { id: "air", name: "Air unit overhead", at: 0.5, needs: "air" },
      { id: "perimeter", name: "Perimeter set", at: 0.65 },
      { id: "contact", name: "Emergency", at: 0.72, needs: "alert" },
    ],
    units: { min: 1, max: 8, default: 4, label: "Responding units" },
    length: 8,
  },
  {
    id: "search",
    name: "Search",
    blurb: "Teams sweep sectors of a search area until the missing person is found.",
    services: ["sar", "law", "fire", "military"],
    places: [
      { key: "cornerA", prompt: "Tap one corner of the search area" },
      { key: "cornerB", prompt: "Tap the opposite corner" },
      { key: "base", prompt: "Tap the search base (optional)", optional: true },
      { key: "found", prompt: "Tap where the person is found (optional)", optional: true },
    ],
    questions: [
      { key: "spacing", label: "Metres between sweep lanes", kind: "number", default: 100, min: 10, max: 1000 },
      { key: "subject", label: "Who's missing", kind: "text", default: "MISSING PERSON" },
    ],
    beats: [
      { id: "begin", name: "Search begins", at: 0.03 },
      { id: "sectors", name: "Teams in their sectors", at: 0.2 },
      { id: "air", name: "Air search starts", at: 0.3, needs: "air" },
      { id: "found", name: "Subject found", at: 0.7 },
      { id: "contact", name: "Medical help needed", at: 0.72, needs: "alert" },
      { id: "complete", name: "Search complete", at: 0.9 },
    ],
    units: { min: 1, max: 8, default: 3, label: "Search teams" },
    length: 10,
  },
  {
    id: "medevac",
    name: "Casualty and medevac",
    blurb: "A casualty is reported, an ambulance reaches them, and (with air support) a helicopter takes them from a landing zone to hospital.",
    services: ALL,
    places: [
      { key: "casualty", prompt: "Tap the casualty" },
      { key: "hospital", prompt: "Tap the hospital" },
      { key: "lz", prompt: "Tap the landing zone (optional)", optional: true },
      { key: "ambulance", prompt: "Tap where the ambulance starts (optional)", optional: true },
    ],
    questions: [
      { key: "loading", label: "Seconds treating and loading the casualty", kind: "number", default: 90, min: 0, max: 900 },
    ],
    beats: [
      { id: "reported", name: "Casualty reported", at: 0.02 },
      { id: "onscene", name: "Ambulance on scene", at: 0.3 },
      { id: "lz", name: "Helicopter lands at LZ", at: 0.55, needs: "air" },
      { id: "handover", name: "Casualty handed over", at: 0.62, needs: "air" },
      { id: "hospital", name: "Arrives at hospital", at: 0.9 },
    ],
    units: { min: 1, max: 4, default: 1, label: "Other units responding" },
    length: 8,
  },
  {
    id: "wildfire",
    name: "Wildfire",
    blurb: "A fire starts and grows with the wind; engines, crews, a dozer and aircraft work it until the line is complete.",
    services: ["fire"],
    places: [
      { key: "ignition", prompt: "Tap where the fire starts" },
      { key: "command", prompt: "Tap the ICP (optional)", optional: true },
      { key: "water", prompt: "Tap a water source for helicopters (optional)", optional: true },
    ],
    questions: [
      { key: "wind", label: "Wind from", kind: "choice", default: "SW", options: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].map((d) => ({ value: d, label: d })) },
      { key: "size", label: "Final fire length (m)", kind: "number", default: 1500, min: 200, max: 20000 },
    ],
    beats: [
      { id: "reported", name: "Smoke reported", at: 0.02 },
      { id: "first", name: "First engine on scene", at: 0.2 },
      { id: "command", name: "ICP established", at: 0.25 },
      { id: "air", name: "Air attack", at: 0.4, needs: "air" },
      { id: "spot", name: "Spot fire", at: 0.6 },
      { id: "contact", name: "Crew in trouble", at: 0.65, needs: "alert" },
      { id: "contained", name: "Line complete", at: 0.9 },
    ],
    units: { min: 1, max: 8, default: 3, label: "Engines" },
    length: 12,
  },
  {
    id: "custom",
    name: "Custom",
    blurb: "Name your own Actors and tap where each starts and ends; the wizard times them to your story.",
    services: ALL,
    places: [],
    questions: [],
    beats: [],
    units: { min: 0, max: 0, default: 0, label: "" },
    length: 6,
  },
];

export const wizardType = (id: WizardTypeId) => WIZARD_TYPES.find((t) => t.id === id)!;

export const CUSTOM_KINDS: { kind: CustomKind; label: string }[] = [
  { kind: "unit", label: "Our unit (vehicle)" },
  { kind: "person", label: "Our people on foot" },
  { kind: "aircraft", label: "Aircraft" },
  { kind: "boat", label: "Boat" },
  { kind: "vehicle", label: "Civilian vehicle" },
  { kind: "hostile-vehicle", label: "Hostile vehicle" },
  { kind: "hostile-person", label: "Hostile person" },
];

/** Answers with every default filled in, for a type. */
export function defaultAnswers(type: WizardTypeId, service?: Service): WizardAnswers {
  const t = wizardType(type);
  const options: Record<string, string | number> = {};
  for (const q of t.questions) options[q.key] = q.default;
  return {
    type,
    name: t.id === "custom" ? "New Scenario" : t.name,
    purpose: "",
    placement: "fixed",
    length: t.length * 60,
    service: service && t.services.includes(service) ? service : t.services[0],
    units: t.units.default,
    air: false,
    chats: true,
    alert: false,
    places: {},
    options,
    beatTimes: {},
    chatText: {},
    excluded: [],
    ...(type === "custom" ? { custom: { actors: [], beats: ["Start", "Middle", "End"] } } : {}),
  };
}

/** The beats that apply to these answers, each with its time. */
export function beatsFor(a: WizardAnswers): { id: string; name: string; at: number }[] {
  if (a.type === "custom") {
    const names = a.custom?.beats ?? [];
    return names.map((name, i) => {
      const id = `beat-${i + 1}`;
      return { id, name, at: a.beatTimes[id] ?? Math.round(((i + 1) / (names.length + 1)) * a.length) };
    });
  }
  return wizardType(a.type).beats
    .filter((b) => !b.needs || a[b.needs])
    .map((b) => ({ id: b.id, name: a.beatNames?.[b.id] || b.name, at: a.beatTimes[b.id] ?? Math.round(b.at * a.length) }));
}

/** The places still to tap, in order. */
export function missingPlaces(a: WizardAnswers): PlaceSpec[] {
  return wizardType(a.type).places.filter((p) => !p.optional && !a.places[p.key]);
}

// ---- The plan ------------------------------------------------------------

/** A planned item, tagged so the Author can untick it, and with how to snap it. */
export interface Planned<T> {
  key: string;
  item: T;
  snap?: RoadProfile;
}

export interface Plan {
  actors: Planned<DraftActor>[];
  markers: Planned<DraftMarker>[];
  routes: Planned<DraftRoute>[];
  shapes: Planned<DraftShape>[];
  alerts: Planned<DraftAlert>[];
  chats: Planned<DraftChat>[];
  cues: DraftCue[];
  sides: Side[];
  anchor: LatLon;
}

export class WizardError extends Error {}

const ALT_AIR = 300; // metres, about 1,000 ft
const DRIVE = 13; // m/s, about 47 km/h
const WALK = 1.4;
const FLY = 51; // about 100 kn

const lerp = (a: LatLon, b: LatLon, f: number) => (f <= 0 ? { ...a } : destination(a, bearing(a, b), distance(a, b) * f));
const round = (n: number) => Math.round(n);
const point = (p: LatLon, extra: Partial<DraftPoint> = {}): DraftPoint => ({ lat: p.lat, lon: p.lon, ...extra });
const COMPASS: Record<string, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };

/**
 * Builds the plan in one pass. `ids` keeps ids unique; each `add*` returns the item so
 * later steps (Followers, alerts, chats) can refer to it.
 */
class Planner {
  readonly plan: Plan;
  private taken: string[] = [];
  private counts = new Map<string, number>();

  constructor(readonly a: WizardAnswers, anchor: LatLon) {
    this.plan = { actors: [], markers: [], routes: [], shapes: [], alerts: [], chats: [], cues: [], sides: [], anchor };
  }

  side(name: string, color: string): string {
    const existing = this.plan.sides.find((s) => s.name === name);
    if (existing) return existing.id;
    const id = uniqueId(name, this.plan.sides.map((s) => s.id));
    this.plan.sides.push({ id, name, color });
    return id;
  }

  /** "PATROL-1", "PATROL-2", ... */
  callsign(prefix: string): string {
    const n = (this.counts.get(prefix) ?? 0) + 1;
    this.counts.set(prefix, n);
    return `${prefix}-${n}`;
  }

  id(text: string): string {
    const id = uniqueId(text, this.taken);
    this.taken.push(id);
    return id;
  }

  /** A fire resource's icon from the TAK Training iconset, when the fire service is playing. */
  private fireIcon(type: string): { icon?: string } {
    const id = this.a.service === "fire" ? FIRE_ICONS[type] : undefined;
    return id ? { icon: icon(id) } : {};
  }

  actor(callsign: string, type: string, side: string, speed: number, points: DraftPoint[], opts: { appear?: number; end?: PathEnd; snap?: RoadProfile; remarks?: string } = {}): DraftActor {
    const actor: DraftActor = {
      id: this.id(callsign), callsign, type, ...this.fireIcon(type), side, appear: round(opts.appear ?? 0),
      path: { speed, end: opts.end ?? "hold", points },
      ...(opts.remarks ? { remarks: opts.remarks } : {}),
    };
    this.plan.actors.push({ key: `actor:${actor.id}`, item: actor, snap: this.a.placement === "fixed" ? opts.snap : undefined });
    return actor;
  }

  follower(callsign: string, type: string, side: string, leader: DraftActor, delay: number): DraftActor {
    const actor: DraftActor = {
      id: this.id(callsign), callsign, type, ...this.fireIcon(type), side, appear: 0,
      path: { speed: leader.path.speed, end: leader.path.end, points: [] },
      follow: { actor: leader.id, delay: round(delay) },
    };
    this.plan.actors.push({ key: `actor:${actor.id}`, item: actor });
    return actor;
  }

  /** A marker; `iconId` is an icon from the TAK Training iconset, sent along with `type`. */
  marker(callsign: string, type: string, side: string, at: LatLon, time: number, until?: number, iconId?: string): DraftMarker {
    const m: DraftMarker = { id: this.id(callsign), callsign, type, ...(iconId ? { icon: icon(iconId) } : {}), side, lat: at.lat, lon: at.lon, at: round(time), ...(until !== undefined ? { until: round(until) } : {}) };
    this.plan.markers.push({ key: `marker:${m.id}`, item: m });
    return m;
  }

  route(name: string, side: string, points: (LatLon & { name?: string })[], time: number, opts: { color?: string; method?: DraftRoute["method"]; snap?: RoadProfile } = {}): DraftRoute {
    const r: DraftRoute = {
      id: this.id(name), name, side, points: points.map((p) => ({ lat: p.lat, lon: p.lon, ...(p.name ? { name: p.name } : {}) })),
      method: opts.method ?? "driving", direction: "infil", color: opts.color ?? "#ffcc00", at: round(time),
    };
    this.plan.routes.push({ key: `route:${r.id}`, item: r, snap: this.a.placement === "fixed" ? opts.snap : undefined });
    return r;
  }

  shape(label: string, kind: DraftShape["kind"], points: LatLon[], time: number, opts: { radius?: number; color?: string; fill?: string; until?: number; side?: string } = {}): DraftShape {
    const color = opts.color ?? "#ff3b30";
    const s: DraftShape = {
      id: this.id(label), kind, label, points: points.map((p) => ({ lat: p.lat, lon: p.lon })), color,
      ...(opts.radius !== undefined ? { radius: round(opts.radius) } : {}),
      ...(opts.fill ? { fill: opts.fill } : {}),
      opacity: opts.fill ? 0.2 : 1, at: round(time),
      ...(opts.until !== undefined ? { until: round(opts.until) } : {}),
      ...(opts.side ? { side: opts.side } : {}),
    };
    this.plan.shapes.push({ key: `shape:${s.id}`, item: s });
    return s;
  }

  alert(actor: DraftActor, kind: AlertKind, at: number, until: number) {
    if (!this.a.alert) return;
    const al: DraftAlert = { id: this.id(`alert-${actor.callsign}`), actor: actor.id, kind, at: round(at), until: round(Math.max(until, at + 30)) };
    this.plan.alerts.push({ key: `alert:${al.id}`, item: al });
  }

  /** A Chat Message. `beat` ties it to a story beat, so text written for that beat replaces the stock text. */
  chat(from: DraftActor | undefined, at: number, text: string, beat?: string) {
    if (!this.a.chats || !from) return;
    const id = this.id(`chat-${from.callsign}`);
    const key = `chat:${id}`;
    const forBeat = beat && !this.usedBeats.has(beat) ? this.a.beatText?.[beat] : undefined;
    if (beat) this.usedBeats.add(beat);
    this.plan.chats.push({ key, item: { id, from: from.id, text: this.a.chatText[key] ?? forBeat ?? text, at: round(Math.min(at, this.a.length)) } });
  }
  private usedBeats = new Set<string>();
}

/** Lays the Scenario out. Throws WizardError when a place it needs hasn't been tapped. */
/** Fire resources' stand-in CoT types, and the iconset icons drawn for them. */
const FIRE_ICONS: Record<string, string> = {
  "a-f-G-E-V-U": "engine", "a-f-G-U-C-E": "hand-crew", "a-f-G-E-V-E-D": "dozer", "a-f-A-C-H": "helicopter", "a-f-A-M-F-K": "air-tanker",
};
const icon = (id: string) => iconsetPath(ICONS.find((i) => i.id === id)!);

export function plan(a: WizardAnswers): Plan {
  const missing = missingPlaces(a);
  if (missing.length) throw new WizardError(`Still to do: ${missing[0].prompt.toLowerCase()}.`);
  const beats = beatsFor(a);
  const beat = (id: string) => beats.find((b) => b.id === id)?.at ?? 0;
  const P = (key: string) => a.places[key];
  const s = SERVICES[a.service];
  const anchorKey = { pursuit: "end", patrol: "start", incident: "incident", search: "cornerA", medevac: "casualty", wildfire: "ignition", custom: "" }[a.type];
  const anchor = a.type === "custom" ? (a.custom?.actors[0]?.start ?? { lat: 0, lon: 0 }) : P(anchorKey);
  const p = new Planner(a, anchor);
  const ours = p.side(s.name, "#2f81f7");
  const friendly = (fn: string, dim = "G") => cotType("f", dim, fn);
  const opt = (key: string) => a.options[key] ?? wizardType(a.type).questions.find((q) => q.key === key)?.default;
  const num = (key: string) => Number(opt(key));

  /** An aircraft that flies in from `from`, orbits `over` from `at` until near the end, then holds. */
  const airOverwatch = (over: LatLon, at: number, radius = 400) => {
    const [prefix, dim, fn] = s.air;
    const from = destination(over, 225, 6000);
    const arrive = Math.max(at, 60);
    const appear = Math.max(0, arrive - 6000 / FLY);
    const until = Math.max(60, a.length - arrive - 30);
    return p.actor(p.callsign(prefix), friendly(fn, dim), p.side("Air", "#3fb950"), FLY, [
      point(from, { alt: ALT_AIR }),
      point(over, { alt: ALT_AIR, arrive, orbit: { radius, duration: round(until), direction: "clockwise" } }),
    ], { appear, end: "hold" });
  };

  switch (a.type) {
    case "pursuit": {
      const onFoot = opt("suspect") === "person";
      const ending = String(opt("ending"));
      const headStart = num("headStart");
      const suspectSide = p.side("Suspect", "#f85149");
      const begin = beat("begin");
      const stop = beat("stop");
      const start = P("start"), end = P("end");
      const mid1 = lerp(start, end, 0.33), mid2 = lerp(start, end, 0.66);
      const suspect = p.actor("SUSPECT-1", cotType("h", "G", onFoot ? "U" : "EVC"), suspectSide, onFoot ? 3 : DRIVE, [
        point(start), point(mid1), point(mid2), point(end, { arrive: stop, ...(ending === "foot" ? { wait: 5 } : {}) }),
      ], { appear: begin, end: ending === "foot" ? "disappear" : "hold", snap: onFoot ? "walking" : "driving" });
      const units: DraftActor[] = [];
      for (let i = 0; i < a.units; i++) {
        units.push(p.follower(p.callsign(s.vehicle[0]), friendly(s.vehicle[1]), ours, suspect, headStart + i * 15));
      }
      if (ending === "crash") p.marker("CRASH SITE", "b-m-p-s-m", suspectSide, end, stop);
      if (ending === "foot") {
        const runTo = destination(end, 45, 250);
        p.actor("SUSPECT-1 ON FOOT", cotType("h", "G", "U"), suspectSide, 3, [point(end), point(runTo)], { appear: stop + 5, snap: "walking" });
      }
      if (P("command")) p.marker(s.command, friendly("UUSO"), ours, P("command"), 0, undefined, "icp");
      p.shape("Perimeter", "circle", [end], beat("perimeter"), { radius: 300, fill: "#ff3b30" });
      p.chat(units[0], begin + headStart + 10, `In pursuit of SUSPECT-1, ${onFoot ? "on foot" : "vehicle"} heading ${compass(bearing(start, end))}.`, "begin");
      if (a.air) {
        const air = airOverwatch(end, beat("air"));
        p.chat(air, beat("air") + 5, "On scene. Eyes on SUSPECT-1.", "air");
      }
      p.chat(units[0], stop + 10, ending === "crash" ? "Vehicle has crashed. Approaching." : ending === "foot" ? "Suspect out of the vehicle and running." : "Vehicle stopped.", "stop");
      p.chat(units[units.length - 1], beat("perimeter") + 5, "Perimeter set.", "perimeter");
      if (units[0]) p.alert(units[0], s.alert, beat("contact"), beat("contact") + 90);
      break;
    }

    case "patrol": {
      const start = P("start"), end = P("end"), contact = P("contact");
      const n = num("checkpoints");
      const depart = beat("depart"), arrive = beat("arrive"), halt = beat("halt");
      const haltFor = num("halt");
      const [prefix, fn] = s.vehicle;
      const profile: RoadProfile = "driving";
      // Checkpoints along the way, with the contact point (if any) in its place.
      const cps: (LatLon & { name?: string })[] = [{ ...start, name: "SP" }];
      for (let i = 1; i <= n; i++) cps.push({ ...lerp(start, end, i / (n + 1)), name: `CP${i}` });
      cps.push({ ...end, name: "RP" });
      const way: DraftPoint[] = cps.map((c) => point(c));
      if (contact) {
        // Put the halt between the checkpoints it falls between, by distance along the line.
        const along = distance(start, contact) / Math.max(1, distance(start, end));
        const at = cps.findIndex((c, i) => i > 0 && distance(start, c) / Math.max(1, distance(start, end)) > along);
        way.splice(at < 1 ? way.length - 1 : at, 0, point(contact, { arrive: halt, wait: haltFor }));
      }
      way[0] = point(start);
      way[way.length - 1] = point(end, { arrive });
      const lead = p.actor(p.callsign(prefix), friendly(fn), ours, DRIVE, way, { appear: depart, snap: profile });
      const spacing = num("spacing");
      for (let i = 1; i < a.units; i++) p.follower(p.callsign(prefix), friendly(fn), ours, lead, (i * spacing) / DRIVE);
      p.route("Route", ours, cps, 0, { snap: profile });
      if (contact) {
        const enemy = a.service === "military"
          ? p.marker("ENEMY", cotType("h", "G", "UCI"), p.side("Opposing", "#f85149"), destination(contact, bearing(start, end) + 30, 150), halt - 20)
          : p.marker("SUSPICIOUS VEHICLE", cotType("u", "G", "EVC"), p.side("Other", "#d29922"), destination(contact, bearing(start, end) + 30, 100), halt - 20);
        void enemy;
        p.chat(lead, halt + 5, a.service === "military" ? "Contact front. Halting." : "Halting to check a suspicious vehicle.", "halt");
        p.alert(lead, s.alert, beat("contact"), beat("contact") + haltFor);
      }
      p.chat(lead, depart + 10, "Departing SP.", "depart");
      if (a.air) {
        const air = airOverwatch(contact ?? lerp(start, end, 0.5), beat("air"));
        p.chat(air, beat("air") + 5, "On station.", "air");
      }
      p.chat(lead, arrive + 5, "At RP.", "arrive");
      break;
    }

    case "incident": {
      const at = P("incident");
      const radius = num("radius"), from = num("from");
      const label = String(opt("label") || (a.service === "fire" ? "STRUCTURE FIRE" : a.service === "ems" ? "MASS CASUALTY" : "INCIDENT")).toUpperCase();
      const staging = P("staging") ?? destination(at, 225, radius * 1.6);
      const command = P("command") ?? destination(at, 200, radius * 2.2);
      const reported = beat("reported"), first = beat("first"), perimeter = beat("perimeter");
      p.marker(label, "b-m-p-s-m", p.side("Incident", "#f85149"), at, reported, undefined, a.service === "fire" ? "fire" : a.service === "ems" ? "ccp" : "hazard");
      p.marker(s.command, friendly("UUSO"), ours, command, beat("command"), undefined, "icp");
      p.marker("STAGING", friendly("I"), ours, staging, beat("command"), undefined, "staging");
      p.shape("Staging", "rectangle", [destination(staging, 315, 70), destination(staging, 135, 70)], beat("command"), { color: "#2f81f7", fill: "#2f81f7", side: ours });
      const units: DraftActor[] = [];
      for (let i = 0; i < a.units; i++) {
        const dir = (360 / a.units) * i + 20;
        const origin = destination(at, dir, from);
        const post = destination(at, dir, radius);
        // The first unit arrives at "first on scene"; the rest spread out until the perimeter is set.
        const arriveAt = i === 0 ? first : first + ((perimeter - first) * i) / Math.max(1, a.units - 1);
        const travel = from / DRIVE;
        units.push(p.actor(p.callsign(s.vehicle[0]), friendly(s.vehicle[1]), ours, DRIVE,
          [point(origin), point(lerp(origin, post, 0.5)), point(post, { arrive: arriveAt })],
          { appear: Math.max(reported, arriveAt - travel * 1.3), snap: "driving" }));
      }
      p.shape("Perimeter", "circle", [at], perimeter, { radius, fill: "#ff3b30" });
      p.chat(units[0], first + 5, "On scene.", "first");
      p.chat(units[0], beat("command") + 5, `${s.command} established.`, "command");
      p.chat(units[units.length - 1], perimeter + 5, "Perimeter set. All units in position.", "perimeter");
      if (a.air) {
        const air = airOverwatch(at, beat("air"), Math.max(250, radius));
        p.chat(air, beat("air") + 5, "Overhead.", "air");
      }
      if (units[0]) p.alert(units[0], s.alert, beat("contact"), beat("contact") + 90);
      break;
    }

    case "search": {
      const A = P("cornerA"), B = P("cornerB");
      const spacing = num("spacing");
      const subject = String(opt("subject") || "MISSING PERSON").toUpperCase();
      // Work in a local east/north frame from the south-west corner.
      const sw = { lat: Math.min(A.lat, B.lat), lon: Math.min(A.lon, B.lon) };
      const ne = { lat: Math.max(A.lat, B.lat), lon: Math.max(A.lon, B.lon) };
      const width = distance(sw, { lat: sw.lat, lon: ne.lon });
      const height = distance(sw, { lat: ne.lat, lon: sw.lon });
      if (width < 20 || height < 20) throw new WizardError("The search area is too small: tap two corners further apart.");
      const at = (east: number, north: number) => destination(destination(sw, 90, east), 0, north);
      const base = P("base") ?? at(-150, -150);
      const found = P("found") ?? at(width * 0.68, height * 0.63);
      const begin = beat("begin"), sectors = beat("sectors"), foundAt = beat("found"), complete = beat("complete");
      p.shape("Search area", "rectangle", [sw, ne], 0, { color: "#d29922", side: ours });
      p.marker("SEARCH BASE", friendly("UUSO"), ours, base, 0, undefined, "base");
      const [prefix, fn] = s.foot;
      const strip = width / a.units;
      const teams: DraftActor[] = [];
      let finder: DraftActor | undefined;
      for (let i = 0; i < a.units; i++) {
        const x0 = strip * i, x1 = strip * (i + 1);
        if (a.units > 1) p.shape(`Sector ${i + 1}`, "rectangle", [at(x0, 0), at(x1, height)], 0, { color: "#d29922", side: ours });
        const lanes = Math.max(1, Math.min(20, Math.floor(strip / spacing)));
        const sweep: LatLon[] = [];
        for (let l = 0; l < lanes; l++) {
          const x = x0 + (strip * (l + 0.5)) / lanes;
          const [y0, y1] = l % 2 ? [height - 10, 10] : [10, height - 10];
          sweep.push(at(x, y0), at(x, y1));
        }
        const hasSubject = !finder && found.lon >= at(x0, 0).lon && found.lon <= at(x1, 0).lon + 1e-9;
        let way: DraftPoint[] = [point(base), point(sweep[0], { arrive: sectors })];
        if (hasSubject) {
          // Sweep until the lane the subject is in, then go to them.
          const fx = distance(sw, { lat: sw.lat, lon: found.lon });
          const lane = sweep.findIndex((q) => distance(sw, { lat: sw.lat, lon: q.lon }) >= fx - 1);
          const upTo = Math.max(1, lane < 0 ? sweep.length : lane);
          way = way.concat(sweep.slice(1, upTo).map((q) => point(q)), [point(found, { arrive: foundAt, wait: 60 })], [point(base, { arrive: complete })]);
        } else {
          way = way.concat(sweep.slice(1).map((q) => point(q)));
          way[way.length - 1].arrive = complete;
        }
        const team = p.actor(p.callsign(prefix), friendly(fn), ours, WALK, way, { appear: begin, snap: undefined });
        teams.push(team);
        if (hasSubject) finder = team;
      }
      p.marker(subject, cotType("u", "G", "U"), p.side("Subject", "#d29922"), found, foundAt);
      p.chat(teams[0], sectors + 5, "Teams in their sectors. Starting the sweep.", "sectors");
      if (a.air) {
        const centre = at(width / 2, height / 2);
        const air = airOverwatch(centre, beat("air"), Math.max(200, Math.min(width, height) / 2));
        p.chat(air, beat("air") + 5, "Starting the air search.", "air");
      }
      p.chat(finder, foundAt + 5, `${subject} found. Conscious and talking.`, "found");
      if (finder) p.alert(finder, s.alert === "in-contact" ? "911" : s.alert, beat("contact"), beat("contact") + 120);
      p.chat(teams[teams.length - 1], complete + 5, "Search complete. All teams returning to base.", "complete");
      break;
    }

    case "medevac": {
      const cas = P("casualty"), hospital = P("hospital");
      const lz = P("lz") ?? destination(cas, 90, 400);
      const ambStart = P("ambulance") ?? hospital;
      const loading = num("loading");
      const reported = beat("reported"), onscene = beat("onscene"), done = beat("hospital");
      const medSide = p.side("EMS", "#3fb950");
      const casualty = p.actor("CASUALTY", cotType("n", "G", "U"), p.side("Casualty", "#d29922"), WALK, [point(cas)], { appear: 0, end: "disappear" });
      p.marker("HOSPITAL", friendly("IXH"), medSide, hospital, 0);
      const amb: DraftPoint[] = [point(ambStart), point(cas, { arrive: onscene, wait: loading })];
      if (a.air) {
        const land = beat("lz");
        amb.push(point(lz, { arrive: land }));
        p.marker("LZ", "b-m-p-w", medSide, lz, onscene, undefined, "helispot");
        const [prefix, dim, fn] = SERVICES.ems.air;
        const from = hospital;
        const handover = beat("handover");
        const air = p.actor(p.callsign(prefix), friendly(fn, dim), p.side("Air", "#3fb950"), FLY, [
          point(from, { alt: ALT_AIR }),
          point(lz, { alt: 0, arrive: land, wait: Math.max(30, handover - land) }),
          point(hospital, { alt: 0, arrive: done }),
        ], { appear: Math.max(0, land - distance(from, lz) / FLY - 60) });
        p.chat(air, land + 5, "Landed at the LZ.", "lz");
        p.chat(air, handover + 5, "Casualty on board. Lifting.", "handover");
      } else {
        amb.push(point(hospital, { arrive: done }));
      }
      const ambulance = p.actor(p.callsign("MEDIC"), friendly("EVUA"), medSide, DRIVE, amb, { appear: reported, snap: "driving" });
      const extra: DraftActor[] = [];
      for (let i = 0; i < a.units - 1; i++) {
        const dir = 120 * i + 300;
        const origin = destination(cas, dir, 2000);
        extra.push(p.actor(p.callsign(s.vehicle[0]), friendly(s.vehicle[1]), ours, DRIVE,
          [point(origin), point(destination(cas, dir, 60), { arrive: onscene - 30 })], { appear: reported, snap: "driving" }));
      }
      p.alert(casualty, "911", reported, onscene);
      p.chat(ambulance, reported + 10, "Responding.", "reported");
      p.chat(ambulance, onscene + 5, "On scene with the casualty.", "onscene");
      p.chat(ambulance, done + 5, a.air ? "Casualty handed over to the helicopter." : "At the hospital.", "hospital");
      void extra;
      break;
    }

    case "wildfire": {
      const ign = P("ignition");
      const windFrom = COMPASS[String(opt("wind"))] ?? 225;
      const downwind = (windFrom + 180) % 360;
      const size = num("size");
      const fireSide = p.side("Fire", "#f85149");
      const command = P("command") ?? destination(ign, windFrom, size * 0.9);
      const water = P("water") ?? destination(ign, windFrom + 90, size * 1.2);
      const reported = beat("reported"), first = beat("first"), contained = beat("contained"), spot = beat("spot");
      // The fire grows downwind in four stages, each replacing the one before.
      const stages = [reported, first + 30, (first + contained) / 2, contained - 60];
      stages.forEach((t, i) => {
        const len = (size * (i + 1)) / stages.length;
        p.shape(i === stages.length - 1 ? "Fire perimeter" : `Fire perimeter ${i + 1}`, "polygon", firePolygon(ign, downwind, len), t,
          { color: "#ff3b30", fill: "#ff6a00", side: fireSide, ...(i < stages.length - 1 ? { until: stages[i + 1] } : {}) });
      });
      const head = destination(ign, downwind, size * 0.95);
      const spotAt = destination(head, downwind + 15, size * 0.15);
      p.marker("SMOKE", "b-m-p-s-m", fireSide, ign, reported, first + 30, "fire");
      p.marker("SPOT FIRE", "b-m-p-s-m", fireSide, spotAt, spot, undefined, "spot-fire");
      p.marker("ICP", friendly("UUSO"), ours, command, beat("command"), undefined, "icp");
      // Engines go to the flanks; crews and the dozer build line along one flank.
      const engines: DraftActor[] = [];
      for (let i = 0; i < a.units; i++) {
        const flank = i % 2 ? 90 : -90;
        const along = (size * (i + 1)) / (a.units + 1);
        const post = destination(destination(ign, downwind, along), downwind + flank, size * 0.25);
        const origin = destination(command, windFrom, 1500 + 400 * i);
        const arriveAt = first + i * 30;
        const travel = (distance(origin, command) + distance(command, post)) / DRIVE;
        engines.push(p.actor(p.callsign("ENGINE"), friendly("EVU"), ours, DRIVE,
          [point(origin), point(command), point(post, { arrive: arriveAt })], { appear: Math.max(reported, arriveAt - travel * 1.3), snap: "driving" }));
      }
      const flankLine = [0.1, 0.4, 0.7, 1].map((f) => destination(destination(ign, downwind, size * f), downwind - 90, size * 0.3));
      const crew = p.actor(p.callsign("CREW"), friendly("UCE"), ours, WALK,
        [point(command), point(flankLine[0], { arrive: beat("command") + 120 }), ...flankLine.slice(1, -1).map((q) => point(q)), point(flankLine[3], { arrive: contained })],
        { appear: first });
      const dozerLine = [0.1, 0.4, 0.7, 1].map((f) => destination(destination(ign, downwind, size * f), downwind + 90, size * 0.3));
      p.actor(p.callsign("DOZER"), friendly("EVED"), ours, 3,
        [point(command), point(dozerLine[0], { arrive: beat("command") + 90 }), ...dozerLine.slice(1, -1).map((q) => point(q)), point(dozerLine[3], { arrive: contained })],
        { appear: first });
      p.shape("Dozer line", "line", dozerLine, contained, { color: "#000000", side: ours });
      p.shape("Hand line", "line", flankLine, contained, { color: "#000000", side: ours });
      if (a.air) {
        const air = beat("air");
        const heli: DraftPoint[] = [point(water, { alt: 30 })];
        for (let t = 0; t < 3; t++) heli.push(point(head, { alt: 60, ...(t === 0 ? { arrive: air } : {}) }), point(water, { alt: 30, wait: 30 }));
        const helitack = p.actor(p.callsign("HELITACK"), friendly("CH", "A"), p.side("Air", "#3fb950"), 40, heli, { appear: Math.max(0, air - distance(water, head) / 40 - 30), end: "loop" });
        const runIn = destination(head, downwind - 90, size * 0.6), runOut = destination(head, downwind + 90, size * 0.6);
        const tanker = p.actor(p.callsign("TANKER"), friendly("MFK", "A"), p.side("Air", "#3fb950"), 70,
          [point(destination(runIn, windFrom, 8000), { alt: 600 }), point(runIn, { alt: 100, arrive: air + 60 }), point(runOut, { alt: 100 }), point(destination(runOut, downwind, 8000), { alt: 600 })],
          { appear: Math.max(0, air + 60 - 8000 / 70), end: "disappear" });
        p.shape("Retardant drop", "line", [runIn, runOut], air + 60 + distance(runIn, runOut) / 70, { color: "#e3342f", side: ours });
        p.chat(helitack, air + 5, "First water drop on the head.", "air");
        p.chat(tanker, air + 65, "Retardant line going in across the head.");
      }
      p.chat(engines[0], first + 5, "On scene. Fire is moving fast with the wind.", "first");
      p.chat(engines[0], beat("command") + 5, "ICP established.", "command");
      p.chat(crew, spot + 5, "Spot fire across the line, northeast of the head.", "spot");
      p.alert(crew, "ring-the-bell", beat("contact"), beat("contact") + 90);
      p.chat(crew, contained + 5, "Line complete. Fire contained.", "contained");
      break;
    }

    case "custom": {
      const list = a.custom?.actors ?? [];
      if (!list.length) throw new WizardError("Add at least one Actor.");
      for (const c of list) {
        const [aff, dim, fn, speed, snap] = customKind(c.kind, a.service);
        const sideName = aff === "h" ? "Opposing" : aff === "n" ? "Other" : s.name;
        const side = p.side(sideName, aff === "h" ? "#f85149" : aff === "n" ? "#d29922" : "#2f81f7");
        const arrive = beats.find((b) => b.id === c.arriveBeat)?.at ?? Math.round(a.length * 0.8);
        const pts = [point(c.start, dim === "A" ? { alt: ALT_AIR } : {}), point(c.end, { arrive, ...(dim === "A" ? { alt: ALT_AIR } : {}) })];
        p.actor((c.callsign || "ACTOR").toUpperCase(), cotType(aff, dim, fn), side, speed, pts, { snap });
      }
      break;
    }
  }

  for (const b of beats) p.plan.cues.push({ id: `cue-${b.id}`, name: b.name, at: Math.max(0, b.at - 10) });
  return p.plan;
}

function customKind(kind: CustomKind, service: Service): [string, string, string, number, RoadProfile | undefined] {
  const s = SERVICES[service];
  switch (kind) {
    case "unit": return ["f", "G", s.vehicle[1], DRIVE, "driving"];
    case "person": return ["f", "G", s.foot[1], WALK, "walking"];
    case "aircraft": return ["f", s.air[1], s.air[2], FLY, undefined];
    case "boat": return ["f", "S", "CP", 8, undefined];
    case "vehicle": return ["n", "G", "EVC", DRIVE, "driving"];
    case "hostile-vehicle": return ["h", "G", "EVC", DRIVE, "driving"];
    case "hostile-person": return ["h", "G", "U", WALK, "walking"];
  }
}

/** A teardrop round the fire's origin, longer downwind. */
function firePolygon(origin: LatLon, downwind: number, length: number): LatLon[] {
  const centre = destination(origin, downwind, length * 0.45);
  const pts: LatLon[] = [];
  for (let i = 0; i < 12; i++) {
    const t = (i / 12) * 2 * Math.PI;
    const along = Math.cos(t) * length * 0.55;
    const across = Math.sin(t) * length * (Math.cos(t) > 0 ? 0.28 : 0.18);
    const r = Math.hypot(along, across);
    const dir = downwind + (Math.atan2(across, along) * 180) / Math.PI;
    pts.push(destination(centre, dir, r));
  }
  return pts;
}

function compass(deg: number): string {
  return ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

// ---- The summary, and building the draft ----------------------------------

export interface SummaryItem {
  key: string;
  group: string;
  label: string;
  /** Chat text, editable in the summary. */
  text?: string;
}

/** Every planned item, for the summary step. */
export function summarize(pl: Plan, a: WizardAnswers): SummaryItem[] {
  const actorName = (id: string) => pl.actors.find((x) => x.item.id === id)?.item.callsign ?? id;
  return [
    ...pl.actors.map((x) => ({ key: x.key, group: "Actors", label: `${x.item.callsign}${x.item.follow ? ` (following ${actorName(x.item.follow.actor)})` : ""}` })),
    ...pl.markers.map((x) => ({ key: x.key, group: "Markers", label: `${x.item.callsign} at +${clock(x.item.at)}` })),
    ...pl.routes.map((x) => ({ key: x.key, group: "Routes", label: x.item.name })),
    ...pl.shapes.map((x) => ({ key: x.key, group: "Shapes", label: `${x.item.label} at +${clock(x.item.at)}` })),
    ...pl.alerts.map((x) => ({ key: x.key, group: "Alerts", label: `${actorName(x.item.actor)}: ${x.item.kind} at +${clock(x.item.at)}` })),
    ...pl.chats.map((x) => ({ key: x.key, group: "Chat Messages", label: `${actorName(x.item.from)} at +${clock(x.item.at)}`, text: a.chatText[x.key] ?? x.item.text })),
  ];
}

const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export type Snapper = (points: DraftPoint[], profile: RoadProfile) => Promise<DraftPoint[]>;

export interface Built {
  draft: Draft;
  /** Items whose snapping to roads failed, with why. */
  unsnapped: { id: string; reason: string }[];
}

/**
 * The draft for these answers: the plan without the unticked items (and anything that
 * depended on them), with ground Paths and Routes snapped to roads where it can.
 */
/** How much faster than its own speed an arrival time may make an Actor go. */
const ARRIVAL_SLACK = 2;

/**
 * Make an Actor's arrival times reachable at about its own speed: it appears earlier
 * (not before the start) for its first one, and an arrival time it still can't make
 * is dropped, so it drives at its speed and gets there late rather than racing.
 */
export function fitArrivals(actor: DraftActor): void {
  if (actor.follow) return;
  const pts = actor.path.points;
  const hold = (i: number) => (pts[i].wait ?? 0) + (pts[i].orbit?.duration ?? 0);
  const speeds: number[] = [];
  let speed = actor.path.speed;
  for (const q of pts) speeds.push((speed = q.speed ?? speed));
  let from = 0;
  let leave = actor.appear + hold(0);
  for (let i = 1; i < pts.length; i++) {
    const pin = pts[i].arrive;
    if (pin === undefined) continue;
    let need = 0;
    for (let k = from; k < i; k++) need += distance(pts[k], pts[k + 1]) / speeds[k] + (k > from ? hold(k) : 0);
    if (need > (pin - leave) * ARRIVAL_SLACK && from === 0) {
      actor.appear = round(Math.max(0, pin - need - hold(0)));
      leave = actor.appear + hold(0);
    }
    let arrived = pin;
    if (need > (pin - leave) * ARRIVAL_SLACK) {
      delete pts[i].arrive;
      arrived = leave + need;
    }
    leave = arrived + hold(i);
    from = i;
  }
}

export async function buildDraft(a: WizardAnswers, snap?: Snapper): Promise<Built> {
  const pl = plan(a);
  const out = new Set(a.excluded);
  const keep = <T>(list: Planned<T>[]) => list.filter((x) => !out.has(x.key));
  let actors = keep(pl.actors);
  // A Follower whose leader was unticked, and anything an unticked Actor sends, goes too.
  for (let changed = true; changed; ) {
    const ids = new Set(actors.map((x) => x.item.id));
    const next = actors.filter((x) => !x.item.follow || ids.has(x.item.follow.actor));
    changed = next.length !== actors.length;
    actors = next;
  }
  const ids = new Set(actors.map((x) => x.item.id));
  const unsnapped: Built["unsnapped"] = [];

  const snapList = async <T extends { snapped?: boolean }>(items: Planned<T>[], get: (t: T) => DraftPoint[], set: (t: T, pts: DraftPoint[]) => void, idOf: (t: T) => string) => {
    for (const x of items) {
      if (!x.snap || get(x.item).length < 2) continue;
      if (!snap) { unsnapped.push({ id: idOf(x.item), reason: "no routing service" }); continue; }
      try {
        set(x.item, await snap(get(x.item), x.snap));
        x.item.snapped = true;
      } catch (e) {
        unsnapped.push({ id: idOf(x.item), reason: (e as Error).message });
      }
    }
  };
  await snapList(actors, (t) => t.path.points, (t, pts) => (t.path.points = pts), (t) => t.id);
  // Roads are longer than straight lines: keep arrival times an Actor can meet.
  for (const x of actors) fitArrivals(x.item);
  const routes = keep(pl.routes);
  await snapList(routes, (t) => t.points as DraftPoint[], (t, pts) => (t.points = pts), (t) => t.id);

  const d = newDraft(a.name.trim() || wizardType(a.type).name);
  d.description = a.purpose.trim();
  d.placement = a.placement;
  d.anchor = a.placement === "relocatable" ? pl.anchor : null;
  d.actors = actors.map((x) => x.item);
  d.markers = keep(pl.markers).map((x) => x.item);
  d.routes = routes.map((x) => x.item);
  d.shapes = keep(pl.shapes).map((x) => x.item);
  d.alerts = keep(pl.alerts).map((x) => x.item).filter((x) => ids.has(x.actor));
  d.chats = keep(pl.chats).map((x) => x.item).filter((x) => ids.has(x.from));
  d.cues = pl.cues;
  const used = new Set([...d.actors, ...d.markers, ...d.routes, ...d.shapes].map((x) => x.side));
  d.sides = pl.sides.filter((s) => used.has(s.id));
  d.wizard = { answers: a, ...(unsnapped.length ? { unsnapped: unsnapped.map((u) => u.id) } : {}) };
  return { draft: d, unsnapped };
}
