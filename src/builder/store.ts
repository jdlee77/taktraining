/** Drafts and settings, kept in this browser's storage. */
import { upgradeDraft, type Draft } from "./draft.ts";
import type { SpeedUnit } from "./units.ts";

const DRAFTS = "taktraining.builder.drafts";
const CURRENT = "taktraining.builder.current";
const SETTINGS = "taktraining.builder.settings";

export interface Settings {
  tileUrl: string;
  tileAttribution: string;
  unit: SpeedUnit | "auto";
  /** OSRM-compatible routing services for snapping to roads; empty means the public ones. */
  drivingUrl: string;
  walkingUrl: string;
}

export const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const DEFAULT_SETTINGS: Settings = {
  tileUrl: OSM_TILES,
  tileAttribution: "© OpenStreetMap contributors",
  unit: "auto",
  drivingUrl: "",
  walkingUrl: "",
};

function read<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadDrafts(): Record<string, Draft> {
  const all = read<Record<string, Draft>>(DRAFTS, {});
  for (const id of Object.keys(all)) all[id] = upgradeDraft(all[id]);
  return all;
}

/** Save a draft. Returns false if the browser's storage is full. */
export function saveDraft(d: Draft): boolean {
  const all = loadDrafts();
  all[d.id] = d;
  try {
    localStorage.setItem(DRAFTS, JSON.stringify(all));
    localStorage.setItem(CURRENT, d.id);
    return true;
  } catch {
    return false;
  }
}

export function deleteDraft(id: string): void {
  const all = loadDrafts();
  delete all[id];
  localStorage.setItem(DRAFTS, JSON.stringify(all));
}

export function currentDraftId(): string | null {
  return localStorage.getItem(CURRENT);
}

export function loadSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...read<Partial<Settings>>(SETTINGS, {}) };
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS, JSON.stringify(s));
}
