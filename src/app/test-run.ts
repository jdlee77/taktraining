/**
 * Handing a draft from the Builder to the console for a Test Run, on the tablet. Both
 * pages are served from the app, so they share this storage.
 */
import { parseScenario, type LatLon, type Scenario } from "../scenario.ts";

const KEY = "taktraining.test-run";

export interface TestRun {
  /** The draft as scenario.yaml. */
  yaml: string;
  /** The Builder draft it came from, to go back to. */
  draftId: string;
  /** Where a relocatable draft was designed: the first Anchor offered. */
  designAnchor?: LatLon;
}

export function offerTestRun(t: TestRun): void {
  localStorage.setItem(KEY, JSON.stringify(t));
}

/** The draft waiting for a Test Run, parsed, or undefined if there isn't a usable one. */
export function pendingTestRun(): (TestRun & { scenario: Scenario }) | undefined {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "null") as TestRun | null;
    if (!t || typeof t.yaml !== "string") return undefined;
    return { ...t, scenario: parseScenario(t.yaml, "test-run") };
  } catch {
    return undefined;
  }
}

export function endTestRun(): void {
  localStorage.removeItem(KEY);
}

/**
 * A Test Run publishes into its own Data Sync, so trying out a draft doesn't touch the
 * one Participants use for the finished Scenario.
 */
export const testDataSyncSuffix = "Test";
