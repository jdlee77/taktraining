import { describe, expect, it } from "vitest";
import { actorStateAt, distance, resolve } from "../src/geo.ts";
import type { Actor } from "../src/scenario.ts";

const anchor = { lat: 27.95, lon: -82.46 };
const actor: Actor = {
  id: "a",
  callsign: "A",
  type: "a-f-G",
  end: "hold",
  route: { speed: 10, waypoints: [{ east: 0, north: 0 }, { east: 100, north: 0 }, { east: 100, north: 100 }] },
};

describe("positions and movement", () => {
  it("places relative positions the right distance from the Anchor", () => {
    expect(distance(anchor, resolve({ east: 300, north: 400 }, anchor))).toBeCloseTo(500, 0);
  });

  it("moves an Actor along its route at its speed", () => {
    const halfway = actorStateAt(actor, 5, anchor);
    expect(distance(halfway.position, resolve({ east: 50, north: 0 }, anchor))).toBeLessThan(0.5);
    expect(halfway.course).toBeCloseTo(90, 0);
    expect(halfway.finished).toBe(false);

    const turned = actorStateAt(actor, 15, anchor);
    expect(distance(turned.position, resolve({ east: 100, north: 50 }, anchor))).toBeLessThan(0.5);
    expect(turned.course).toBeCloseTo(0, 0);
  });

  it("stops at the last waypoint", () => {
    const end = actorStateAt(actor, 1000, anchor);
    expect(end.finished).toBe(true);
    expect(end.speed).toBe(0);
    expect(distance(end.position, resolve({ east: 100, north: 100 }, anchor))).toBeLessThan(0.5);
  });
});
