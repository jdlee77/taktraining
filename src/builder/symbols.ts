/**
 * Symbols an Author can give Actors and markers: every MIL-STD-2525C warfighting
 * point symbol (see ADR-0004) plus ATAK's own simple markers. A symbol is stored as a
 * CoT type, which TAK Clients draw themselves.
 */
import data from "./symbols.json" with { type: "json" };

export const AFFILIATIONS = [
  { code: "f", name: "Friendly" },
  { code: "h", name: "Hostile" },
  { code: "n", name: "Neutral" },
  { code: "u", name: "Unknown" },
] as const;
export type Affiliation = (typeof AFFILIATIONS)[number]["code"];

export const DIMENSIONS: Record<string, string> = {
  A: "Air",
  G: "Ground",
  S: "Sea surface",
  U: "Subsurface",
  F: "Special operations",
  P: "Space",
};

export interface SymbolEntry {
  dimension: string;
  /** 2525C function id without trailing dashes, e.g. "MFQ". Empty for the plain frame. */
  fn: string;
  name: string;
  /** Names of the parents, e.g. "Military › Fixed Wing". */
  parents: string;
}

const tables: SymbolEntry[] = (data.symbols as [string, string, string, string][]).map(([dimension, fn, name, parents]) => ({ dimension, fn, name, parents }));

/** Every symbol, with a plain frame ("Air (any)") first for each kind that the tables don't give one. */
export const CATALOGUE: SymbolEntry[] = [
  ...Object.entries(DIMENSIONS)
    .filter(([dimension]) => !tables.some((s) => s.dimension === dimension && s.fn === ""))
    .map(([dimension, name]) => ({ dimension, fn: "", name: `${name} (any)`, parents: "" })),
  ...tables,
];

/** ATAK's own markers, which aren't 2525 symbols. */
export const ATAK_MARKERS = [
  { type: "b-m-p-s-m", name: "Spot marker" },
  { type: "b-m-p-w", name: "Waypoint" },
  { type: "b-m-p-c", name: "Checkpoint" },
  { type: "b-m-p-s-p-i", name: "Sensor point of interest" },
] as const;

/** Shown first in the picker: the symbols Scenarios use most. */
export const PINNED: [string, string][] = [
  ["G", "UCI"], ["G", "UCA"], ["G", "UCR"], ["G", "USM"], ["G", "EV"], ["G", "EVC"], ["G", "EVUA"],
  ["A", "MFQ"], ["A", "MH"], ["A", "MF"], ["A", "CH"], ["A", "CF"], ["S", "C"], ["S", "X"],
];

export interface ParsedType {
  affiliation: string;
  dimension: string;
  fn: string;
}

/** Split a CoT type such as a-f-A-M-F-Q into its 2525 parts, or null for other types (b-m-p-s-m). */
export function parseCotType(type: string): ParsedType | null {
  const parts = type.split("-");
  if (parts[0] !== "a" || parts.length < 3 || !DIMENSIONS[parts[2]]) return null;
  return { affiliation: parts[1], dimension: parts[2], fn: parts.slice(3).join("") };
}

export function cotType(affiliation: string, dimension: string, fn: string): string {
  return ["a", affiliation, dimension, ...fn.split("")].join("-");
}

/** The same symbol with another Affiliation. Other types are returned unchanged. */
export function withAffiliation(type: string, affiliation: Affiliation): string {
  const p = parseCotType(type);
  return p ? cotType(affiliation, p.dimension, p.fn) : type;
}

const SIDC_AFFILIATION: Record<string, string> = { f: "F", h: "H", n: "N", u: "U", a: "A", s: "S", j: "J", k: "K", p: "P" };

/** The 15-character 2525C symbol code for drawing a CoT type, or null if it isn't a 2525 symbol. */
export function sidcFor(type: string): string | null {
  const p = parseCotType(type);
  if (!p || p.fn.length > 6) return null;
  const installation = p.dimension === "G" && p.fn.startsWith("I");
  return `S${SIDC_AFFILIATION[p.affiliation] ?? "U"}${p.dimension}P${p.fn.padEnd(6, "-")}${installation ? "H----" : "-----"}`;
}

export function findSymbol(type: string): SymbolEntry | undefined {
  const p = parseCotType(type);
  return p ? CATALOGUE.find((s) => s.dimension === p.dimension && s.fn === p.fn) : undefined;
}

/** A readable name for a CoT type, e.g. "Hostile · Air · Drone (RPV/UA)". */
export function describeType(type: string): string {
  const marker = ATAK_MARKERS.find((m) => m.type === type);
  if (marker) return marker.name;
  const p = parseCotType(type);
  const entry = findSymbol(type);
  if (!p || !entry) return type;
  const aff = AFFILIATIONS.find((a) => a.code === p.affiliation)?.name ?? "Other";
  return `${aff} · ${DIMENSIONS[p.dimension]} · ${entry.name}`;
}

/** The Affiliation part of a CoT type, if it has one. */
export function affiliationOf(type: string): string | undefined {
  return parseCotType(type)?.affiliation;
}

const ALIASES: Record<string, string[]> = {
  uav: ["drone"], uas: ["drone"], rpv: ["drone"],
  helicopter: ["rotary"], helo: ["rotary"], chopper: ["rotary"],
  plane: ["fixed wing"], jet: ["fixed wing"], aircraft: ["air"],
  boat: ["sea surface"], ship: ["sea surface"], sub: ["submarine"],
  tank: ["armor"], armour: ["armor"], truck: ["utility vehicle", "ground vehicle"], car: ["vehicle"],
  soldier: ["infantry"], troops: ["infantry"], medic: ["medical"], doctor: ["medical"],
};

/** Symbols whose name, parents or dimension match every word of `query`. */
export function searchSymbols(query: string, limit = 60): SymbolEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const matches = CATALOGUE.filter((s) => {
    const hay = `${s.name} ${s.parents} ${DIMENSIONS[s.dimension]}`.toLowerCase();
    return words.every((w) => hay.includes(w) || (ALIASES[w] ?? []).some((a) => hay.includes(a)));
  });
  // Shorter names first: "Drone (RPV/UA)" before "Drone › Cargo".
  return matches.sort((a, b) => a.parents.length - b.parents.length || a.name.length - b.name.length).slice(0, limit);
}
