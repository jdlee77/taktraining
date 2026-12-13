import { describe, expect, it } from "vitest";
import { DataSync, type TakApi } from "../src/datasync.ts";
import { NodeTakApi } from "../src/node/tak-api.ts";
import { Run } from "../src/run.ts";
import { parseScenario } from "../src/scenario.ts";
import { fakeTakApi } from "./support/fake-tak.ts";

describe("Data Sync", () => {
  it("is created only if it doesn't exist", async () => {
    const api = await fakeTakApi();
    const ds = new DataSync("TAK Training - Convoy demo", new NodeTakApi(api.url), "taktraining");
    expect(await ds.ensure("demo")).toBe(true);
    expect(await ds.ensure("demo")).toBe(false);
    expect(api.log.filter((l) => l.startsWith("PUT"))).toHaveLength(1);
    expect(api.dataSyncGroups.get("TAK Training - Convoy demo")).toEqual([]); // no groups readable: server default
    expect(api.log[0]).toBe("GET /Marti/api/missions/TAK%20Training%20-%20Convoy%20demo");

    await ds.add(["a", "b"]);
    await ds.remove("a");
    expect([...api.dataSyncs.get("TAK Training - Convoy demo")!]).toEqual(["b"]);
    api.close();
  });

  it("is created in the platform user's groups, so Participants in those groups see it", async () => {
    const api = await fakeTakApi([
      { name: "Blue", direction: "IN" },
      { name: "Blue", direction: "OUT" },
      { name: "Demo Audience", direction: "OUT" },
      { name: "Receive Only", direction: "IN" },
    ]);
    await new DataSync("X", new NodeTakApi(api.url), "taktraining").ensure("d");
    expect(api.dataSyncGroups.get("X")).toEqual(["Blue", "Demo Audience"]);
    api.close();
  });

  it("explains permission failures", async () => {
    const forbidden: TakApi = { request: async () => ({ status: 403, body: "" }) };
    await expect(new DataSync("X", forbidden, "t").ensure("d")).rejects.toThrow(/HTTP 403.*certificate isn't allowed/);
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
