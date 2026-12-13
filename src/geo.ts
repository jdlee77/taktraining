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

export interface ActorState {
  position: LatLon;
  /** Degrees clockwise from true north. */
  course: number;
  /** Metres per second; 0 once the route is finished. */
  speed: number;
  /** True once the Actor has reached its last waypoint. */
  finished: boolean;
}

/** Where an Actor is `t` seconds into a Run: straight lines between waypoints at constant speed. */
export function actorStateAt(actor: Actor, t: number, anchor: LatLon | undefined): ActorState {
  const points = actor.route.waypoints.map((w) => resolve(w, anchor));
  let remaining = Math.max(0, t) * actor.route.speed;
  let course = points.length > 1 ? bearing(points[0], points[1]) : 0;

  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i];
    const to = points[i + 1];
    const length = distance(from, to);
    if (length === 0) continue;
    course = bearing(from, to);
    if (remaining < length) {
      const f = remaining / length;
      return {
        position: { lat: from.lat + (to.lat - from.lat) * f, lon: from.lon + (to.lon - from.lon) * f },
        course,
        speed: actor.route.speed,
        finished: false,
      };
    }
    remaining -= length;
  }
  return { position: points[points.length - 1], course, speed: 0, finished: true };
}

/** Seconds until an Actor reaches its last waypoint. */
export function routeDuration(actor: Actor, anchor: LatLon | undefined): number {
  const points = actor.route.waypoints.map((w) => resolve(w, anchor));
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
  return length / actor.route.speed;
}

/** When the last thing in a Scenario happens: its last event, Cue, or Actor arrival. */
export function scenarioDuration(s: Scenario): number {
  // Route lengths barely depend on where a relocatable Scenario is placed.
  const anchor = s.placement === "relocatable" ? { lat: 0, lon: 0 } : undefined;
  return Math.max(
    0,
    ...s.timeline.map((e) => e.at),
    ...s.cues.map((c) => c.at),
    ...s.actors.map((a) => routeDuration(a, anchor)),
  );
}
