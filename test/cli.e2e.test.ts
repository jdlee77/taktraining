import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeCotPort, fakeTakApi, until } from "./support/fake-tak.ts";

function runCli(args: string[]) {
  const cli = spawn("npx", ["tsx", "src/cli.ts", ...args], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  cli.stdout.on("data", (d) => (out += d));
  cli.stderr.on("data", (d) => (out += d));
  return {
    reset: () => cli.stdin.write("reset\n"),
    exit: () => new Promise<number | null>((r) => cli.on("exit", r)),
    output: () => out,
  };
}
const linkedUid = (e: string) => /<link uid="[^"]+\.(\w+)"/.exec(e)![1];

describe("taktraining run (end to end)", () => {
  it("plays a Scenario into a TAK Server, then resets it", async () => {
    const tak = await fakeCotPort();
    const cli = runCli(["run", "scenarios/convoy-demo", "--server", `tcp://127.0.0.1:${tak.port}`, "--anchor", "27.95,-82.46"]);

    await until(() => tak.received().includes("RALLY POINT"), 15_000);
    cli.reset();
    const code = await cli.exit();
    tak.close();

    const events = tak.received().trim().split("\n");
    expect(code, cli.output()).toBe(0);
    expect(events.some((e) => e.includes('callsign="ALPHA-1"'))).toBe(true);
    expect(events.some((e) => e.includes("<marti>"))).toBe(false);
    const deletes = events.filter((e) => e.includes('type="t-x-d-d"'));
    expect(deletes.map(linkedUid).sort()).toEqual(["alpha", "rally"]);
    expect(cli.output()).toMatch(/reset: its items were removed/);
  }, 30_000);

  it("publishes into the Scenario's Data Sync and empties it on Reset", async () => {
    const tak = await fakeCotPort();
    const api = await fakeTakApi();
    const name = "TAKTrainingConvoyDemo";
    const cli = runCli([
      "run", "scenarios/convoy-demo", "--server", `tcp://127.0.0.1:${tak.port}`,
      "--anchor", "27.95,-82.46", "--data-sync", "--api", api.url,
      "--uid", "presenter-laptop", "--tokens", join(mkdtempSync(join(tmpdir(), "tt-")), "tokens.json"),
    ]);

    await until(() => (api.dataSyncs.get(name)?.size ?? 0) === 2, 15_000);
    expect([...api.dataSyncs.get(name)!].map((u) => u.split(".").pop()).sort()).toEqual(["alpha", "rally"]);
    cli.reset();
    const code = await cli.exit();
    tak.close();
    api.close();

    expect(code, cli.output()).toBe(0);
    expect(api.dataSyncs.get(name)!.size).toBe(0);
    const [identity, ...events] = tak.received().trim().split("\n");
    // The first message identifies the connection as the Data Sync's owner.
    expect(identity).toContain('uid="presenter-laptop"');
    expect(identity).toContain('endpoint="*:-1:stcp"');
    expect(identity).toContain('<dest uid="presenter-laptop"/>');
    for (const e of events) expect(e).toContain(`<marti><dest mission="${name}"/></marti>`);
    expect(api.dataSyncRoles.get(name)).toBe("MISSION_READONLY_SUBSCRIBER");
    expect(cli.output()).toContain(`Publishing into Data Sync "${name}"`);
  }, 30_000);
});

describe("taktraining clear (end to end)", () => {
  it("clears what a Run left behind when it was never reset", async () => {
    const tak = await fakeCotPort();
    const api = await fakeTakApi();
    const name = "TAKTrainingConvoyDemo";
    const tokens = join(mkdtempSync(join(tmpdir(), "tt-")), "tokens.json");
    const common = ["--server", `tcp://127.0.0.1:${tak.port}`, "--api", api.url, "--uid", "presenter-laptop", "--tokens", tokens];

    // A Run that dies without Reset (like an app closed mid-Run).
    const run = spawn("npx", ["tsx", "src/cli.ts", "run", "scenarios/convoy-demo", "--anchor", "27.95,-82.46", "--data-sync", ...common]);
    await until(() => (api.dataSyncs.get(name)?.size ?? 0) === 2, 15_000);
    run.kill("SIGKILL");
    await new Promise((r) => run.on("exit", r));

    const clear = runCli(["clear", "scenarios/convoy-demo", ...common]);
    const code = await clear.exit();
    tak.close();
    api.close();

    expect(code, clear.output()).toBe(0);
    expect(clear.output()).toContain(`Cleared 2 items from TAK Clients and the Data Sync "${name}"`);
    expect(api.dataSyncs.get(name)!.size).toBe(0);
  }, 40_000);
});

describe("taktraining delete (end to end)", () => {
  it("deletes a Data Sync with a Presenter-chosen name", async () => {
    const tak = await fakeCotPort();
    const api = await fakeTakApi();
    const tokens = join(mkdtempSync(join(tmpdir(), "tt-")), "tokens.json");
    const common = ["--server", `tcp://127.0.0.1:${tak.port}`, "--api", api.url, "--uid", "presenter-laptop", "--tokens", tokens];

    const spaced = runCli(["delete", "scenarios/convoy-demo", "--data-sync-name", "Range Day", ...common]);
    expect(await spaced.exit()).toBe(2);
    expect(spaced.output()).toContain("No spaces");

    const name = "RangeDayAlpha";
    const run = spawn("npx", ["tsx", "src/cli.ts", "run", "scenarios/convoy-demo", "--anchor", "27.95,-82.46", "--data-sync", "--data-sync-name", name, ...common]);
    await until(() => (api.dataSyncs.get(name)?.size ?? 0) === 2, 15_000);
    run.kill("SIGKILL");
    await new Promise((r) => run.on("exit", r));

    const del = runCli(["delete", "scenarios/convoy-demo", "--data-sync-name", name, ...common]);
    const code = await del.exit();
    tak.close();
    api.close();

    expect(code, del.output()).toBe(0);
    expect(del.output()).toContain(`Deleted the Data Sync "${name}" and removed 2 items from TAK Clients.`);
    expect(api.dataSyncs.has(name)).toBe(false);
  }, 40_000);
});
