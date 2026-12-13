import { beforeEach, describe, expect, it } from "vitest";
import { listScenarios, libraryText, removeImported, saveToLibrary } from "../src/app/library.ts";
import { endTestRun, offerTestRun, pendingTestRun } from "../src/app/test-run.ts";
import { folderName, newDraft, toYaml } from "../src/builder/draft.ts";
import { resolve } from "../src/geo.ts";

/** The browser storage the console and the Build screen share on the tablet. */
function fakeStorage() {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  };
}

const home = { lat: 27.95, lon: -82.46 };
function draft(name: string) {
  const d = newDraft(name);
  d.actors.push({ id: "car", callsign: "CAR-1", type: "a-f-G-U-C", appear: 0, path: { speed: 10, end: "hold", points: [resolve({ east: 0, north: 0 }, home), resolve({ east: 500, north: 0 }, home)] } });
  return d;
}

describe("on the tablet", () => {
  beforeEach(fakeStorage);

  it("adds a Builder draft to the Presenter's library, and updates it", () => {
    const d = draft("Harbour patrol");
    const key = folderName(d);
    saveToLibrary(key, toYaml(d));
    expect(listScenarios().map((e) => e.scenario.name)).toEqual(["Convoy demo", "Harbour patrol"]);
    d.description = "Updated";
    saveToLibrary(key, toYaml(d));
    const entries = listScenarios().filter((e) => !e.builtIn);
    expect(entries).toHaveLength(1);
    expect(entries[0].scenario.description).toBe("Updated");
    expect(libraryText(key)).toContain("Harbour patrol");
    removeImported(key);
    expect(libraryText(key)).toBeUndefined();
  });

  it("refuses an invalid Scenario or a built-in name", () => {
    expect(() => saveToLibrary("broken", "name: x\nactors: [")).toThrow();
    expect(() => saveToLibrary("convoy-demo", toYaml(draft("Mine")))).toThrow(/built-in/);
    expect(listScenarios().filter((e) => !e.builtIn)).toEqual([]);
  });

  it("hands a draft to the console for a Test Run", () => {
    expect(pendingTestRun()).toBeUndefined();
    const d = draft("Night drill");
    d.placement = "relocatable";
    d.anchor = home;
    offerTestRun({ yaml: toYaml(d), draftId: d.id, designAnchor: d.anchor });
    const t = pendingTestRun()!;
    expect(t.scenario.name).toBe("Night drill");
    expect(t.scenario.placement).toBe("relocatable");
    expect(t.designAnchor).toEqual(home);
    expect(t.draftId).toBe(d.id);
    // A Test Run doesn't put the draft in the library.
    expect(listScenarios().filter((e) => !e.builtIn)).toEqual([]);
    endTestRun();
    expect(pendingTestRun()).toBeUndefined();
    localStorage.setItem("taktraining.test-run", "{not json");
    expect(pendingTestRun()).toBeUndefined();
  });
});
