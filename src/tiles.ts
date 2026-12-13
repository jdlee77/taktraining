/**
 * Background maps for the Builder and the Presenter console. OpenStreetMap's own tile
 * servers refuse some pages (for example the Builder opened as a file, which sends no
 * Referer), so each page checks and falls back to another free map when that happens.
 */

export interface TileService {
  id: string;
  name: string;
  url: string;
  attribution: string;
  /** The deepest zoom the service draws; Leaflet enlarges tiles beyond it. */
  maxNativeZoom: number;
  subdomains?: string;
}

export const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export const TILE_SERVICES: TileService[] = [
  { id: "osm", name: "OpenStreetMap", url: OSM_TILES, attribution: "© OpenStreetMap contributors", maxNativeZoom: 19 },
  {
    id: "carto",
    name: "Streets (CARTO)",
    url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    attribution: "© OpenStreetMap contributors © CARTO",
    maxNativeZoom: 20,
    subdomains: "abcd",
  },
  {
    id: "imagery",
    name: "Satellite (Esri World Imagery)",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Imagery © Esri, Maxar, Earthstar Geographics and the GIS User Community",
    maxNativeZoom: 19,
  },
];

/** The map to use when OpenStreetMap refuses this page. */
export const FALLBACK_TILES = TILE_SERVICES[1];

export const serviceForUrl = (url: string) => TILE_SERVICES.find((s) => s.url === url);

/** Why `url` can't be used as an XYZ tile URL, or null if it can. */
export function tileUrlProblem(url: string): string | null {
  if (!/^https?:\/\/\S+$/.test(url)) return "A tile URL is a web address starting with https://.";
  for (const part of ["{z}", "{x}", "{y}"]) {
    if (!url.includes(part)) return `A tile URL needs {z}, {x} and {y} (this one has no ${part}).`;
  }
  return null;
}

/** One tile's address, to try the service with. */
export function sampleTile(url: string): string {
  return url.replace("{s}", "a").replace("{z}", "2").replace("{x}", "1").replace("{y}", "1").replace("{r}", "");
}

/**
 * Whether the tile service refuses this page (OpenStreetMap answers 403 with an
 * "Access blocked" picture rather than failing). Offline or other errors aren't a refusal.
 */
export async function tilesRefused(url: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchFn(sampleTile(url), { mode: "cors", credentials: "omit" });
    return res.status === 403 || res.status === 418 || res.status === 429;
  } catch {
    return false;
  }
}
