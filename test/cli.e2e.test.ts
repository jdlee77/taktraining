import { spawn } from "node:child_process";
import net from "node:net";
import { describe, expect, it } from "vitest";

/** Stands in for a TAK Server: accepts one client and records what it sends. */
function fakeTakServer() {
  let received = "";
  const server = net.createServer((socket) => socket.on("data", (d) => (received += d)));
  return new Promise<{ port: number; received: () => string; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: (server.address() as net.AddressInfo).port,
        received: () => received,
        close: () => server.close(),
      }),
    ),
  );
}

describe("taktraining run (end to end)", () => {
  it("plays a Scenario into a TAK Server, then resets it", async () => {
    const tak = await fakeTakServer();
    const cli = spawn(
      "npx",
      ["tsx", "src/cli.ts", "run", "scenarios/convoy-demo", "--server", `tcp://127.0.0.1:${tak.port}`, "--anchor", "27.95,-82.46"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "";
    cli.stdout.on("data", (d) => (out += d));
    cli.stderr.on("data", (d) => (out += d));

    await until(() => tak.received().includes("RALLY POINT"), 15_000);
    cli.stdin.write("reset\n");
    const code = await new Promise((r) => cli.on("exit", r));
    tak.close();

    const events = tak.received().trim().split("\n");
    expect(code, out).toBe(0);
    expect(events.some((e) => e.includes('callsign="ALPHA-1"'))).toBe(true);
    const deletes = events.filter((e) => e.includes('type="t-x-d-d"'));
    expect(deletes.map((d) => /<link uid="[^"]+\.(\w+)"/.exec(d)![1]).sort()).toEqual(["alpha", "rally"]);
    expect(out).toMatch(/reset: its items were removed/);
  }, 30_000);
});

async function until(check: () => boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}
