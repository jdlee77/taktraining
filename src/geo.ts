import type { Actor, LatLon, Position, Scenario } from "./scenario.ts";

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

export interface ActorState {
  /** False before the Actor appears. */
  visible: boolean;
  position: LatLon;
  /** Degrees clockwise from true north. */
  course: number;
  /** Metres per second; 0 while waiting and once the Path is finished. */
  speed: number;
  /** True once the Actor has reached the end of its Path (never, for a loop). */
  finished: boolean;
}

/** One stretch of an Actor's movement: driving from one point to another, or waiting (speed 0). */
export interface Stretch {
  /** Seconds after the Actor appears. */
  start: number;
  end: number;
  from: LatLon;
  to: LatLon;
  speed: number;
  /** Index of the waypoint the stretch leaves from (or waits at). */
  point: number;
}

export interface PathPlan {
  stretches: Stretch[];
  /** Seconds from appearing to the end of the Path, or of one lap for a loop. */
  duration: number;
  loops: boolean;
}

/** The speed of each Leg: a waypoint's speed applies from there until another waypoint changes it. */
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
  const points = raw.map((w) => resolve(w, anchor));
  const speeds = legSpeeds(actor);
  const stretches: Stretch[] = [];
  let t = 0;
  const wait = (i: number) => {
    const w = raw[i].wait ?? 0;
    if (w > 0) stretches.push({ start: t, end: (t += w), from: points[i], to: points[i], speed: 0, point: i });
  };
  const drive = (i: number, j: number, speed: number) => {
    const length = distance(points[i], points[j]);
    if (length === 0) return;
    stretches.push({ start: t, end: (t += length / speed), from: points[i], to: points[j], speed, point: i });
  };

  for (let i = 0; i < points.length; i++) {
    wait(i);
    if (i < points.length - 1) drive(i, i + 1, speeds[i]);
  }
  const last = points.length - 1;
  if (end === "loop" && last > 0) drive(last, 0, speeds[last]);
  if (end === "reverse") for (let i = last; i > 0; i--) drive(i, i - 1, speeds[i - 1]);
  return { stretches, duration: t, loops: end === "loop" && t > 0 };
}

/** Where an Actor is `t` seconds into a Run. */
export function actorStateAt(actor: Actor, t: number, anchor: LatLon | undefined, plan = planPath(actor, anchor)): ActorState {
  const first = resolve(actor.path.points[0], anchor);
  const local = t - actor.appear;
  const firstMove = plan.stretches.find((s) => s.speed > 0);
  if (local < 0) return { visible: false, position: first, course: firstMove ? bearing(firstMove.from, firstMove.to) : 0, speed: 0, finished: false };

  const at = plan.loops ? local % plan.duration : local;
  let course = firstMove ? bearing(firstMove.from, firstMove.to) : 0;
  for (const s of plan.stretches) {
    if (s.speed > 0) course = bearing(s.from, s.to);
    if (at < s.end) {
      const f = s.end > s.start ? (at - s.start) / (s.end - s.start) : 1;
      return {
        visible: true,
        position: { lat: s.from.lat + (s.to.lat - s.from.lat) * f, lon: s.from.lon + (s.to.lon - s.from.lon) * f },
        course,
        speed: s.speed,
        finished: false,
      };
    }
  }
  const lastStretch = plan.stretches.at(-1);
  return { visible: true, position: lastStretch?.to ?? first, course, speed: 0, finished: !plan.loops };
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
    ...s.timeline.map((e) => Math.max(e.at, e.marker.until ?? 0)),
    ...s.cues.map((c) => c.at),
    ...s.actors.map((a) => actorEnd(a, anchor)),
  );
}
