import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scenarioDuration } from "../src/geo.ts";
import { RunPlayer } from "../src/run.ts";
import { parseScenario } from "../src/scenario.ts";

const scenario = parseScenario(`
name: Clock test
placement: relocatable
actors:
  - id: walker
    callsign: WALKER
    type: a-f-G
    route: { speed: 1, waypoints: [{ east: 0, north: 0 }, { east: 1000, north: 0 }] }
timeline:
  - at: "+00:30"
    marker: { id: early, callsign: EARLY, position: { east: 0, north: 10 } }
  - at: "+02:00"
    marker: { id: late, callsign: LATE, position: { east: 0, north: 20 } }
cues:
  - { name: Two minutes, at: "+02:00" }
  - { name: Five minutes, at: "+05:00" }
`);
const anchor = { lat: 0, lon: 0 };

function setup() {
  const sent: string[] = [];
  const player = new RunPlayer(scenario, (x) => sent.push(x), { anchor });
  const has = (callsign: string) => sent.some((x) => x.includes(`callsign="${callsign}"`));
  const lastWalkerSpeed = () => Number(/speed="([\d.]+)"/.exec(sent.filter((x) => x.includes("WALKER")).at(-1)!)![1]);
  return { sent, player, has, lastWalkerSpeed };
}

describe("RunPlayer clock", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-13T12:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  it("pauses: Run Time stops, Actors keep reporting at speed 0", async () => {
    const { player, sent, lastWalkerSpeed } = setup();
    await player.start();
    vi.advanceTimersByTime(10_000);
    player.pause();
    expect(player.paused).toBe(true);
    expect(player.elapsed).toBeCloseTo(10);

    const before = sent.length;
    vi.advanceTimersByTime(60_000);
    expect(player.elapsed).toBeCloseTo(10);
    expect(sent.length).toBeGreaterThan(before); // still reporting, so TAK Clients don't grey them out
    expect(lastWalkerSpeed()).toBe(0);

    player.resume();
    vi.advanceTimersByTime(5_000);
    expect(player.elapsed).toBeCloseTo(15);
    expect(lastWalkerSpeed()).toBe(1);
  });

  it("speeds up Run Time without jumping it", async () => {
    const { player, has } = setup();
    await player.start();
    vi.advanceTimersByTime(10_000);
    player.setSpeed(10);
    expect(player.elapsed).toBeCloseTo(10);
    vi.advanceTimersByTime(3_000);
    expect(player.elapsed).toBeCloseTo(40);
    expect(has("EARLY")).toBe(true);
    expect(() => player.setSpeed(3 as never)).toThrow(/speed must be one of/);
  });

  it("jumps forward to a Cue, applying the Lasting Events it skipped", async () => {
    const { player, has, sent } = setup();
    await player.start();
    player.jumpTo("two minutes");
    expect(player.elapsed).toBeCloseTo(120);
    expect(has("EARLY")).toBe(true);
    expect(has("LATE")).toBe(true);
    // The Actor is where it would be after two minutes, not where it was.
    const lat = sent.filter((x) => x.includes("WALKER")).at(-1)!;
    expect(lat).toMatch(/lon="0\.0010[78]/);
    expect(player.upcomingCues.map((c) => c.name)).toEqual(["Five minutes"]);
  });

  it("only jumps forward, and stays paused if it was", async () => {
    const { player } = setup();
    await player.start();
    player.pause();
    player.jumpTo("Two minutes");
    vi.advanceTimersByTime(10_000);
    expect(player.elapsed).toBeCloseTo(120);
    expect(player.paused).toBe(true);
    expect(() => player.jumpTo("Two minutes")).toThrow(/already passed/);
    expect(() => player.jumpTo("Nope")).toThrow(/no Cue named/);
  });

  it("knows how long a Scenario runs", () => {
    // Walker needs 1000 s; the last Cue is at 300 s.
    expect(scenarioDuration(scenario)).toBeCloseTo(1000, 0);
  });
});

describe("Cues in Scenario files", () => {
  it("must have unique names", () => {
    expect(() =>
      parseScenario(`
name: X
placement: fixed
cues:
  - { name: Go, at: 1 }
  - { name: go, at: 2 }
`),
    ).toThrow(/duplicate Cue names: go/);
  });
});
