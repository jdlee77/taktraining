import { describe, expect, it } from "vitest";
import { clearDataSync, deleteDataSync } from "../src/clear.ts";
import { DataSync, MemoryTokens, type TakApi } from "../src/datasync.ts";
import { NodeTakApi } from "../src/node/tak-api.ts";
import { fakeTakApi } from "./support/fake-tak.ts";

const linked = (x: string) => /<link uid="([^"]+)"/.exec(x)?.[1];

describe("Clear", () => {
  it("removes every item from TAK Clients and the Data Sync", async () => {
    const api = await fakeTakApi();
    const ds = new DataSync("TAKTrainingX", new NodeTakApi(api.url), "tablet-1", new MemoryTokens());
    await ds.ensure("d");
    await ds.add(["left.over.1", "left.over.2"]);

    const sent: string[] = [];
    const { cleared, failed } = await clearDataSync(ds, (x) => sent.push(x));

    expect(failed).toEqual([]);
    expect(cleared.map((i) => i.uid)).toEqual(["left.over.1", "left.over.2"]);
    expect(api.dataSyncs.get("TAKTrainingX")!.size).toBe(0);

    // Identity first, then deletes to the Data Sync's subscribers, then to everyone in the groups.
    expect(sent[0]).toContain('uid="tablet-1"');
    const deletes = sent.slice(1);
    expect(deletes.map(linked)).toEqual(["left.over.1", "left.over.2", "left.over.1", "left.over.2"]);
    expect(deletes.slice(0, 2).every((x) => x.includes('<dest mission="TAKTrainingX"/>'))).toBe(true);
    expect(deletes.slice(2).some((x) => x.includes("<marti>"))).toBe(false);
    expect(new Set(deletes.map((x) => /<event[^>]* uid="([^"]+)"/.exec(x)![1])).size).toBe(4); // unique delete uids
    api.close();
  });

  it("Delete clears the Data Sync off TAK Clients, then deletes it from the TAK Server", async () => {
    const api = await fakeTakApi();
    const ds = new DataSync("TAKTrainingX", new NodeTakApi(api.url), "tablet-1", new MemoryTokens());
    await ds.ensure("d");
    await ds.add(["left.over.1"]);

    const sent: string[] = [];
    const result = await deleteDataSync(ds, (x) => sent.push(x));

    expect(result.deleted).toBe(true);
    expect(result.cleared.map((i) => i.uid)).toEqual(["left.over.1"]);
    expect(api.dataSyncs.has("TAKTrainingX")).toBe(false);
    expect(sent.slice(1).map(linked)).toEqual(["left.over.1", "left.over.1"]);
    const deleteAt = api.log.findIndex((l) => l === "DELETE /Marti/api/missions/TAKTrainingX");
    expect(deleteAt).toBeGreaterThan(api.log.findIndex((l) => l.includes("/contents")));
    api.close();
  });

  it("Delete takes back a Data Sync this tablet created but lost the token for, and clears it too", async () => {
    const api = await fakeTakApi();
    const first = new DataSync("TAKTrainingX", new NodeTakApi(api.url), "tablet-1", new MemoryTokens());
    await first.ensure("d");
    await first.add(["left.over.1"]);
    const ds = new DataSync("TAKTrainingX", new NodeTakApi(api.url), "tablet-1", new MemoryTokens());
    const result = await deleteDataSync(ds, () => {});
    expect(result).toMatchObject({ deleted: true, failed: [] });
    expect(result.cleared.map((i) => i.uid)).toEqual(["left.over.1"]);
    api.close();
  });

  it("does nothing if the Data Sync doesn't exist", async () => {
    const api = await fakeTakApi();
    const sent: string[] = [];
    const ds = new DataSync("Nope", new NodeTakApi(api.url), "t", new MemoryTokens());
    expect(await clearDataSync(ds, (x) => sent.push(x))).toEqual({ cleared: [], failed: [] });
    expect(sent).toHaveLength(1); // just the identity
    api.close();
  });

  it("reports items it couldn't remove, and doesn't tell everyone to delete those", async () => {
    const listing = JSON.stringify({ data: [{ uids: [{ data: "a" }, { data: "b", details: { type: "b-m-p-s-m" } }] }] });
    const api: TakApi = {
      request: async (method, path) =>
        method === "GET"
          ? { status: 200, body: listing }
          : path.includes("uid=a")
            ? { status: 403, body: JSON.stringify({ message: ": Forbidden" }) }
            : { status: 200, body: "" },
    };
    const sent: string[] = [];
    const result = await clearDataSync(new DataSync("X", api, "t", new MemoryTokens()), (x) => sent.push(x));
    expect(result.cleared.map((i) => i.uid)).toEqual(["b"]);
    expect(result.failed[0].item.uid).toBe("a");
    expect(result.failed[0].reason).toMatch(/HTTP 403: Forbidden/);
    expect(sent.slice(3).map(linked)).toEqual(["b"]);
    expect(sent.find((x) => linked(x) === "a")).toContain('type="a-u-G"'); // unknown type falls back
  });
});
