import { parse } from "yaml";
import { z } from "zod";

/** The newest Scenario format this code understands. Older formats are still read. */
export const SCENARIO_FORMAT = 6;

/** A position relative to the Anchor, in metres east and north of it. */
const Relative = z.object({ east: z.number(), north: z.number() }).strict();
/** An absolute position. */
const Absolute = z
  .object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })
  .strict();
const Position = z.union([Relative, Absolute]);

/** "+HH:MM:SS", "+MM:SS" or a number of seconds from the start of the Run. */
const Offset = z.union([
  z.number().nonnegative(),
  z
    .string()
    .regex(/^\+?(\d+:)?\d{1,2}:\d{2}$/, 'expected "+HH:MM:SS" or "+MM:SS"')
    .transform(parseOffset),
]);

const Id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and dashes");
const CotType = z.string().regex(/^[a-z](-[A-Za-z0-9]+)*$/, "expected a CoT type such as a-f-G-U-C");
/**
 * Format 5: an icon from an iconset, as "iconset UID/group/file.png". TAK Clients with
 * that iconset draw it; the others draw the CoT type.
 */
const IconsetPath = z.string().regex(/^[^/\s]+\/[^/]+\/[^/]+\.(png|jpe?g|gif|bmp)$/i, "expected an iconset icon such as 7f1e61be-…/Fire/engine.png");

/** What a waypoint of a Path can say besides where it is. */
const PointExtras = {
  /** Metres per second from this waypoint on, until another waypoint changes it. */
  speed: z.number().positive().optional(),
  /** Seconds the Actor stays at this waypoint before moving on. */
  wait: z.number().nonnegative().optional(),
  /** Format 3: metres above sea level from here on (air Actors), changing steadily to the next altitude. */
  alt: z.number().optional(),
  /** Format 3: the Run Time the Actor reaches this waypoint; the Legs before it get the speed that takes. */
  arrive: Offset.optional(),
  /** Format 3: circle this waypoint after reaching it, then carry on. */
  orbit: z
    .object({
      /** Metres. */
      radius: z.number().positive(),
      /** Seconds spent circling. */
      duration: Offset,
      direction: z.enum(["clockwise", "counterclockwise"]).default("clockwise"),
    })
    .strict()
    .optional(),
};
const PathPoint = z.union([Relative.extend(PointExtras).strict(), Absolute.extend(PointExtras).strict()]);

export const TEAM_ROLES = ["Team Member", "Team Lead", "HQ", "Sniper", "Medic", "Forward Observer", "RTO", "K9"] as const;
export const TEAM_COLORS = [
  "White", "Yellow", "Orange", "Magenta", "Red", "Maroon", "Purple",
  "Dark Blue", "Blue", "Cyan", "Teal", "Green", "Dark Green", "Brown",
] as const;
export const PATH_ENDS = ["hold", "disappear", "stale", "loop", "reverse"] as const;

export const MAX_VIEWS = 8;

/** Format 6: the Views that show an item, by id. Leave out for every View. */
const ItemViews = z.array(z.string().regex(/^[A-Za-z0-9_-]+$/)).min(1).optional();

/**
 * Format 6: a View is what one role sees, such as Command, Incident or Tactical. Each
 * View gets its own Data Sync; each item shows in the Views it names (or all of them).
 */
const View = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]+$/, "letters, digits, - and _ only"),
    name: z.string().min(1).max(40),
  })
  .strict();

const Path = z
  .object({
    /** Metres per second, until a waypoint sets another speed. */
    speed: z.number().positive(),
    points: z.array(PathPoint).min(1),
    /**
     * After the last waypoint: hold there, disappear, go stale (stop reporting), loop
     * (drive back to the start and go round again, forever) or reverse (drive back to
     * the start along the same Path, then hold).
     */
    end: z.enum(PATH_ENDS).default("hold"),
  })
  .strict();

const Actor = z
  .object({
    id: Id,
    callsign: z.string().min(1),
    /** CoT type, e.g. a-f-G-U-C for a friendly ground unit. */
    type: CotType,
    icon: IconsetPath.optional(),
    remarks: z.string().optional(),
    /** Format 6: the Views that show this Actor. Leave out for every View. */
    views: ItemViews,
    /** Make the Actor look like a TAK user with this team role and colour. */
    team: z.object({ role: z.enum(TEAM_ROLES), color: z.enum(TEAM_COLORS) }).strict().optional(),
    /** When the Actor first shows up on TAK Clients. */
    appear: Offset.default(0),
    path: Path.optional(),
    /**
     * Format 3: move along another Actor's Path, `delay` seconds behind it, as in a
     * convoy. A Follower has no Path or appear time of its own.
     */
    follow: z.object({ actor: Id, delay: Offset }).strict().optional(),
    /** Format 1: one speed and a list of waypoints. Read, but written as `path`. */
    route: z.object({ speed: z.number().positive(), waypoints: z.array(Position).min(1) }).strict().optional(),
    end: z.enum(["hold", "disappear", "stale"]).optional(),
  })
  .strict()
  .superRefine((a, ctx) => {
    const ways = [a.path, a.route, a.follow].filter(Boolean).length;
    if (ways === 0) ctx.addIssue({ code: "custom", message: "give an Actor a path, or an Actor to follow" });
    if (ways > 1) ctx.addIssue({ code: "custom", message: "use one of path, route or follow" });
    if (a.end && !a.route) ctx.addIssue({ code: "custom", path: ["end"], message: "put end inside path" });
    if (a.follow && a.appear) ctx.addIssue({ code: "custom", path: ["appear"], message: "a Follower appears when it reaches its leader's start" });
  })
  .transform(({ route, end, path, ...rest }) => ({
    ...rest,
    // Followers get their leader's Path once the whole file is read.
    path: (path ?? (route ? { speed: route.speed, points: route.waypoints, end: end ?? "hold" } : undefined)) as z.output<typeof Path>,
  }));

const MarkerEvent = z
  .object({
    at: Offset,
    marker: z
      .object({
        id: Id,
        callsign: z.string().min(1),
        type: CotType.default("b-m-p-s-m"),
        icon: IconsetPath.optional(),
        position: Position,
        remarks: z.string().optional(),
        /** When the marker is removed from TAK Clients again. */
        until: Offset.optional(),
        views: ItemViews,
      })
      .strict(),
  })
  .strict();

const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected a colour such as "#ff0000"');

export const ROUTE_METHODS = ["driving", "walking", "flying", "swimming", "watercraft"] as const;
export const SHAPE_KINDS = ["circle", "rectangle", "polygon", "line"] as const;
export const ALERT_KINDS = ["911", "ring-the-bell", "in-contact", "geofence-breached"] as const;

/** A Route point; one with a name is a checkpoint TAK Clients list and announce. */
const RoutePoint = z.union([Relative.extend({ name: z.string().optional() }).strict(), Absolute.extend({ name: z.string().optional() }).strict()]);

/** Format 4: an ATAK Route Participants see in their route list and can navigate. */
const RouteEvent = z
  .object({
    at: Offset,
    route: z
      .object({
        id: Id,
        name: z.string().min(1),
        points: z.array(RoutePoint).min(2),
        /** How TAK Clients navigate it. */
        method: z.enum(ROUTE_METHODS).default("driving"),
        direction: z.enum(["infil", "exfil"]).default("infil"),
        color: Color.default("#ffffff"),
        remarks: z.string().optional(),
        until: Offset.optional(),
        views: ItemViews,
      })
      .strict(),
  })
  .strict();

/** Format 4: a drawn Shape: a circle, rectangle, polygon or line. */
const ShapeEvent = z
  .object({
    at: Offset,
    shape: z
      .object({
        id: Id,
        kind: z.enum(SHAPE_KINDS),
        /** Shown on TAK Clients next to the Shape. */
        label: z.string().optional(),
        /** Circle: the centre. Rectangle: two opposite corners. Polygon: 3 or more corners. Line: 2 or more points. */
        points: z.array(Position).min(1),
        /** Circle only, in metres. */
        radius: z.number().positive().optional(),
        color: Color.default("#ff0000"),
        /** Leave out for no fill. Lines have none. */
        fill: Color.optional(),
        /** How solid the fill is, 0 to 1. */
        opacity: z.number().min(0).max(1).default(0.25),
        remarks: z.string().optional(),
        until: Offset.optional(),
        views: ItemViews,
      })
      .strict()
      .superRefine((sh, ctx) => {
        const need = { circle: 1, rectangle: 2, polygon: 3, line: 2 }[sh.kind];
        if (sh.kind === "circle" || sh.kind === "rectangle" ? sh.points.length !== need : sh.points.length < need) {
          const what = { circle: "one point, its centre", rectangle: "two opposite corners", polygon: "at least 3 corners", line: "at least 2 points" }[sh.kind];
          ctx.addIssue({ code: "custom", path: ["points"], message: `a ${sh.kind} needs ${what}` });
        }
        if ((sh.kind === "circle") !== (sh.radius !== undefined)) {
          ctx.addIssue({ code: "custom", path: ["radius"], message: sh.kind === "circle" ? "a circle needs a radius" : "only circles have a radius" });
        }
      }),
  })
  .strict();

/** Format 4: an emergency an Actor sends out, until it's cancelled. */
const AlertEvent = z
  .object({
    at: Offset,
    alert: z
      .object({
        id: Id,
        /** The Actor in trouble: the alert shows where it is. */
        actor: Id,
        kind: z.enum(ALERT_KINDS).default("911"),
        /** When the alert is cancelled. */
        until: Offset.optional(),
        views: ItemViews,
      })
      .strict(),
  })
  .strict();

/** Format 4: a GeoChat message from an Actor, to the Data Sync's subscribers. */
const ChatEvent = z
  .object({
    at: Offset,
    chat: z
      .object({
        id: Id,
        /** The Actor who sends it. */
        from: Id,
        text: z.string().min(1),
        views: ItemViews,
      })
      .strict(),
  })
  .strict();

const TimelineEvent = z.union([MarkerEvent, RouteEvent, ShapeEvent, AlertEvent, ChatEvent]);

/** A named point in the timeline the Presenter can jump forward to. */
const Cue = z.object({ name: z.string().min(1), at: Offset }).strict();

const ScenarioFile = z
  .object({
    version: z.number().int().min(1).default(1),
    name: z.string().min(1),
    description: z.string().optional(),
    placement: z.enum(["relocatable", "fixed"]),
    actors: z.array(Actor).default([]),
    timeline: z.array(TimelineEvent).default([]),
    cues: z.array(Cue).default([]),
    /** Format 6: one Data Sync per View. Leave out for a single Data Sync. */
    views: z.array(View).max(MAX_VIEWS).default([]),
    /** The Scenario Builder's own settings (Sides, design Anchor). Ignored when playing. */
    builder: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .transform((s, ctx) => {
    // A Follower moves along its leader's Path, `delay` seconds later.
    const byId = new Map(s.actors.map((a) => [a.id, a]));
    const resolving = new Set<string>();
    const resolve = (a: (typeof s.actors)[number], i: number): boolean => {
      if (!a.follow || a.path) return true;
      const leader = byId.get(a.follow.actor);
      if (!leader) {
        ctx.addIssue({ code: "custom", path: ["actors", i, "follow", "actor"], message: `there's no Actor "${a.follow.actor}" to follow` });
        return false;
      }
      if (resolving.has(a.id)) {
        ctx.addIssue({ code: "custom", path: ["actors", i, "follow"], message: "Followers can't follow each other round in a circle" });
        return false;
      }
      resolving.add(a.id);
      const ok = resolve(leader, s.actors.indexOf(leader));
      resolving.delete(a.id);
      if (!ok) return false;
      const delay = a.follow.delay;
      a.appear = leader.appear + delay;
      a.path = {
        ...leader.path,
        points: leader.path.points.map((p) => ({ ...p, ...(p.arrive !== undefined ? { arrive: p.arrive + delay } : {}) })),
      };
      return true;
    };
    s.actors.forEach((a, i) => resolve(a, i));
    return s;
  })
  .superRefine((s, ctx) => {
    if (s.actors.some((a) => !a.path)) return; // reported above
    const wantRelative = s.placement === "relocatable";
    const check = (p: object, path: (string | number)[]) => {
      if (("east" in p) !== wantRelative) {
        ctx.addIssue({
          code: "custom",
          path,
          message: wantRelative
            ? "a relocatable Scenario uses {east, north} positions"
            : "a fixed Scenario uses {lat, lon} positions",
        });
      }
    };
    s.actors.forEach((a, i) => a.path.points.forEach((w, j) => check(w, ["actors", i, "path", "points", j])));
    const actorIds = new Set(s.actors.map((a) => a.id));
    s.timeline.forEach((e, i) => {
      const at = ["timeline", i, kindOf(e)];
      if ("marker" in e) check(e.marker.position, [...at, "position"]);
      if ("route" in e) e.route.points.forEach((p, j) => check(p, [...at, "points", j]));
      if ("shape" in e) e.shape.points.forEach((p, j) => check(p, [...at, "points", j]));
      const until = untilOf(e);
      if (until !== undefined && until <= e.at) {
        ctx.addIssue({ code: "custom", path: [...at, "until"], message: `a ${kindOf(e)} must be ${"alert" in e ? "cancelled" : "removed"} after it ${"alert" in e ? "starts" : "appears"}` });
      }
      const actor = "alert" in e ? e.alert.actor : "chat" in e ? e.chat.from : undefined;
      if (actor !== undefined && !actorIds.has(actor)) {
        ctx.addIssue({ code: "custom", path: [...at, "alert" in e ? "actor" : "from"], message: `there's no Actor "${actor}"` });
      }
    });

    // Views: unique, each with its own Data Sync name, and only named ones used.
    const viewIds = new Set(s.views.map((v) => v.id));
    if (viewIds.size !== s.views.length) ctx.addIssue({ code: "custom", path: ["views"], message: "two Views have the same id" });
    const suffixes = s.views.map((v) => viewSuffix(v.name));
    suffixes.forEach((x, i) => {
      if (!x) ctx.addIssue({ code: "custom", path: ["views", i, "name"], message: "a View's name needs letters or digits" });
      else if (suffixes.indexOf(x) !== i) ctx.addIssue({ code: "custom", path: ["views", i, "name"], message: `two Views would share the Data Sync name ending "-${x}"` });
    });
    const checkViews = (views: string[] | undefined, path: (string | number)[]) => {
      for (const v of views ?? []) {
        if (!viewIds.has(v)) ctx.addIssue({ code: "custom", path, message: s.views.length ? `there's no View "${v}"` : `there are no Views to show it in; add "views" to the Scenario` });
      }
    };
    s.actors.forEach((a, i) => checkViews(a.views, ["actors", i, "views"]));
    s.timeline.forEach((e, i) => checkViews(viewsOf(e), ["timeline", i, kindOf(e), "views"]));

    const cueNames = s.cues.map((c) => c.name.toLowerCase());
    const dupeCues = cueNames.filter((n, i) => cueNames.indexOf(n) !== i);
    if (dupeCues.length) {
      ctx.addIssue({ code: "custom", path: ["cues"], message: `duplicate Cue names: ${[...new Set(dupeCues)].join(", ")}` });
    }

    const ids = [...s.actors.map((a) => a.id), ...s.timeline.map(idOf)];
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dupes.length) {
      ctx.addIssue({ code: "custom", path: [], message: `duplicate ids: ${[...new Set(dupes)].join(", ")}` });
    }
  });

export type Scenario = z.output<typeof ScenarioFile>;
export type Actor = Scenario["actors"][number];
export type PathPoint = Actor["path"]["points"][number];
export type PathEnd = (typeof PATH_ENDS)[number];
export type TimelineEvent = Scenario["timeline"][number];
export type MarkerEvent = Extract<TimelineEvent, { marker: unknown }>;
export type RouteEvent = Extract<TimelineEvent, { route: unknown }>;
export type ShapeEvent = Extract<TimelineEvent, { shape: unknown }>;
export type AlertEvent = Extract<TimelineEvent, { alert: unknown }>;
export type ChatEvent = Extract<TimelineEvent, { chat: unknown }>;
export type EventKind = "marker" | "route" | "shape" | "alert" | "chat";
export type RouteMethod = (typeof ROUTE_METHODS)[number];
export type ShapeKind = (typeof SHAPE_KINDS)[number];
export type AlertKind = (typeof ALERT_KINDS)[number];

type Item = { id: string; until?: number; views?: string[] };
type AnyEvent = { at: number } & ({ marker: Item } | { route: Item } | { shape: Item } | { alert: Item } | { chat: Omit<Item, "until"> });

export function kindOf(e: AnyEvent): EventKind {
  return "marker" in e ? "marker" : "route" in e ? "route" : "shape" in e ? "shape" : "alert" in e ? "alert" : "chat";
}

function itemOf(e: AnyEvent): Item {
  return "marker" in e ? e.marker : "route" in e ? e.route : "shape" in e ? e.shape : "alert" in e ? e.alert : e.chat;
}

export const idOf = (e: AnyEvent): string => itemOf(e).id;
/** When a Lasting Event's item goes away again (removed, or an alert cancelled). Chat Messages have none. */
export const untilOf = (e: AnyEvent): number | undefined => itemOf(e).until;
/** The Views an event's item shows in, or undefined for every View. */
export const viewsOf = (e: AnyEvent): string[] | undefined => itemOf(e).views;
export type Cue = Scenario["cues"][number];
export type ScenarioView = Scenario["views"][number];

/** The end of a View's Data Sync name: its name in CamelCase, e.g. "Battalion chief" → "BattalionChief". */
export function viewSuffix(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");
}

/** Ready-made sets of Views; the Builder offers these, and each can be renamed. */
export const VIEW_PRESETS: { name: string; views: { id: string; name: string }[] }[] = [
  { name: "Fire and EMS", views: [{ id: "command", name: "Command" }, { id: "incident", name: "Incident" }, { id: "company", name: "Company" }] },
  { name: "Law enforcement", views: [{ id: "command", name: "Command" }, { id: "supervisor", name: "Supervisor" }, { id: "patrol", name: "Patrol" }] },
  { name: "Military", views: [{ id: "higher", name: "Higher HQ" }, { id: "company", name: "Company" }, { id: "platoon", name: "Platoon" }] },
  { name: "ICS", views: [{ id: "eoc", name: "EOC" }, { id: "ic", name: "Incident Command" }, { id: "ops", name: "Operations" }, { id: "division", name: "Division" }] },
];
export type Position = z.infer<typeof Position>;
export type LatLon = z.infer<typeof Absolute>;
export type TeamRole = (typeof TEAM_ROLES)[number];
export type TeamColor = (typeof TEAM_COLORS)[number];

export function parseOffset(text: string): number {
  return text
    .replace(/^\+/, "")
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);
}

/** Seconds as "+MM:SS", or "+H:MM:SS" from an hour on. */
export function formatOffset(seconds: number): string {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `+${h}:${pad(m)}:${pad(s % 60)}` : `+${pad(m)}:${pad(s % 60)}`;
}

export class ScenarioError extends Error {}

/** Parse and validate Scenario YAML text. */
export function parseScenario(yamlText: string, source = "scenario"): Scenario {
  let raw: unknown;
  try {
    raw = parse(yamlText);
  } catch (err) {
    throw new ScenarioError(`${source} is not valid YAML: ${(err as Error).message}`);
  }
  const version = (raw as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > SCENARIO_FORMAT) {
    throw new ScenarioError(
      `${source} was made by a newer Scenario Builder (format ${version}). Update this app to play it.`,
    );
  }
  const result = ScenarioFile.safeParse(raw);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ScenarioError(`${source} is not a valid Scenario:\n${lines.join("\n")}`);
  }
  return result.data;
}
