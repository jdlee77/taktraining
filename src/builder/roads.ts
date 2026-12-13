/**
 * Snapping a Path or Route to roads with an OSRM-compatible routing service. The
 * result is stored as ordinary waypoints, so playing a Scenario never needs the internet.
 */
import { distance } from "../geo.ts";
import type { LatLon } from "../scenario.ts";
import { simplify } from "./simplify.ts";

export type RoadProfile = "driving" | "walking";

/** Public services for light use; real use needs a self-hosted one. */
export const DEFAULT_ROUTING: Record<RoadProfile, string> = {
  driving: "https://routing.openstreetmap.de/routed-car/route/v1/driving",
  walking: "https://routing.openstreetmap.de/routed-foot/route/v1/driving",
};

/** Most public OSRM servers refuse more than this many waypoints in one request. */
export const MAX_ROAD_POINTS = 100;
/** How closely the road's shape is kept, in metres. */
export const ROAD_TOLERANCE = 2;

export class RoadError extends Error {}

type FetchFn = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface OsrmResponse {
  code: string;
  message?: string;
  routes?: { geometry: { coordinates: [number, number][] }; distance: number }[];
  waypoints?: { location: [number, number] }[];
}

/**
 * Follow the roads between the given waypoints. Each original waypoint stays a waypoint
 * (moved onto the road) with everything it carried (speed, wait, arrival…); the road's
 * bends are added between them as plain points.
 */
export async function snapToRoads<T extends LatLon>(points: T[], baseUrl: string, fetchFn: FetchFn = fetch): Promise<(T | LatLon)[]> {
  if (points.length < 2) throw new RoadError("Draw at least two points first.");
  if (points.length > MAX_ROAD_POINTS) throw new RoadError(`That's ${points.length} points; the routing service takes at most ${MAX_ROAD_POINTS}. Simplify the line or snap it in parts.`);
  const coords = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
  const url = `${baseUrl.replace(/\/+$/, "")}/${coords}?overview=full&geometries=geojson&steps=false`;
  let body: OsrmResponse;
  try {
    const res = await fetchFn(url);
    body = (await res.json()) as OsrmResponse;
    if (!res.ok && !body?.code) throw new RoadError(`The routing service answered ${res.status}.`);
  } catch (e) {
    if (e instanceof RoadError) throw e;
    throw new RoadError("Couldn't reach the routing service. Snapping needs the internet; you can still draw freehand.");
  }
  if (body.code !== "Ok" || !body.routes?.length || !body.waypoints) {
    if (body.code === "NoRoute") throw new RoadError("There's no road between those points. Draw that part freehand.");
    if (body.code === "TooBig") throw new RoadError("That's too many points for the routing service. Snap it in parts.");
    throw new RoadError(`The routing service couldn't snap it${body.message ? `: ${body.message}` : ""}.`);
  }
  const line: LatLon[] = body.routes[0].geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
  const snapped: LatLon[] = body.waypoints.map((w) => ({ lat: w.location[1], lon: w.location[0] }));

  // Where along the road each waypoint is: search forwards so a road that doubles
  // back on itself doesn't pull a waypoint to the wrong pass.
  const at: number[] = [];
  let from = 0;
  for (let i = 0; i < snapped.length; i++) {
    if (i === 0) {
      at.push(0);
      continue;
    }
    if (i === snapped.length - 1) {
      at.push(line.length - 1);
      continue;
    }
    let best = from;
    let bestD = Infinity;
    for (let j = from; j < line.length; j++) {
      const d = distance(line[j], snapped[i]);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    at.push(best);
    from = best;
  }

  const out: (T | LatLon)[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const leg = line.slice(at[i], at[i + 1] + 1);
    const kept = leg.length > 2 ? simplify(leg, ROAD_TOLERANCE) : leg;
    out.push({ ...points[i], lat: snapped[i].lat, lon: snapped[i].lon });
    for (const p of kept.slice(1, -1)) out.push({ lat: p.lat, lon: p.lon });
  }
  const last = points.at(-1)!;
  out.push({ ...last, lat: snapped.at(-1)!.lat, lon: snapped.at(-1)!.lon });
  return out;
}
