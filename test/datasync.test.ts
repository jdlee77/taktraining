import { describe, expect, it } from "vitest";
import { DataSync, MemoryTokens, type TakApi } from "../src/datasync.ts";
import { NodeTakApi } from "../src/node/tak-api.ts";
import { Run } from "../src/run.ts";
import { parseScenario } from "../src/scenario.ts";
import { fakeTakApi } from "./support/fake-tak.ts";

describe("Data Sync", () => {
  it("is created read-only for Participants, and changed with this device's owner token", async () => {
    const api = await fakeTakApi();
    const tokens = new MemoryTokens();
    const name = "TAK Training - Convoy demo";
    const ds = new DataSync(name, new NodeTakApi(api.url), "tablet-1", tokens);
    expect(await ds.ensure("demo")).toBe(true);
    expect(api.dataSyncRoles.get(name)).toBe("MISSION_READONLY_SUBSCRIBER");
    expect(tokens.get(name)).toBe("owner-token-1");
    expect(await ds.ensure("demo")).toBe(false);
    expect(api.log.filter((l) => l.startsWith("PUT"))).toHaveLength(1);
    expect(api.log[0]).toBe("GET /Marti/api/missions/TAK%20Training%20-%20Convoy%20demo");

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

  it("is created in the platform user's groups, so Participants in those groups see it", async () => {
    const api = await fakeTakApi([
      { name: "Blue", direction: "IN" },
      { name: "Blue", direction: "OUT" },
      { name: "Demo Audience", direction: "OUT" },
      { name: "Receive Only", direction: "IN" },
    ]);
    await new DataSync("X", new NodeTakApi(api.url), "t", new MemoryTokens()).ensure("d");
    expect(api.dataSyncGroups.get("X")).toEqual(["Blue", "Demo Audience"]);
    api.close();
  });

  it("explains permission failures", async () => {
    const forbidden: TakApi = { request: async () => ({ status: 403, body: "" }) };
    await expect(new DataSync("X", forbidden, "t", new MemoryTokens()).ensure("d")).rejects.toThrow(
      /HTTP 403.*certificate isn't allowed/,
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
