import { describe, expect, it } from "vitest";
import { actorEnd, actorStateAt, distance, relativeTo, resolve } from "../src/geo.ts";
import type { Actor, PathEnd, PathPoint } from "../src/scenario.ts";

const anchor = { lat: 27.95, lon: -82.46 };
const actor = (points: PathPoint[], end: PathEnd = "hold", extra: Partial<Actor> = {}): Actor => ({
  id: "a",
  callsign: "A",
  type: "a-f-G",
  appear: 0,
  path: { speed: 10, points, end },
  ...extra,
});
const square = [{ east: 0, north: 0 }, { east: 100, north: 0 }, { east: 100, north: 100 }];
const near = (p: { lat: number; lon: number }, east: number, north: number) =>
  distance(p, resolve({ east, north }, anchor));

describe("positions and movement", () => {
  it("places relative positions the right distance from the Anchor, and back", () => {
    const p = resolve({ east: 300, north: 400 }, anchor);
    expect(distance(anchor, p)).toBeCloseTo(500, 0);
    const back = relativeTo(p, anchor);
    expect(back.east).toBeCloseTo(300, 3);
    expect(back.north).toBeCloseTo(400, 3);
  });

  it("moves an Actor along its Path at its speed", () => {
    const a = actor(square);
    const halfway = actorStateAt(a, 5, anchor);
    expect(near(halfway.position, 50, 0)).toBeLessThan(0.5);
    expect(halfway.course).toBeCloseTo(90, 0);
    expect(halfway.finished).toBe(false);

    const turned = actorStateAt(a, 15, anchor);
    expect(near(turned.position, 100, 50)).toBeLessThan(0.5);
    expect(turned.course).toBeCloseTo(0, 0);
  });

  it("stops at the last waypoint", () => {
    const end = actorStateAt(actor(square), 1000, anchor);
    expect(end.finished).toBe(true);
    expect(end.speed).toBe(0);
    expect(near(end.position, 100, 100)).toBeLessThan(0.5);
  });

  it("changes speed where a waypoint says so, and waits where told", () => {
    // 100 m at 10 m/s, wait 30 s, then 100 m at 2 m/s.
    const a = actor([{ east: 0, north: 0 }, { east: 100, north: 0, speed: 2, wait: 30 }, { east: 100, north: 100 }]);
    expect(near(actorStateAt(a, 10, anchor).position, 100, 0)).toBeLessThan(0.5);
    const waiting = actorStateAt(a, 25, anchor);
    expect(waiting.speed).toBe(0);
    expect(near(waiting.position, 100, 0)).toBeLessThan(0.5);
    expect(waiting.course).toBeCloseTo(90, 0); // still facing the way it came
    const slow = actorStateAt(a, 40 + 25, anchor);
    expect(slow.speed).toBe(2);
    expect(near(slow.position, 100, 50)).toBeLessThan(0.5);
    expect(actorEnd(a, anchor)).toBeCloseTo(10 + 30 + 50, 1);
  });

  it("appears at its appear time", () => {
    const a = actor(square, "hold", { appear: 60 });
    expect(actorStateAt(a, 59, anchor).visible).toBe(false);
    const st = actorStateAt(a, 65, anchor);
    expect(st.visible).toBe(true);
    expect(near(st.position, 50, 0)).toBeLessThan(0.5);
    expect(actorEnd(a, anchor)).toBeCloseTo(80, 1);
  });

  it("loops back to the start forever", () => {
    const a = actor(square, "loop"); // 100 + 100 + ~141 m
    const lap = 20 + Math.hypot(100, 100) / 10;
    expect(actorEnd(a, anchor)).toBeCloseTo(lap, 1);
    const st = actorStateAt(a, lap * 3 + 5, anchor);
    expect(st.finished).toBe(false);
    expect(near(st.position, 50, 0)).toBeLessThan(1);
  });

  it("reverses back along its Path to the start, then holds", () => {
    const a = actor(square, "reverse");
    expect(near(actorStateAt(a, 25, anchor).position, 100, 50)).toBeLessThan(0.5);
    const back = actorStateAt(a, 35, anchor);
    expect(near(back.position, 50, 0)).toBeLessThan(0.5);
    expect(back.course).toBeCloseTo(270, 0);
    const end = actorStateAt(a, 100, anchor);
    expect(end.finished).toBe(true);
    expect(near(end.position, 0, 0)).toBeLessThan(0.5);
  });

  it("keeps a one-point Path in place", () => {
    const st = actorStateAt(actor([{ east: 5, north: 5 }]), 30, anchor);
    expect(st.visible).toBe(true);
    expect(near(st.position, 5, 5)).toBeLessThan(0.5);
  });
});
