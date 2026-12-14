import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { fallbackType, iconAt, ICONS, iconsetPath, iconsetXml, iconsetZip, ICONSET_UID, searchIcons } from "../src/iconset.ts";
import { findSymbol } from "../src/builder/symbols.ts";

describe("the TAK Training iconset", () => {
  it("has unique file names, as ATAK matches icons by file name alone", () => {
    const names = ICONS.map((i) => i.id.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    for (const i of ICONS) expect(i.id).toMatch(/^[a-z0-9-]+$/);
  });

  it("gives every icon a fallback 2525C symbol TAK Clients without the iconset can draw", () => {
    for (const i of ICONS) {
      for (const aff of ["f", "h", "n", "u"]) expect(findSymbol(fallbackType(i, aff)), `${i.id} as ${aff}`).toBeDefined();
    }
    expect(fallbackType(ICONS.find((i) => i.id === "engine")!, "h")).toBe("a-h-G-E-V-U");
    // Places keep their own affiliation.
    expect(fallbackType(ICONS.find((i) => i.id === "icp")!, "h")).toBe("a-f-G-I");
  });

  it("finds icons by their path and by everyday words", () => {
    const engine = ICONS.find((i) => i.id === "engine")!;
    expect(iconsetPath(engine)).toBe(`${ICONSET_UID}/Fire/engine.png`);
    expect(iconAt(iconsetPath(engine))).toBe(engine);
    expect(iconAt("someone-else/Fire/engine.png")).toBeUndefined();
    expect(searchIcons("command post").map((i) => i.id)).toEqual(["icp"]);
    expect(searchIcons("helicopter").map((i) => i.id)).toContain("helicopter");
    expect(searchIcons("hydrant").map((i) => i.id)).toEqual(["water-source"]);
  });

  it("writes iconset.xml the way ATAK's parser reads it", () => {
    const xml = iconsetXml();
    expect(xml).toContain(`uid="${ICONSET_UID}"`);
    expect(xml).toMatch(/skipResize="false"/);
    expect(xml).toMatch(/defaultFriendly="engine\.png"/);
    expect(xml.match(/<icon /g)).toHaveLength(ICONS.length);
    // Groups come from the folders, not the XML.
    expect(xml).not.toContain("groupName");
  });

  it("zips iconset.xml at the root and each icon in its group's folder", async () => {
    const zip = unzipSync(await iconsetZip(async () => new Uint8Array([1, 2, 3])));
    expect(strFromU8(zip["iconset.xml"])).toBe(iconsetXml());
    expect(Object.keys(zip)).toContain("Fire/engine.png");
    expect(Object.keys(zip)).toContain("Incident/icp.png");
    expect(Object.keys(zip)).toHaveLength(ICONS.length + 1);
  });

  it("draws every icon as a 64-unit SVG", () => {
    for (const i of ICONS) expect(i.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="64" height="64" viewBox="0 0 64 64">.*<\/svg>$/s);
  });
});
