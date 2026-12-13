import { spawn } from "node:child_process";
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
    const name = "TAK Training - Convoy demo";
    const cli = runCli([
      "run", "scenarios/convoy-demo", "--server", `tcp://127.0.0.1:${tak.port}`,
      "--anchor", "27.95,-82.46", "--data-sync", "--api", api.url,
    ]);

    await until(() => (api.dataSyncs.get(name)?.size ?? 0) === 2, 15_000);
    expect([...api.dataSyncs.get(name)!].map((u) => u.split(".").pop()).sort()).toEqual(["alpha", "rally"]);
    cli.reset();
    const code = await cli.exit();
    tak.close();
    api.close();

    expect(code, cli.output()).toBe(0);
    expect(api.dataSyncs.get(name)!.size).toBe(0);
    const events = tak.received().trim().split("\n");
    for (const e of events) expect(e).toContain(`<marti><dest mission="${name}"/></marti>`);
    expect(cli.output()).toContain(`Publishing into Data Sync "${name}"`);
  }, 30_000);
});
