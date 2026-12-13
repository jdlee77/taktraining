/** What TAK Clients show at a moment of a Run: used to draw the Presenter's live map and the Builder's preview. */
import { actorStateAt, planPath, resolve } from "./geo.ts";
import type { LatLon, Scenario } from "./scenario.ts";

export interface ShownActor {
  id: string;
  callsign: string;
  type: string;
  position: LatLon;
  /** Metres above sea level, if the Path gives one. */
  alt?: number;
  course: number;
  /** Metres per second; 0 while waiting or finished. */
  speed: number;
  /** True once a "stale" Actor has stopped reporting: TAK Clients grey it out. */
  stale: boolean;
}

export interface ShownMarker {
  id: string;
  callsign: string;
  type: string;
  position: LatLon;
}

export interface Snapshot {
  actors: ShownActor[];
  markers: ShownMarker[];
}

export function snapshotAt(s: Scenario, t: number, anchor: LatLon | undefined): Snapshot {
  const a = s.placement === "relocatable" ? anchor : undefined;
  const actors: ShownActor[] = [];
  for (const actor of s.actors) {
    const st = actorStateAt(actor, t, a, planPath(actor, a));
    if (!st.visible || (st.finished && actor.path.end === "disappear")) continue;
    actors.push({
      id: actor.id,
      callsign: actor.callsign,
      type: actor.type,
      position: st.position,
      alt: st.alt,
      course: st.course,
      speed: st.speed,
      stale: st.finished && actor.path.end === "stale",
    });
  }
  const markers = s.timeline
    .filter(({ at, marker }) => at <= t && (marker.until === undefined || marker.until > t))
    .map(({ marker }) => ({ id: marker.id, callsign: marker.callsign, type: marker.type, position: resolve(marker.position, a) }));
  return { actors, markers };
}
