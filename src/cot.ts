/**
 * Builders for Cursor-on-Target (CoT) XML, the message format TAK Servers and
 * TAK Clients exchange.
 */
import type { LatLon } from "./scenario.ts";

/** CoT uses this for "unknown" height and error values. */
const UNKNOWN = "9999999.0";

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
  dataSync?: string;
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
    e.dataSync !== undefined ? `<marti><dest mission="${escape(e.dataSync)}"/></marti>` : "",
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
export function buildDelete(targetUid: string, targetType: string, time: Date, dataSync?: string): string {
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
