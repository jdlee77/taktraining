import { describe, expect, it } from "vitest";
import { DataSync, dataSyncNameFor, dataSyncNameProblem, listDataSyncs, martiSafe, MemoryTokens, type TakApi } from "../src/datasync.ts";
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
    expect(await ds.ensure("demo")).toBe("created");
    expect(api.dataSyncRoles.get(name)).toBe("MISSION_READONLY_SUBSCRIBER");
    expect(tokens.get(name)).toBe("owner-token-1");
    expect(await ds.ensure("demo")).toBe("existing");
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
    await expect(tablet.ensure("d")).rejects.toThrow(/wasn't created by this device \(it was created by laptop\).*Change the Data Sync name, or delete it/);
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
    expect(await ds.ensure("d")).toBe("created");
    api.close();
  });

  it("keeps the owner token when TAK Server answers a create with 500 but sends the token", async () => {
    const api = await fakeTakApi([], { createFailure: "500-with-token" });
    const tokens = new MemoryTokens();
    const ds = new DataSync("TAKTrainingWildfire", new NodeTakApi(api.url), "tablet-1", tokens);
    expect(await ds.ensure("d")).toBe("created");
    expect(tokens.get("TAKTrainingWildfire")).toBe("owner-token-1");
    await ds.add(["a"]);
    expect([...api.dataSyncs.get("TAKTrainingWildfire")!]).toEqual(["a"]);
    api.close();
  });

  it("gets its owner token back when a create failed after the Data Sync was made", async () => {
    const api = await fakeTakApi([], { createFailure: "500-after-subscribe" });
    const tokens = new MemoryTokens();
    const ds = new DataSync("TAKTrainingWildfire", new NodeTakApi(api.url), "tablet-1", tokens);
    expect(await ds.ensure("d")).toBe("created");
    expect(tokens.get("TAKTrainingWildfire")).toBe("owner-token-1");
    expect(api.log).toContain("GET /Marti/api/missions/TAKTrainingWildfire/subscription");
    api.close();
  });

  it("gets its owner token back on the next Start, if this device lost it (the reported case)", async () => {
    const api = await fakeTakApi();
    await new DataSync("TAKTrainingWildfire", new NodeTakApi(api.url), "tablet-1", new MemoryTokens()).ensure("d");
    // Same tablet, but the token was never saved (or the app's storage was cleared).
    const tokens = new MemoryTokens();
    const ds = new DataSync("TAKTrainingWildfire", new NodeTakApi(api.url), "tablet-1", tokens);
    expect(await ds.ensure("d")).toBe("reclaimed");
    expect(ds.ownedHere).toBe(true);
    await ds.add(["a"]);
    // Only reads: nothing was created or subscribed to.
    expect(api.log.filter((l) => l.startsWith("PUT"))).toEqual(["PUT /Marti/api/missions/TAKTrainingWildfire", "PUT /Marti/api/missions/TAKTrainingWildfire/contents"]);
    api.close();
  });

  it("explains when a failed create left a Data Sync it can't take back", async () => {
    const api = await fakeTakApi([], { createFailure: "500-before-subscribe" });
    const ds = new DataSync("TAKTrainingWildfire", new NodeTakApi(api.url), "tablet-1", new MemoryTokens());
    await expect(ds.ensure("d")).rejects.toThrow(/Couldn't create the Data Sync "TAKTrainingWildfire" \(HTTP 500: exception in createMission\)\. The TAK Server's own log/);
    await expect(ds.ensure("d")).rejects.toThrow(/couldn't get its owner token back.*Change the Data Sync name, or delete it/);
    // It can still be deleted on purpose, and then created again.
    expect(await ds.delete({ notOwned: true })).toBe(true);
    api.close();
  });

  it("lists the TAK Server's Data Syncs, newest first", async () => {
    const api = await fakeTakApi();
    await new DataSync("Older", new NodeTakApi(api.url), "laptop", new MemoryTokens()).ensure("d");
    const ds = new DataSync("Newer", new NodeTakApi(api.url), "tablet-1", new MemoryTokens());
    await ds.ensure("d");
    await ds.add(["a", "b"]);
    const list = await listDataSyncs(new NodeTakApi(api.url));
    expect(list.map((d) => [d.name, d.creatorUid, d.items])).toEqual([["Newer", "tablet-1", 2], ["Older", "laptop", 0]]);
    expect(list[0].created).toBe(Date.UTC(2026, 0, 2));
    api.close();
  });

  it("saves an archive of a Data Sync, whoever created it", async () => {
    const api = await fakeTakApi();
    const laptop = new DataSync("X", new NodeTakApi(api.url), "laptop", new MemoryTokens());
    await laptop.ensure("d");
    await laptop.add(["a"]);
    const bytes = await new DataSync("X", new NodeTakApi(api.url), "tablet", new MemoryTokens()).archive();
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    await expect(new DataSync("Gone", new NodeTakApi(api.url), "tablet", new MemoryTokens()).archive()).rejects.toThrow(/isn't on the TAK Server/);
    api.close();
  });

  it("deletes another device's Data Sync only when asked to, and as far as TAK Server allows", async () => {
    const strict = await fakeTakApi([], { deleteRequiresOwner: true });
    await new DataSync("X", new NodeTakApi(strict.url), "laptop", new MemoryTokens()).ensure("d");
    await expect(new DataSync("X", new NodeTakApi(strict.url), "tablet", new MemoryTokens()).delete({ notOwned: true })).rejects.toThrow(
      /HTTP 403: Only mission owner or admin can delete a mission/,
    );
    strict.close();
    const open = await fakeTakApi();
    await new DataSync("X", new NodeTakApi(open.url), "laptop", new MemoryTokens()).ensure("d");
    expect(await new DataSync("X", new NodeTakApi(open.url), "tablet", new MemoryTokens()).delete({ notOwned: true })).toBe(true);
    expect(open.dataSyncs.has("X")).toBe(false);
    open.close();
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
