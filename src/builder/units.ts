/** Speed units an Author can work in. Scenarios store metres per second. */
export const SPEED_UNITS = {
  "km/h": 3.6,
  mph: 2.236936,
  kn: 1.943844,
  "m/s": 1,
} as const;
export type SpeedUnit = keyof typeof SPEED_UNITS;

export const toUnit = (metresPerSecond: number, unit: SpeedUnit) => metresPerSecond * SPEED_UNITS[unit];
export const fromUnit = (value: number, unit: SpeedUnit) => value / SPEED_UNITS[unit];

/** A sensible default speed (m/s) and unit for a kind of Actor, by its CoT dimension. */
export function defaultsFor(dimension: string | undefined): { speed: number; unit: SpeedUnit } {
  if (dimension === "A") return { speed: 51.4, unit: "kn" }; // 100 kn
  if (dimension === "S" || dimension === "U") return { speed: 5.1, unit: "kn" }; // 10 kn
  return { speed: 8.33, unit: "km/h" }; // 30 km/h
}

/** Faster than this (m/s) is flagged as impossible for the kind of Actor. */
export function speedLimitFor(dimension: string | undefined): number {
  if (dimension === "A") return 350; // ~680 kn
  if (dimension === "S" || dimension === "U") return 40; // ~78 kn
  if (dimension === "P") return Infinity;
  return 70; // ~250 km/h
}
