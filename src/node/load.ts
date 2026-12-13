import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseScenario, type Scenario } from "../scenario.ts";

/** Load a Scenario from its folder (which holds scenario.yaml). */
export async function loadScenario(folder: string): Promise<Scenario> {
  const file = join(folder, "scenario.yaml");
  return parseScenario(await readFile(file, "utf8"), file);
}
