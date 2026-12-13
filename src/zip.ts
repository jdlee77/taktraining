/** Scenarios travel as a zip of their folder: <name>/scenario.yaml. */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { parseScenario, type Scenario } from "./scenario.ts";

export interface ScenarioZip {
  /** The folder name, used as the Scenario's key in a library. */
  key: string;
  text: string;
  scenario: Scenario;
}

/** Read a Scenario zip. Throws a readable error if it isn't valid. */
export function readScenarioZip(fileName: string, bytes: Uint8Array): ScenarioZip {
  let files;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error(`${fileName} isn't a zip file.`);
  }
  const yamlPath = Object.keys(files).find((p) => /(^|\/)scenario\.ya?ml$/.test(p) && !p.startsWith("__MACOSX"));
  if (!yamlPath) throw new Error(`${fileName} has no scenario.yaml in it.`);
  const text = strFromU8(files[yamlPath]);
  const scenario = parseScenario(text, fileName);
  const key = (yamlPath.includes("/") ? yamlPath.split("/").at(-2)! : fileName.replace(/\.zip$/i, ""))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-");
  return { key, text, scenario };
}

export function writeScenarioZip(folder: string, yamlText: string): Uint8Array {
  return zipSync({ [`${folder}/scenario.yaml`]: strToU8(yamlText) });
}
