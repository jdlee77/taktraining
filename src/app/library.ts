/** The Scenario library on the tablet: the built-in Scenarios plus any imported as zip files. */
import { parseScenario, type Scenario } from "../scenario.ts";
import { readScenarioZip } from "../zip.ts";
import convoyDemo from "../../scenarios/convoy-demo/scenario.yaml";

export interface LibraryEntry {
  key: string;
  scenario: Scenario;
  builtIn: boolean;
}

const STORAGE_KEY = "taktraining.imported";
const builtIn: Record<string, string> = { "convoy-demo": convoyDemo };

function imported(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function listScenarios(): LibraryEntry[] {
  const entries: LibraryEntry[] = [];
  for (const [key, text] of Object.entries(builtIn)) entries.push({ key, scenario: parseScenario(text, key), builtIn: true });
  for (const [key, text] of Object.entries(imported())) {
    try {
      entries.push({ key, scenario: parseScenario(text, key), builtIn: false });
    } catch {
      // A Scenario that no longer validates is skipped rather than breaking the library.
    }
  }
  return entries;
}

/** Import a Scenario shared as a zip of its folder. Throws a readable error if it isn't valid. */
export function importZip(fileName: string, bytes: Uint8Array): LibraryEntry {
  const { key, text, scenario } = readScenarioZip(fileName, bytes);
  const all = imported();
  all[key] = text;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  return { key, scenario, builtIn: false };
}

/**
 * Add a Scenario to the library, or replace the one with the same key. Used by the
 * Builder inside the app ("Add to library"). Throws if the Scenario isn't valid.
 */
export function saveToLibrary(key: string, yamlText: string): LibraryEntry {
  if (builtIn[key]) throw new Error(`"${key}" is the name of a built-in Scenario: rename yours.`);
  const scenario = parseScenario(yamlText, key);
  const all = imported();
  all[key] = yamlText;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  return { key, scenario, builtIn: false };
}

/** The Scenario's text if the library has one under `key`. */
export function libraryText(key: string): string | undefined {
  return imported()[key] ?? builtIn[key];
}

export function removeImported(key: string): void {
  const all = imported();
  delete all[key];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}
