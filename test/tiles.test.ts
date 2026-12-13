import { describe, expect, it } from "vitest";
import { OSM_TILES, sampleTile, TILE_SERVICES, tilesRefused, tileUrlProblem } from "../src/tiles.ts";

describe("map tiles", () => {
  it("checks tile URLs, in any order of {z}, {x} and {y}", () => {
    for (const s of TILE_SERVICES) expect(tileUrlProblem(s.url)).toBeNull();
    expect(tileUrlProblem("https://server.example/tile/{z}/{y}/{x}")).toBeNull();
    expect(tileUrlProblem("https://server.example/tile/{z}/{x}.png")).toMatch(/no \{y\}/);
    expect(tileUrlProblem("tiles/{z}/{x}/{y}.png")).toMatch(/https/);
  });

  it("makes a sample tile address", () => {
    expect(sampleTile(OSM_TILES)).toBe("https://tile.openstreetmap.org/2/1/1.png");
    expect(sampleTile(TILE_SERVICES[1].url)).toBe("https://a.basemaps.cartocdn.com/rastertiles/voyager/2/1/1.png");
  });

  it("knows when a tile service refuses the page", async () => {
    const answer = (status: number) => (async () => new Response("", { status })) as unknown as typeof fetch;
    expect(await tilesRefused(OSM_TILES, answer(403))).toBe(true);
    expect(await tilesRefused(OSM_TILES, answer(200))).toBe(false);
    expect(await tilesRefused(OSM_TILES, answer(500))).toBe(false);
    // Offline isn't a refusal: the map just has no tiles until it's back.
    expect(await tilesRefused(OSM_TILES, (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch)).toBe(false);
  });
});
