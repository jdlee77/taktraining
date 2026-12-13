/** Turning a freehand stroke into a Path's waypoints. */
import { relativeTo } from "../geo.ts";
import type { LatLon } from "../scenario.ts";

/**
 * Keep only the points needed to stay within `tolerance` metres of the stroke
 * (Ramer–Douglas–Peucker). The first and last points are always kept.
 */
export function simplify<T extends LatLon>(points: T[], tolerance: number): T[] {
  if (points.length <= 2) return points.slice();
  const origin = points[0];
  const xy = points.map((p) => relativeTo(p, origin));
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = distanceToSegment(xy[i], xy[a], xy[b]);
      if (d > worstDistance) {
        worst = i;
        worstDistance = d;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

type XY = { east: number; north: number };

function distanceToSegment(p: XY, a: XY, b: XY): number {
  const dx = b.east - a.east;
  const dy = b.north - a.north;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((p.east - a.east) * dx + (p.north - a.north) * dy) / length2)) : 0;
  return Math.hypot(p.east - (a.east + t * dx), p.north - (a.north + t * dy));
}

/** The point on segment a–b closest to p, and how far along it is (0–1). */
export function closestOnSegment(p: LatLon, a: LatLon, b: LatLon): { point: LatLon; t: number; distance: number } {
  const A = relativeTo(a, a);
  const B = relativeTo(b, a);
  const P = relativeTo(p, a);
  const dx = B.east - A.east;
  const dy = B.north - A.north;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, (P.east * dx + P.north * dy) / length2)) : 0;
  const point = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
  return { point, t, distance: Math.hypot(P.east - t * dx, P.north - t * dy) };
}
