/**
 * Builders for Cursor-on-Target (CoT) XML, the message format TAK Servers and
 * TAK Clients exchange.
 */
import type { LatLon } from "./scenario.ts";

/** CoT uses this for "unknown" height and error values. */
const UNKNOWN = "9999999.0";

/** The Data Sync (or Data Syncs, one per View) a message is addressed to. */
export type DataSyncs = string | readonly string[];

/**
 * Addresses a message to Data Syncs, so only their subscribers get it. TAK Server sends
 * it to the subscribers of every Data Sync named, once each, and adds the item to each.
 */
export function martiDest(dataSync: DataSyncs | undefined): string {
  const names = dataSync === undefined ? [] : typeof dataSync === "string" ? [dataSync] : dataSync;
  return names.length ? `<marti>${names.map((n) => `<dest mission="${escape(n)}"/>`).join("")}</marti>` : "";
}

export interface CotEvent {
  uid: string;
  type: string;
  /** How the position was obtained: m-g = machine/GPS, h-g-i-g-o = human-entered. */
  how: string;
  time: Date;
  /** Seconds until TAK Clients should treat this as out of date. */
  staleAfter: number;
  position: LatLon;
  /** Metres above the ellipsoid; unknown if left out. */
  hae?: number;
  callsign?: string;
  track?: { course: number; speed: number };
  remarks?: string;
  /** Route this only to subscribers of the Data Sync with this name. */
  dataSync?: DataSyncs;
  /** Extra raw XML for the detail element (already escaped). */
  detailXml?: string;
}

export function buildEvent(e: CotEvent): string {
  const time = e.time.toISOString();
  const stale = new Date(e.time.getTime() + e.staleAfter * 1000).toISOString();
  const detail = [
    e.callsign !== undefined ? `<contact callsign="${escape(e.callsign)}"/>` : "",
    e.track ? `<track course="${e.track.course.toFixed(1)}" speed="${e.track.speed.toFixed(2)}"/>` : "",
    e.remarks !== undefined ? `<remarks>${escape(e.remarks)}</remarks>` : "",
    e.detailXml ?? "",
    martiDest(e.dataSync),
  ].join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<event version="2.0" uid="${escape(e.uid)}" type="${escape(e.type)}" how="${escape(e.how)}" ` +
    `time="${time}" start="${time}" stale="${stale}">` +
    `<point lat="${e.position.lat.toFixed(7)}" lon="${e.position.lon.toFixed(7)}" ` +
    `hae="${e.hae === undefined ? UNKNOWN : e.hae.toFixed(1)}" ce="${UNKNOWN}" le="${UNKNOWN}"/>` +
    `<detail>${detail}</detail></event>`
  );
}

/** A message telling TAK Clients to remove the item with `targetUid` from their maps. */
export function buildDelete(targetUid: string, targetType: string, time: Date, dataSync?: DataSyncs): string {
  return buildEvent({
    uid: `${targetUid}.delete.${globalThis.crypto.randomUUID().slice(0, 8)}`,
    type: "t-x-d-d",
    how: "h-g-i-g-o",
    time,
    staleAfter: 20,
    position: { lat: 0, lon: 0 },
    dataSync,
    detailXml: `<link uid="${escape(targetUid)}" relation="none" type="${escape(targetType)}"/><__forcedelete/>`,
  });
}

export function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Identifies a connection to the TAK Server as the client `uid`. TAK Server takes a
 * connection's identity from the first message carrying a contact endpoint, and only
 * passes on Data Sync messages from identified, subscribed clients. Addressed back to
 * `uid` itself so it doesn't put a marker on anyone's map.
 */
export function buildIdentity(uid: string, callsign: string, time: Date): string {
  return buildEvent({
    uid,
    type: "a-f-G-E-S",
    how: "h-g-i-g-o",
    time,
    staleAfter: 60,
    position: { lat: 0, lon: 0 },
    detailXml:
      `<contact callsign="${escape(callsign)}" endpoint="*:-1:stcp"/>` +
      `<marti><dest uid="${escape(uid)}"/></marti>`,
  });
}

/** "#rrggbb" plus an opacity (0 to 1) as the signed 32-bit ARGB number ATAK uses for colours. */
export function argb(hex: string, opacity = 1): number {
  const rgb = parseInt(hex.slice(1), 16);
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255);
  return ((a << 24) | rgb) | 0;
}

const pointAttr = (p: LatLon) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;

const ROUTE_METHOD = {
  driving: ["Driving", "Vehicle"],
  walking: ["Walking", "On Foot"],
  flying: ["Flying", "Aircraft"],
  swimming: ["Swimming", "Swimmer"],
  watercraft: ["Watercraft", "Watercraft"],
} as const;

export interface RouteCot {
  uid: string;
  name: string;
  /** Named points are checkpoints; the first and last always are. */
  points: (LatLon & { name?: string })[];
  method: keyof typeof ROUTE_METHOD;
  direction: "infil" | "exfil";
  color: string;
  remarks?: string;
  time: Date;
  staleAfter: number;
  dataSync?: DataSyncs;
}

/** An ATAK Route (b-m-r): shows in Participants' route lists, ready to navigate. */
export function buildRoute(r: RouteCot): string {
  const last = r.points.length - 1;
  const links = r.points.map((p, i) => {
    const checkpoint = i === 0 || i === last || !!p.name;
    const name = p.name ?? (i === 0 ? "Start" : i === last ? "End" : "");
    return `<link uid="${escape(`${r.uid}.${i}`)}" callsign="${escape(name)}" type="${checkpoint ? "b-m-p-w" : "b-m-p-c"}" point="${pointAttr(p)}" remarks="" relation="c"/>`;
  });
  const [method, kind] = ROUTE_METHOD[r.method];
  const direction = r.direction === "exfil" ? "Exfil" : "Infil";
  const color = argb(r.color);
  return buildEvent({
    uid: r.uid,
    type: "b-m-r",
    how: "h-e",
    time: r.time,
    staleAfter: r.staleAfter,
    position: r.points[0],
    callsign: r.name,
    remarks: r.remarks ?? "",
    dataSync: r.dataSync,
    detailXml:
      links.join("") +
      `<link_attr color="${color}" method="${method}" direction="${direction}" routetype="Primary" order="Ascending Check Points" prefix="CP" type="${kind}" stroke="3" planningmethod="${direction}"/>` +
      `<strokeColor value="${color}"/><strokeWeight value="3.0"/><__routeinfo><__navcues/></__routeinfo>`,
  });
}

export interface ShapeCot {
  uid: string;
  kind: "circle" | "rectangle" | "polygon" | "line";
  label: string;
  /** Circle: the centre. Rectangle: four corners in order. Polygon and line: the points. */
  points: LatLon[];
  radius?: number;
  color: string;
  fill?: string;
  opacity: number;
  remarks?: string;
  time: Date;
  staleAfter: number;
  dataSync?: DataSyncs;
}

export const SHAPE_TYPES = { circle: "u-d-c-c", rectangle: "u-d-r", polygon: "u-d-f", line: "u-d-f" } as const;

/** A drawn shape, as ATAK's drawing tools make them. */
export function buildShape(sh: ShapeCot): string {
  const centre = {
    lat: sh.points.reduce((s, p) => s + p.lat, 0) / sh.points.length,
    lon: sh.points.reduce((s, p) => s + p.lon, 0) / sh.points.length,
  };
  // A closed freehand shape ends where it starts.
  const outline = sh.kind === "polygon" ? [...sh.points, sh.points[0]] : sh.points;
  const geometry =
    sh.kind === "circle"
      ? `<shape><ellipse major="${sh.radius!.toFixed(1)}" minor="${sh.radius!.toFixed(1)}" angle="360"/></shape>`
      : outline.map((p) => `<link point="${pointAttr(p)}"/>`).join("");
  const fill = sh.fill && sh.kind !== "line" ? `<fillColor value="${argb(sh.fill, sh.opacity)}"/>` : "";
  return buildEvent({
    uid: sh.uid,
    type: SHAPE_TYPES[sh.kind],
    how: "h-e",
    time: sh.time,
    staleAfter: sh.staleAfter,
    position: sh.kind === "circle" ? sh.points[0] : centre,
    callsign: sh.label,
    remarks: sh.remarks ?? "",
    dataSync: sh.dataSync,
    detailXml:
      geometry +
      `<strokeColor value="${argb(sh.color)}"/><strokeWeight value="3.0"/>${fill}<labels_on value="true"/>`,
  });
}

export const ALERTS = {
  "911": { type: "b-a-o-tbl", name: "911 Alert" },
  "ring-the-bell": { type: "b-a-o-pan", name: "Ring The Bell" },
  "in-contact": { type: "b-a-o-opn", name: "In Contact" },
  "geofence-breached": { type: "b-a-g", name: "Geo-fence Breached" },
} as const;

export interface AlertCot {
  uid: string;
  kind: keyof typeof ALERTS;
  /** The Actor sending it. */
  actorUid: string;
  actorType: string;
  callsign: string;
  position: LatLon;
  time: Date;
  staleAfter: number;
  dataSync?: DataSyncs;
}

/** An emergency alert from an Actor, as ATAK's emergency button sends it. */
export function buildAlert(a: AlertCot, { cancel = false } = {}): string {
  return buildEvent({
    uid: a.uid,
    type: cancel ? "b-a-o-can" : ALERTS[a.kind].type,
    how: "h-e",
    time: a.time,
    staleAfter: a.staleAfter,
    position: a.position,
    dataSync: a.dataSync,
    detailXml:
      `<link uid="${escape(a.actorUid)}" type="${escape(a.actorType)}" relation="p-p"/>` +
      `<contact callsign="${escape(`${a.callsign}-Alert`)}"/>` +
      (cancel
        ? `<emergency cancel="true">${escape(a.callsign)}</emergency>`
        : `<emergency type="${ALERTS[a.kind].name}">${escape(a.callsign)}</emergency>`),
  });
}

export interface ChatCot {
  messageId: string;
  senderUid: string;
  senderType: string;
  callsign: string;
  text: string;
  position: LatLon;
  time: Date;
  dataSync?: DataSyncs;
}

const ALL_CHAT = "All Chat Rooms";

/** A GeoChat message to All Chat Rooms, as if the Actor had typed it. */
export function buildChat(c: ChatCot): string {
  return buildEvent({
    uid: `GeoChat.${c.senderUid}.${ALL_CHAT}.${c.messageId}`,
    type: "b-t-f",
    how: "h-g-i-g-o",
    time: c.time,
    staleAfter: 24 * 60 * 60,
    position: c.position,
    dataSync: c.dataSync,
    detailXml:
      `<__chat parent="RootContactGroup" groupOwner="false" messageId="${escape(c.messageId)}" chatroom="${ALL_CHAT}" id="${ALL_CHAT}" senderCallsign="${escape(c.callsign)}">` +
      `<chatgrp uid0="${escape(c.senderUid)}" uid1="${ALL_CHAT}" id="${ALL_CHAT}"/></__chat>` +
      `<link uid="${escape(c.senderUid)}" type="${escape(c.senderType)}" relation="p-p"/>` +
      `<remarks source="BAO.F.ATAK.${escape(c.senderUid)}" to="${ALL_CHAT}" time="${c.time.toISOString()}">${escape(c.text)}</remarks>`,
  });
}
