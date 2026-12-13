/** The Scenario library on the tablet: the built-in Scenarios plus any imported as zip files. */
import { unzipSync, strFromU8 } from "fflate";
import { parseScenario, type Scenario } from "../scenario.ts";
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
  const files = unzipSync(bytes);
  const yamlPath = Object.keys(files).find((p) => /(^|\/)scenario\.ya?ml$/.test(p) && !p.startsWith("__MACOSX"));
  if (!yamlPath) throw new Error(`${fileName} has no scenario.yaml in it`);
  const text = strFromU8(files[yamlPath]);
  const scenario = parseScenario(text, fileName);
  const key = (yamlPath.includes("/") ? yamlPath.split("/").at(-2)! : fileName.replace(/\.zip$/i, ""))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-");
  const all = imported();
  all[key] = text;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  return { key, scenario, builtIn: false };
}

export function removeImported(key: string): void {
  const all = imported();
  delete all[key];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}
