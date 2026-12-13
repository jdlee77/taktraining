/** What TAK Clients show at a moment of a Run: used to draw the Presenter's live map and the Builder's preview. */
import { actorStateAt, planPath, rectangleCorners, resolve } from "./geo.ts";
import type { AlertKind, LatLon, RouteMethod, Scenario, ShapeKind } from "./scenario.ts";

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

export interface ShownRoute {
  id: string;
  name: string;
  points: (LatLon & { name?: string })[];
  method: RouteMethod;
  color: string;
}

export interface ShownShape {
  id: string;
  kind: ShapeKind;
  label?: string;
  /** Circle: the centre. Rectangle: its four corners. Polygon and line: the points. */
  points: LatLon[];
  radius?: number;
  color: string;
  fill?: string;
  opacity: number;
}

export interface ShownAlert {
  id: string;
  /** The Actor in trouble. */
  actor: string;
  kind: AlertKind;
}

export interface ShownChat {
  id: string;
  at: number;
  from: string;
  callsign: string;
  text: string;
}

export interface Snapshot {
  actors: ShownActor[];
  markers: ShownMarker[];
  routes: ShownRoute[];
  shapes: ShownShape[];
  /** Alerts going off. */
  alerts: ShownAlert[];
  /** Chat Messages sent so far, oldest first. */
  chats: ShownChat[];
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
  const live = (at: number, until: number | undefined) => at <= t && (until === undefined || until > t);
  const markers: ShownMarker[] = [];
  const routes: ShownRoute[] = [];
  const shapes: ShownShape[] = [];
  const alerts: ShownAlert[] = [];
  const chats: ShownChat[] = [];
  for (const e of s.timeline) {
    if ("marker" in e && live(e.at, e.marker.until)) {
      const { marker } = e;
      markers.push({ id: marker.id, callsign: marker.callsign, type: marker.type, position: resolve(marker.position, a) });
    } else if ("route" in e && live(e.at, e.route.until)) {
      const { route } = e;
      routes.push({
        id: route.id,
        name: route.name,
        points: route.points.map((p) => ({ ...resolve(p, a), ...(p.name ? { name: p.name } : {}) })),
        method: route.method,
        color: route.color,
      });
    } else if ("shape" in e && live(e.at, e.shape.until)) {
      const { shape } = e;
      const pts = shape.points.map((p) => resolve(p, a));
      shapes.push({
        id: shape.id,
        kind: shape.kind,
        label: shape.label,
        points: shape.kind === "rectangle" ? rectangleCorners(pts[0], pts[1]) : pts,
        radius: shape.radius,
        color: shape.color,
        fill: shape.fill,
        opacity: shape.opacity,
      });
    } else if ("alert" in e && live(e.at, e.alert.until)) {
      alerts.push({ id: e.alert.id, actor: e.alert.actor, kind: e.alert.kind });
    } else if ("chat" in e && e.at <= t) {
      const sender = s.actors.find((x) => x.id === e.chat.from);
      chats.push({ id: e.chat.id, at: e.at, from: e.chat.from, callsign: sender?.callsign ?? e.chat.from, text: e.chat.text });
    }
  }
  chats.sort((x, y) => x.at - y.at);
  return { actors, markers, routes, shapes, alerts, chats };
}
