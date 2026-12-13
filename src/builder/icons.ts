/** Map and list icons for symbols, drawn with milsymbol (2525C) or as simple ATAK-style markers. */
import ms from "milsymbol";
import { affiliationOf, sidcFor } from "./symbols.ts";

export interface Icon {
  svg: string;
  width: number;
  height: number;
  /** Where the symbol's position is, in pixels from its top left. */
  anchor: { x: number; y: number };
}

const cache = new Map<string, Icon>();

export const AFFILIATION_COLORS: Record<string, string> = {
  f: "#80e0ff", a: "#80e0ff", h: "#ff8080", s: "#ff8080", j: "#ff8080", k: "#ff8080", n: "#aaffaa", u: "#ffff80", p: "#ffff80",
};

/** A colour for drawing an item's Path when it has no Side. */
export function colorForType(type: string): string {
  return AFFILIATION_COLORS[affiliationOf(type) ?? ""] ?? "#e8d15a";
}

export function iconFor(type: string, size = 26): Icon {
  const key = `${type}|${size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let icon: Icon;
  const sidc = sidcFor(type);
  const symbol = sidc ? new ms.Symbol(sidc, { size }) : undefined;
  if (symbol && symbol.isValid()) {
    const { width, height } = symbol.getSize();
    icon = { svg: symbol.asSVG(), width, height, anchor: symbol.getAnchor() };
  } else {
    // ATAK's own markers (and anything else): a pin-like diamond.
    const s = Math.round(size * 0.8);
    const fill = type.startsWith("b-m-p-w") ? "#4fa3e0" : type.startsWith("b-m-p-c") ? "#2f9e5a" : type.startsWith("b-m-p-s-p") ? "#d14fd1" : "#e8d15a";
    icon = {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 20 20"><path d="M10 1 19 10 10 19 1 10Z" fill="${fill}" stroke="#111" stroke-width="1.5"/></svg>`,
      width: s,
      height: s,
      anchor: { x: s / 2, y: s / 2 },
    };
  }
  cache.set(key, icon);
  return icon;
}

/** An <img> for lists and the symbol picker. */
export function iconImage(type: string, size = 26): HTMLImageElement {
  const icon = iconFor(type, size);
  const img = new Image(icon.width, icon.height);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon.svg)}`;
  img.alt = "";
  img.className = "symbol";
  return img;
}
