/**
 * The TAK Training iconset: fire resources and incident places that MIL-STD-2525C's
 * CoT types can't show (see ADR-0005). The icons are original drawings, kept here as
 * SVG so the Builder can draw them and write them out as an ATAK iconset zip.
 *
 * An Actor or marker with one of these icons is sent with
 * `<usericon iconsetpath="UID/Group/file.png"/>` and its fallback CoT type. TAK Clients
 * that have the iconset draw the icon; the others draw the fallback's 2525C symbol.
 */
import { strToU8, zipSync } from "fflate";

/** The iconset's UID. Never change it: Scenarios and installed iconsets refer to it. */
export const ICONSET_UID = "7f1e61be-f2f4-4b91-baad-b21f63da404b";
export const ICONSET_NAME = "TAK Training fire and incident";
export const ICONSET_VERSION = 1;
/** ATAK scales every iconset icon to this many pixels square, so draw them at it. */
export const ICON_PIXELS = 32;

export type IconGroup = "Fire" | "Incident";

export interface IconsetIcon {
  id: string;
  group: IconGroup;
  /** The name shown in the picker. */
  label: string;
  /** Other words people search for. */
  words: string;
  /** What it's usually used for: a moving Actor or a fixed marker. */
  use: "actor" | "marker";
  /**
   * The CoT type sent with it, and drawn by TAK Clients without the iconset. "?" is the
   * affiliation, filled in when the icon is chosen.
   */
  fallback: string;
  /** SVG markup, 64 by 64 units. */
  svg: string;
}

// ---- Drawing ------------------------------------------------------------------

const INK = "#1a1a1a";
const FIRE_RED = "#c62828";
const FONT = `font-family="Roboto, 'Helvetica Neue', Arial, 'DejaVu Sans', sans-serif" font-weight="700"`;

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${body}</svg>`;

/** Text centred at (x, y), sized to fit `width`. */
function text(s: string, y: number, color: string, size: number, width = 50) {
  const fit = Math.min(size, Math.floor(width / (s.length * 0.62)));
  return `<text x="32" y="${y}" text-anchor="middle" ${FONT} font-size="${fit}" fill="${color}">${s}</text>`;
}

/** A fire resource: a red rounded square, a white picture on top and a short code under it. */
const resource = (glyph: string, code: string) =>
  svg(`<rect x="3" y="3" width="58" height="58" rx="11" fill="${FIRE_RED}" stroke="${INK}" stroke-width="3"/><g fill="#fff">${glyph}</g>${text(code, 57, "#fff", 18)}`);

/** A place: a round or square badge with letters, or a picture. */
const circle = (fill: string, inner: string, ring = INK, ringWidth = 3) =>
  svg(`<circle cx="32" cy="32" r="${31 - ringWidth / 2 - 1.5}" fill="${fill}" stroke="${ring}" stroke-width="${ringWidth}"/>${inner}`);
const square = (fill: string, inner: string) => svg(`<rect x="5" y="5" width="54" height="54" rx="4" fill="${fill}" stroke="${INK}" stroke-width="3"/>${inner}`);
const letters = (s: string, color: string) => text(s, s.length === 1 ? 42 : s.length === 2 ? 40 : 39, color, s.length === 1 ? 30 : 24, 44);

const wheels = `<circle cx="18" cy="36" r="5" stroke="${FIRE_RED}" stroke-width="2"/><circle cx="46" cy="36" r="5" stroke="${FIRE_RED}" stroke-width="2"/>`;
const cab = `<path d="M42 34V20h8l6 7v7z"/>`;
const truck = `<rect x="8" y="17" width="33" height="17" rx="1"/>${cab}${wheels}`;
const ladderTruck = `${truck}<path d="M9 14 40 7" stroke="#fff" stroke-width="5"/><path d="M15 11v4M22 9v5M29 8v5M35 6v5" stroke="${FIRE_RED}" stroke-width="1.5"/>`;
const tender = `<rect x="8" y="16" width="33" height="18" rx="9"/>${cab}${wheels}`;
const pickup = `<path d="M8 34v-8h22v-8h13l8 8h5v8z"/>${wheels}`;
const suv = `<path d="M8 34V22q0-4 4-4h31l10 8h3v8z"/>${wheels}`;
const person = (x: number, y: number, s = 1) =>
  `<circle cx="${x}" cy="${y}" r="${5.5 * s}"/><path d="M${x - 9 * s} ${y + 26 * s}v-${11 * s}q0-${7 * s} ${9 * s}-${7 * s}t${9 * s} ${7 * s}v${11 * s}z"/>`;
const crew = `${person(19, 13, 0.85)}${person(45, 13, 0.85)}${person(32, 10, 1)}`;
const dozer = `<path d="M6 17h6v24H5z"/><rect x="14" y="29" width="40" height="12" rx="6"/><circle cx="20" cy="35" r="3" fill="${FIRE_RED}"/><circle cx="48" cy="35" r="3" fill="${FIRE_RED}"/><rect x="25" y="12" width="18" height="16" rx="2"/><path d="M12 29h14" stroke="#fff" stroke-width="3"/>`;
const helicopter = `<path d="M8 9h48M32 9v7M41 22h15M55 16v12M21 39h22M25 33v6M39 33v6" stroke="#fff" stroke-width="3.5" fill="none"/><ellipse cx="30" cy="25" rx="13" ry="9"/>`;
const plane = `<g transform="translate(7 3) scale(.78)"><path d="M29 6q3-6 6 0v16l26 10v5l-26-6v12l7 5v3l-10-3-10 3v-3l7-5V31L3 37v-5l26-10z"/></g>`;
const drone = `<g transform="translate(8 3) scale(.75)"><path d="M17 12l30 26M47 12 17 38" stroke="#fff" stroke-width="4"/><g fill="none" stroke="#fff" stroke-width="3"><circle cx="15" cy="11" r="7"/><circle cx="49" cy="11" r="7"/><circle cx="15" cy="39" r="7"/><circle cx="49" cy="39" r="7"/></g><rect x="26" y="18" width="12" height="13" rx="3"/></g>`;
const flamePath = "M32 4c7 11 17 17 15 33-1 13-8 22-15 22-11 0-17-9-16-20 1-11 9-13 9-24 4 4 6 9 5 15 6-6 4-17 2-26z";
const flame = (transform = "") =>
  `<g${transform ? ` transform="${transform}"` : ""}><path d="${flamePath}" fill="#ff6d00" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M32 30c4 6 8 9 7 16-1 6-4 9-7 9-5 0-8-4-7-9 0-5 4-6 4-11 2 2 3 4 3 6z" fill="#ffd54f"/></g>`;
const house = (fill: string, extra = "") =>
  svg(`<path d="M32 6 4 30h8v26h40V30h8z" fill="${fill}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>${extra}`);
const drop = `<path d="M32 12c8 12 14 19 14 27a14 14 0 0 1-28 0c0-8 6-15 14-27z" fill="#fff"/>`;

const YELLOW = "#f9c80e";
const GREEN = "#2e7d32";
const BLUE = "#1565c0";
const NAVY = "#283593";

// ---- The icons ------------------------------------------------------------------

const fire = (id: string, label: string, words: string, fallback: string, glyph: string, code: string): IconsetIcon =>
  ({ id, group: "Fire", label, words, use: "actor", fallback, svg: resource(glyph, code) });
const place = (id: string, label: string, words: string, fallback: string, drawing: string, use: "actor" | "marker" = "marker"): IconsetIcon =>
  ({ id, group: "Incident", label, words, use, fallback, svg: drawing });

export const ICONS: IconsetIcon[] = [
  fire("engine", "Fire engine", "pumper apparatus type 1 structure", "a-?-G-E-V-U", truck, "ENG"),
  fire("brush-engine", "Brush engine", "type 6 wildland pickup", "a-?-G-E-V-C-O-L", pickup, "BR"),
  fire("ladder", "Ladder truck", "aerial tower quint truck company", "a-?-G-E-V-C-U-H", ladderTruck, "LDR"),
  fire("water-tender", "Water tender", "tanker water supply", "a-?-G-E-V-U-X", tender, "WT"),
  fire("command", "Chief / command vehicle", "battalion chief officer division supervisor", "a-?-G-E-V-C-U-L", suv, "CMD"),
  fire("rescue", "Rescue unit", "heavy rescue squad technical", "a-?-G-E-V-U", truck, "RES"),
  fire("hazmat-unit", "Hazmat unit", "hazardous materials decon cbrn", "a-?-G-U-U-A", truck, "HM"),
  fire("firefighter", "Firefighter", "person on foot", "a-?-G-U-C-E", person(32, 9, 1.05), "FF"),
  fire("hand-crew", "Hand crew", "hotshot crew strike team line", "a-?-G-U-C-E", crew, "CRW"),
  fire("dozer", "Dozer", "bulldozer heavy equipment", "a-?-G-E-V-E-D", dozer, "DZR"),
  fire("helicopter", "Helicopter (helitack)", "helitack water drop bucket", "a-?-A-C-H", helicopter, "HEL"),
  fire("air-tanker", "Air tanker", "retardant vlat seat plane airplane", "a-?-A-M-F-K", plane, "TKR"),
  fire("air-attack", "Air attack / lead plane", "aerial supervision plane airplane", "a-?-A-C-F", plane, "AA"),
  fire("drone", "Fire drone", "uas uav drone", "a-?-A-M-F-Q", drone, "UAS"),

  place("fire", "Fire", "active fire hot spot flames burning", "a-u-G", svg(flame()), "actor"),
  place("spot-fire", "Spot fire", "ember slopover", "a-u-G", circle("#fff", flame("translate(12.8 11) scale(.6)"), "#ff6d00", 6)),
  place("origin", "Point of origin", "ignition start where it started", "a-u-G", circle("#fff", `<path d="M32 2v10M32 52v10M2 32h10M52 32h10" stroke="${INK}" stroke-width="4"/>${flame("translate(14.4 13) scale(.55)")}`)),
  place("icp", "Incident command post (ICP)", "command post icp incident commander", "a-f-G-I", square(GREEN, letters("ICP", "#fff"))),
  place("eoc", "Emergency operations center (EOC)", "eoc emergency operations", "a-f-G-I-G", square(NAVY, letters("EOC", "#fff"))),
  place("staging", "Staging area", "staging", "a-f-G-I", circle(YELLOW, letters("S", INK))),
  place("base", "Incident base", "base", "a-f-G-I", circle(YELLOW, letters("B", INK))),
  place("camp", "Camp", "camp", "a-f-G-I", circle(YELLOW, letters("C", INK))),
  place("helibase", "Helibase", "helicopter base", "a-f-G-I", circle(YELLOW, letters("HB", INK))),
  place("helispot", "Helispot / landing zone", "lz landing zone helicopter", "a-f-G-I", circle(YELLOW, letters("H", INK))),
  place("drop-point", "Drop point", "supply drop", "a-f-G-I", circle(YELLOW, letters("DP", INK))),
  place("lookout", "Lookout", "observation post", "a-f-G-I", circle(YELLOW, letters("LO", INK))),
  place("safety-zone", "Safety zone", "refuge", "a-f-G-I", circle(GREEN, letters("SZ", "#fff"))),
  place("evacuation", "Evacuation / assembly point", "evac assembly muster", "a-n-G-I", circle(GREEN, letters("EV", "#fff"))),
  place("road-block", "Road block / closure", "closed road closure barricade checkpoint", "a-u-G", circle(FIRE_RED, `<rect x="12" y="26" width="40" height="12" rx="2" fill="#fff"/>`)),
  place("water-source", "Water source", "hydrant dip site pond draft", "a-f-G-I-U-P", circle(BLUE, drop)),
  place("shelter", "Shelter", "evacuation shelter", "a-n-G-I", house(BLUE, text("SH", 51, "#fff", 20, 34))),
  place("fire-station", "Fire station", "firehouse station", "a-f-G-I", house(FIRE_RED, text("FS", 51, "#fff", 20, 34))),
  place("triage", "Triage area", "triage medical", "a-f-G-I-X", square(GREEN, letters("TRI", "#fff"))),
  place("ccp", "Casualty collection point", "ccp casualty patient", "a-f-G-I-X", square(GREEN, letters("CCP", "#fff"))),
  place("hazmat", "Hazardous materials", "hazmat spill chemical leak", "a-u-G", svg(`<path d="M32 3 61 32 32 61 3 32z" fill="${YELLOW}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>${letters("HZ", INK)}`)),
  place("hazard", "Hazard / incident", "danger warning incident", "a-u-G", svg(`<path d="M32 4 61 57H3z" fill="${YELLOW}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/><path d="M32 22v18" stroke="${INK}" stroke-width="6" stroke-linecap="round"/><circle cx="32" cy="49" r="3.5" fill="${INK}"/>`)),
  place("structure-threatened", "Structure threatened", "house building threatened exposure", "a-u-G", house("#ff9800")),
  place("structure-destroyed", "Structure destroyed", "house building damaged destroyed lost", "a-u-G", house("#9e9e9e", `<path d="M18 28l28 24M46 28 18 52" stroke="${FIRE_RED}" stroke-width="6" stroke-linecap="round"/>`)),
];

const byPath = new Map(ICONS.map((i) => [iconsetPath(i), i]));

/** "UID/Fire/engine.png", as CoT's usericon and scenario.yaml's icon hold it. */
export function iconsetPath(icon: Pick<IconsetIcon, "group" | "id">): string {
  return `${ICONSET_UID}/${icon.group}/${icon.id}.png`;
}

/** This iconset's icon at `path`, if it's one of ours. */
export const iconAt = (path: string | undefined): IconsetIcon | undefined => (path ? byPath.get(path) : undefined);

/** The icon's fallback CoT type, for affiliation `affiliation` (f, h, n or u). */
export const fallbackType = (icon: IconsetIcon, affiliation = "f") => icon.fallback.replace("-?-", `-${affiliation}-`);

/** Icons whose label, group or words contain every word of `query`. */
export function searchIcons(query: string): IconsetIcon[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return ICONS.filter((i) => {
    const hay = `${i.label} ${i.group} ${i.group === "Fire" ? "wildfire wildland firefighting" : "incident place"} ${i.words}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** iconset.xml, as ATAK reads it (camelCase attributes; groups come from folders). */
export function iconsetXml(): string {
  return [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<iconset version="${ICONSET_VERSION}" name="${esc(ICONSET_NAME)}" uid="${ICONSET_UID}" defaultGroup="Fire" skipResize="false" defaultFriendly="engine.png" defaultHostile="fire.png" defaultNeutral="evacuation.png" defaultUnknown="hazard.png">`,
    ...ICONS.map((i) => `  <icon name="${i.id}.png" type2525b="${fallbackType(i)}"/>`),
    `</iconset>`,
    "",
  ].join("\n");
}

/**
 * The iconset zip TAK Clients import: iconset.xml at the root and each icon in its
 * group's folder. `png` turns an icon's SVG into PNG bytes, ICON_PIXELS square.
 */
export async function iconsetZip(png: (svg: string) => Promise<Uint8Array>): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = { "iconset.xml": strToU8(iconsetXml()) };
  for (const i of ICONS) files[`${i.group}/${i.id}.png`] = await png(i.svg);
  return zipSync(files, { level: 6 });
}

export const ICONSET_FILE = "taktraining-iconset.zip";
