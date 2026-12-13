import { untilOf, type Actor, type LatLon, type Position, type Scenario } from "./scenario.ts";

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/**
 * Turn a Scenario position into an absolute one. Relative positions are offsets in
 * metres from the Anchor (a local flat-earth approximation, accurate to well under
 * 1% across the few kilometres a demo Scenario covers).
 */
export function resolve(p: Position, anchor: LatLon | undefined): LatLon {
  if ("lat" in p) return p;
  if (!anchor) throw new Error("a relocatable Scenario needs an Anchor");
  return {
    lat: anchor.lat + deg(p.north / EARTH_RADIUS_M),
    lon: anchor.lon + deg(p.east / (EARTH_RADIUS_M * Math.cos(rad(anchor.lat)))),
  };
}

/** Great-circle distance in metres. */
export function distance(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Initial bearing from a to b, in degrees clockwise from true north. */
export function bearing(a: LatLon, b: LatLon): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** The opposite of `resolve`: an absolute position as metres east and north of the Anchor. */
export function relativeTo(p: LatLon, anchor: LatLon): { east: number; north: number } {
  return {
    east: rad(p.lon - anchor.lon) * EARTH_RADIUS_M * Math.cos(rad(anchor.lat)),
    north: rad(p.lat - anchor.lat) * EARTH_RADIUS_M,
  };
}

/** The point `metres` away from `p` on `bearingDeg` (degrees clockwise from north). */
export function destination(p: LatLon, bearingDeg: number, metres: number): LatLon {
  return resolve({ east: metres * Math.sin(rad(bearingDeg)), north: metres * Math.cos(rad(bearingDeg)) }, p);
}

export interface ActorState {
  /** False before the Actor appears. */
  visible: boolean;
  position: LatLon;
  /** Metres above sea level, if the Path gives one. */
  alt?: number;
  /** Degrees clockwise from true north. */
  course: number;
  /** Metres per second; 0 while waiting and once the Path is finished. */
  speed: number;
  /** True once the Actor has reached the end of its Path (never, for a loop). */
  finished: boolean;
}

/** One stretch of an Actor's movement: driving between two points, waiting, or orbiting. */
export interface Stretch {
  kind: "drive" | "wait" | "orbit";
  /** Seconds after the Actor appears. */
  start: number;
  end: number;
  from: LatLon;
  to: LatLon;
  speed: number;
  /** Index of the waypoint the stretch leaves from (or waits or orbits at). */
  point: number;
  fromAlt?: number;
  toAlt?: number;
  orbit?: { center: LatLon; radius: number; startBearing: number; clockwise: boolean };
}

export interface PathPlan {
  stretches: Stretch[];
  /** Seconds from appearing to the end of the Path, or of one lap for a loop. */
  duration: number;
  loops: boolean;
  /** The speed of each Leg (from waypoint i to i + 1), after pinned arrival times. */
  legSpeeds: number[];
  /** Waypoints whose pinned arrival time can't be met (it's too soon). */
  impossibleArrivals: number[];
}

/** The speed set for each Leg: a waypoint's speed applies from there until another waypoint changes it. */
export function legSpeeds(actor: Actor): number[] {
  const speeds: number[] = [];
  let speed = actor.path.speed;
  for (const p of actor.path.points) {
    speed = p.speed ?? speed;
    speeds.push(speed);
  }
  return speeds;
}

/** Work out when an Actor is where along its Path. */
export function planPath(actor: Actor, anchor: LatLon | undefined): PathPlan {
  const { points: raw, end } = actor.path;
  const n = raw.length;
  const centres = raw.map((w) => resolve(w, anchor));
  const base = legSpeeds(actor);
  const alts: (number | undefined)[] = [];
  raw.forEach((p, i) => alts.push(p.alt ?? (i ? alts[i - 1] : undefined)));
  const waitAt = (i: number) => raw[i].wait ?? 0;
  const orbitAt = (i: number) => raw[i].orbit;
  const holdAt = (i: number) => waitAt(i) + (orbitAt(i)?.duration ?? 0);

  // Where the Actor arrives at and leaves each waypoint: an orbit is entered on the
  // side the Actor comes from, and left wherever the circling ends.
  const arrivePos: LatLon[] = [];
  const departPos: LatLon[] = [];
  const orbits: Stretch["orbit"][] = [];
  for (let i = 0; i < n; i++) {
    const o = orbitAt(i);
    if (!o) {
      arrivePos.push(centres[i]);
      departPos.push(centres[i]);
      orbits.push(undefined);
      continue;
    }
    const from = i > 0 ? departPos[i - 1] : undefined;
    const startBearing = from && distance(from, centres[i]) > 0 ? bearing(centres[i], from) : 0;
    const clockwise = o.direction !== "counterclockwise";
    const swept = deg((o.duration * base[i]) / o.radius);
    arrivePos.push(destination(centres[i], startBearing, o.radius));
    departPos.push(destination(centres[i], startBearing + (clockwise ? swept : -swept), o.radius));
    orbits.push({ center: centres[i], radius: o.radius, startBearing, clockwise });
  }
  const legLength = (i: number) => distance(departPos[i], arrivePos[i + 1]);

  // Pinned arrival times set the speed of the Legs leading up to them.
  const speeds = base.slice(0, Math.max(0, n - 1));
  const impossibleArrivals: number[] = [];
  let i = 0;
  let t = holdAt(0); // when the Actor leaves waypoint 0
  for (let p = 1; p < n; p++) {
    if (raw[p].arrive === undefined) continue;
    let length = 0;
    let holds = 0;
    for (let k = i; k < p; k++) {
      length += legLength(k);
      if (k > i) holds += holdAt(k);
    }
    const available = raw[p].arrive! - actor.appear - t - holds;
    if (available > 0 && length > 0) for (let k = i; k < p; k++) speeds[k] = length / available;
    else if (length > 0) impossibleArrivals.push(p);
    for (let k = i; k < p; k++) t += legLength(k) / speeds[k] + (k > i ? holdAt(k) : 0);
    t += holdAt(p);
    i = p;
  }

  const stretches: Stretch[] = [];
  t = 0;
  const push = (s: Omit<Stretch, "start" | "end">, seconds: number) => {
    if (seconds > 0) stretches.push({ ...s, start: t, end: (t += seconds) });
  };
  const drive = (from: LatLon, to: LatLon, speed: number, point: number, fromAlt?: number, toAlt?: number) =>
    push({ kind: "drive", from, to, speed, point, fromAlt, toAlt }, distance(from, to) / speed);
  for (let k = 0; k < n; k++) {
    push({ kind: "wait", from: arrivePos[k], to: arrivePos[k], speed: 0, point: k, fromAlt: alts[k], toAlt: alts[k] }, waitAt(k));
    const o = orbitAt(k);
    if (o) push({ kind: "orbit", from: arrivePos[k], to: departPos[k], speed: base[k], point: k, fromAlt: alts[k], toAlt: alts[k], orbit: orbits[k] }, o.duration);
    if (k < n - 1) drive(departPos[k], arrivePos[k + 1], speeds[k], k, alts[k], alts[k + 1]);
  }
  const last = n - 1;
  if (end === "loop" && last > 0) drive(departPos[last], arrivePos[0], base[last], last, alts[last], alts[0]);
  if (end === "reverse") {
    let from = departPos[last];
    for (let k = last; k > 0; k--) {
      // Back to the start at the speed in effect at the end of the Path.
      drive(from, centres[k - 1], base[last], k, alts[k], alts[k - 1]);
      from = centres[k - 1];
    }
  }
  return { stretches, duration: t, loops: end === "loop" && t > 0, legSpeeds: speeds, impossibleArrivals };
}

/** Where an Actor is `t` seconds into a Run. */
export function actorStateAt(actor: Actor, t: number, anchor: LatLon | undefined, plan = planPath(actor, anchor)): ActorState {
  const local = t - actor.appear;
  const firstStretch = plan.stretches[0];
  const start = firstStretch?.from ?? resolve(actor.path.points[0], anchor);
  const startAlt = firstStretch ? firstStretch.fromAlt : actor.path.points[0].alt;
  const firstMove = plan.stretches.find((s) => s.kind === "drive");
  let course = firstMove ? bearing(firstMove.from, firstMove.to) : 0;
  if (local < 0) return { visible: false, position: start, alt: startAlt, course, speed: 0, finished: false };

  const at = plan.loops ? local % plan.duration : local;
  for (const s of plan.stretches) {
    if (s.kind === "drive") course = bearing(s.from, s.to);
    if (at >= s.end) {
      if (s.orbit) course = orbitCourse(s, s.end);
      continue;
    }
    const f = s.end > s.start ? (at - s.start) / (s.end - s.start) : 1;
    const alt = s.fromAlt === undefined || s.toAlt === undefined ? (s.fromAlt ?? s.toAlt) : s.fromAlt + (s.toAlt - s.fromAlt) * f;
    if (s.orbit) {
      const b = orbitBearing(s, at);
      return { visible: true, position: destination(s.orbit.center, b, s.orbit.radius), alt, course: orbitCourse(s, at), speed: s.speed, finished: false };
    }
    return {
      visible: true,
      position: { lat: s.from.lat + (s.to.lat - s.from.lat) * f, lon: s.from.lon + (s.to.lon - s.from.lon) * f },
      alt,
      course,
      speed: s.speed,
      finished: false,
    };
  }
  const lastStretch = plan.stretches.at(-1);
  return { visible: true, position: lastStretch?.to ?? start, alt: lastStretch ? lastStretch.toAlt : startAlt, course, speed: 0, finished: !plan.loops };
}

function orbitBearing(s: Stretch, at: number): number {
  const o = s.orbit!;
  const swept = deg(((at - s.start) * s.speed) / o.radius);
  return o.startBearing + (o.clockwise ? swept : -swept);
}

function orbitCourse(s: Stretch, at: number): number {
  return (((orbitBearing(s, at) + (s.orbit!.clockwise ? 90 : -90)) % 360) + 360) % 360;
}

/** Seconds from the start of a Run until an Actor finishes its Path (or one lap of a loop). */
export function actorEnd(actor: Actor, anchor: LatLon | undefined): number {
  return actor.appear + planPath(actor, anchor).duration;
}

/** When the last thing in a Scenario happens: its last event, Cue, or Actor arrival. */
export function scenarioDuration(s: Scenario): number {
  // Path lengths barely depend on where a relocatable Scenario is placed.
  const anchor = s.placement === "relocatable" ? { lat: 0, lon: 0 } : undefined;
  return Math.max(
    0,
    ...s.timeline.map((e) => Math.max(e.at, untilOf(e) ?? 0)),
    ...s.cues.map((c) => c.at),
    ...s.actors.map((a) => actorEnd(a, anchor)),
  );
}

/** The four corners of the rectangle with opposite corners `a` and `b`, in order round it. */
export function rectangleCorners(a: LatLon, b: LatLon): LatLon[] {
  return [a, { lat: a.lat, lon: b.lon }, b, { lat: b.lat, lon: a.lon }];
}
