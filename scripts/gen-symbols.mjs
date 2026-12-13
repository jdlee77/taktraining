// Builds src/builder/symbols.json, the Scenario Builder's catalogue of MIL-STD-2525C
// point symbols, from the MIT-licensed tables in the mil-std-2525 package. Only the
// warfighting scheme (S) is kept: its symbols map one-to-one onto CoT types.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const dir = "node_modules/mil-std-2525/tsv-tables/2525c";
const DIMENSIONS = new Set(["A", "G", "S", "U", "F", "P"]);
// "DRONE (RPV/UA)" → "Drone (RPV/UA)": short words in brackets are abbreviations.
const titleCase = (s) =>
  s
    .toLowerCase()
    .replace(/(^|[\s/(-])([a-z])/g, (_, a, b) => a + b.toUpperCase())
    .replace(/\(([^)]*)\)/g, (m, inner) => `(${inner.replace(/\b[A-Za-z]{1,4}\b/g, (w) => w.toUpperCase())})`);

const symbols = [];
const seen = new Set();
for (const file of readdirSync(dir).sort()) {
  if (file === "tactical-graphics.tsv") continue;
  const rows = readFileSync(`${dir}/${file}`, "utf8").replace(/\r/g, "").split("\n").slice(1).filter(Boolean);
  const names = new Map();
  for (const row of rows) {
    const [hierarchy, scheme, , dim, , fn, name] = row.split("\t").map((c) => c.trim());
    names.set(hierarchy, name);
    if (scheme !== "S" || !DIMENSIONS.has(dim) || !/^[A-Z0-9-]{6}$/.test(fn)) continue;
    const key = dim + fn;
    if (seen.has(key)) continue;
    seen.add(key);
    // Names of the parents, e.g. ["Military", "Fixed Wing"] for a fighter.
    const parts = hierarchy.split(".");
    const parents = [];
    for (let i = 2; i < parts.length; i++) {
      const parent = names.get(parts.slice(0, i).join("."));
      if (parent) parents.push(titleCase(parent));
    }
    symbols.push([dim, fn.replace(/-+$/, ""), titleCase(name), parents.join(" › ")]);
  }
}
writeFileSync(
  "src/builder/symbols.json",
  JSON.stringify({
    source: "MIL-STD-2525C tables from the mil-std-2525 package (MIT licence, Måns Beckman)",
    fields: ["dimension", "function", "name", "parents"],
    symbols,
  }).replace(/\],\[/g, "],\n["),
);
console.log(`${symbols.length} symbols written to src/builder/symbols.json`);
