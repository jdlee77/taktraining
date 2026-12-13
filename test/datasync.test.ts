import { describe, expect, it } from "vitest";
import { DataSync, dataSyncNameFor, dataSyncNameProblem, martiSafe, MemoryTokens, type TakApi } from "../src/datasync.ts";
import { NodeTakApi } from "../src/node/tak-api.ts";
import { Run } from "../src/run.ts";
import { parseScenario } from "../src/scenario.ts";
import { fakeTakApi } from "./support/fake-tak.ts";

describe("Data Sync", () => {
  it("is created read-only for Participants, and changed with this device's owner token", async () => {
    const api = await fakeTakApi();
    const tokens = new MemoryTokens();
    const name = "TAKTrainingConvoyDemo";
    const ds = new DataSync(name, new NodeTakApi(api.url), "tablet-1", tokens);
    expect(await ds.ensure("demo")).toBe(true);
    expect(api.dataSyncRoles.get(name)).toBe("MISSION_READONLY_SUBSCRIBER");
    expect(tokens.get(name)).toBe("owner-token-1");
    expect(await ds.ensure("demo")).toBe(false);
    expect(api.log.filter((l) => l.startsWith("PUT"))).toHaveLength(1);
    expect(api.log[0]).toBe("GET /Marti/api/missions/TAKTrainingConvoyDemo");

    await ds.add(["a", "b"]);
    await ds.remove("a");
    expect([...api.dataSyncs.get(name)!]).toEqual(["b"]);
    api.close();
  });

  it("can't be changed without the owner token (as a Participant would find)", async () => {
    const api = await fakeTakApi();
    await new DataSync("X", new NodeTakApi(api.url), "tablet-1", new MemoryTokens()).ensure("d");
    const res = await new NodeTakApi(api.url).request("PUT", "/Marti/api/missions/X/contents", { uids: ["z"] });
    expect(res.status).toBe(403);
    api.close();
  });

  it("refuses to use a Data Sync another device created, with a clear way out", async () => {
    const api = await fakeTakApi();
    await new DataSync("X", new NodeTakApi(api.url), "laptop", new MemoryTokens()).ensure("d");
    const tablet = new DataSync("X", new NodeTakApi(api.url), "tablet-1", new MemoryTokens());
    await expect(tablet.ensure("d")).rejects.toThrow(/wasn't created by this device.*Delete that Data Sync/);
    api.close();
  });

  it("names no groups, so TAK Server uses the Presenter user's own", async () => {
    const api = await fakeTakApi();
    await new DataSync("X", new NodeTakApi(api.url), "t", new MemoryTokens()).ensure("d");
    expect(api.dataSyncGroups.get("X")).toEqual([]);
    expect(api.log).not.toContain("GET /Marti/api/groups/all");
    api.close();
  });

  it("is deleted with the owner token, which this device then forgets", async () => {
    const api = await fakeTakApi();
    const tokens = new MemoryTokens();
    const ds = new DataSync("TAKTrainingX", new NodeTakApi(api.url), "tablet-1", tokens);
    await ds.ensure("d");
    expect(ds.ownedHere).toBe(true);
    expect(await ds.delete()).toBe(true);
    expect(api.dataSyncs.has("TAKTrainingX")).toBe(false);
    expect(api.log.at(-1)).toBe("DELETE /Marti/api/missions/TAKTrainingX");
    expect(ds.ownedHere).toBe(false);
    expect(await ds.delete()).toBe(false); // already gone
    // Deleted, it can be created again under the same name.
    expect(await ds.ensure("d")).toBe(true);
    api.close();
  });

  it("can't be deleted by a device that didn't create it", async () => {
    const api = await fakeTakApi();
    await new DataSync("X", new NodeTakApi(api.url), "laptop", new MemoryTokens()).ensure("d");
    const tablet = new DataSync("X", new NodeTakApi(api.url), "tablet", new MemoryTokens());
    await expect(tablet.delete()).rejects.toThrow(/wasn't created by this device/);
    expect(api.dataSyncs.has("X")).toBe(true);
    api.close();
  });

  it("takes a Presenter's own name, as long as it has no spaces or odd characters", () => {
    expect(dataSyncNameProblem("RangeDayAlpha")).toBeNull();
    expect(dataSyncNameProblem("Range-Day_2.0")).toBeNull();
    expect(dataSyncNameProblem("")).toMatch(/Enter a name/);
    expect(dataSyncNameProblem("Range Day")).toMatch(/No spaces/);
    expect(dataSyncNameProblem("Range;Day")).toMatch(/letters, digits/);
    expect(dataSyncNameProblem("Rangé")).toMatch(/letters, digits/);
    expect(() => new DataSync("Range Day", new NodeTakApi("http://x"), "t", new MemoryTokens())).toThrow(/No spaces/);
  });

  it("is named in CamelCase without spaces", () => {
    const named = (name: string) => dataSyncNameFor(parseScenario(`name: "${name}"\nplacement: fixed`));
    expect(named("Convoy demo")).toBe("TAKTrainingConvoyDemo");
    expect(named("ISR: night ops (v2)")).toBe("TAKTrainingISRNightOpsV2");
    expect(named("Café réseau")).toBe("TAKTrainingCafeReseau");
  });

  it("keeps descriptions to what TAK Server accepts", () => {
    expect(martiSafe("Five seconds in, a rally point appears; at one\nminute it's \"marked\".")).toBe(
      "Five seconds in, a rally point appears at one minute its marked.",
    );
    expect(martiSafe("x".repeat(400))).toHaveLength(255);
  });

  it("passes on TAK Server's reason for refusing", async () => {
    const forbidden: TakApi = {
      request: async (method) =>
        method === "GET"
          ? { status: 404, body: "" }
          : { status: 403, body: JSON.stringify({ status: "FORBIDDEN", code: 10, message: ": Illegal attempt to create mission by unauthorized group" }) },
    };
    await expect(new DataSync("X", forbidden, "t", new MemoryTokens()).ensure("d")).rejects.toThrow(
      /HTTP 403: Illegal attempt to create mission by unauthorized group\).*missionCreateGroupsRegex/,
    );
  });

  it("routes a Run's messages, including deletes, only to the Data Sync", () => {
    const scenario = parseScenario(`
name: T
placement: fixed
timeline:
  - at: 0
    marker: { id: m, callsign: M, position: { lat: 1, lon: 2 } }
`);
    const sent: string[] = [];
    const run = new Run(scenario, (x) => sent.push(x), { dataSync: 'A "quoted" name' });
    run.advanceTo(0, new Date());
    run.reset(new Date());
    expect(sent).toHaveLength(2);
    for (const x of sent) expect(x).toContain('<marti><dest mission="A &quot;quoted&quot; name"/></marti>');
  });
});
