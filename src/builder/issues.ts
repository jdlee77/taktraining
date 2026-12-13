/** What's wrong with a draft. Errors stop it being exported; warnings are worth a look. */
import { planPath, scenarioDuration } from "../geo.ts";
import { formatOffset } from "../scenario.ts";
import { toPreviewScenario, type Draft } from "./draft.ts";
import { parseCotType } from "./symbols.ts";
import { speedLimitFor, toUnit } from "./units.ts";

export interface Issue {
  level: "error" | "warning";
  message: string;
  /** The Actor, marker or Cue it's about, so the Builder can select it. */
  itemId?: string;
}

/** Longer than this with nothing happening is flagged. */
export const QUIET_GAP_SECONDS = 10 * 60;
export const LONG_SCENARIO_SECONDS = 2 * 60 * 60;
const COT_TYPE = /^[a-z](-[A-Za-z0-9]+)*$/;

export function findIssues(d: Draft): Issue[] {
  const issues: Issue[] = [];
  const error = (message: string, itemId?: string) => issues.push({ level: "error", message, itemId });
  const warn = (message: string, itemId?: string) => issues.push({ level: "warning", message, itemId });

  if (!d.name.trim()) error("Give the Scenario a name.");
  if (d.placement === "relocatable" && !d.anchor) error("Place the design Anchor: a relocatable Scenario is built around it.");
  if (!d.actors.length && !d.markers.length) error("Add at least one Actor or marker.");

  const ids = [...d.actors.map((a) => a.id), ...d.markers.map((m) => m.id)];
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) error(`Two items share the id "${id}".`, id);

  const callsigns = new Map<string, string[]>();
  for (const item of [...d.actors, ...d.markers]) {
    const name = `${item.callsign || "(no callsign)"}`;
    if (!item.callsign.trim()) error("An item has no callsign.", item.id);
    if (!COT_TYPE.test(item.type)) error(`${name} has no valid symbol (CoT type "${item.type}").`, item.id);
    const key = item.callsign.trim().toLowerCase();
    if (key) callsigns.set(key, [...(callsigns.get(key) ?? []), item.id]);
  }
  for (const [, items] of callsigns) {
    if (items.length > 1) {
      const item = [...d.actors, ...d.markers].find((x) => x.id === items[0])!;
      warn(`${items.length} items are called ${item.callsign}: Participants can't tell them apart.`, items[1]);
    }
  }

  const byId = new Map(d.actors.map((a) => [a.id, a]));
  for (const a of d.actors) {
    if (a.follow) {
      const leader = byId.get(a.follow.actor);
      if (!leader) error(`${a.callsign} follows an Actor that's been deleted.`, a.id);
      else if (leadsBackTo(a, byId)) error(`${a.callsign} and ${leader.callsign} follow each other round in a circle.`, a.id);
      continue;
    }
    if (!a.path.points.length) error(`${a.callsign} has no Path: draw one or tap the map to place it.`, a.id);
    a.path.points.forEach((p, i) => {
      if (p.alt !== undefined && p.alt < 0) warn(`${a.callsign} is below sea level at waypoint ${i + 1}.`, a.id);
    });
  }

  for (const m of d.markers) {
    if (m.until !== undefined && m.until <= m.at) error(`${m.callsign || "A marker"} is removed before it appears.`, m.id);
  }

  const cueNames = d.cues.map((c) => c.name.trim().toLowerCase());
  d.cues.forEach((c, i) => {
    if (!c.name.trim()) error("A Cue has no name.", c.id);
    else if (cueNames.indexOf(cueNames[i]) !== i) error(`Two Cues are called "${c.name}".`, c.id);
  });

  if (issues.some((i) => i.level === "error")) return issues;

  // Timing checks need a draft that plays.
  let scenario;
  try {
    scenario = toPreviewScenario(d);
  } catch (err) {
    error(`This draft can't be played: ${(err as Error).message}`);
    return issues;
  }
  for (const a of scenario.actors) {
    const plan = planPath(a, undefined);
    const own = d.actors.find((x) => x.id === a.id)!;
    for (const i of plan.impossibleArrivals) {
      error(`${a.callsign} can't reach waypoint ${i + 1} by ${formatOffset(a.path.points[i].arrive!)}: that's too soon.`, own.follow ? own.follow.actor : a.id);
    }
    if (own.follow) continue; // its leader's speeds are checked already
    const limit = speedLimitFor(parseCotType(a.type)?.dimension);
    const fastest = Math.max(0, ...plan.stretches.map((st) => st.speed));
    if (fastest > limit) {
      warn(`${a.callsign} moves at ${Math.round(toUnit(fastest, "km/h"))} km/h, which is too fast for its kind.`, a.id);
    }
  }
  if (issues.some((i) => i.level === "error")) return issues;

  const actorsEnd = Math.max(0, ...scenario.actors.map((a) => a.appear + planPath(a, undefined).duration), ...scenario.timeline.map((e) => Math.max(e.at, e.marker.until ?? 0)));
  for (const c of d.cues) {
    if (c.at > actorsEnd) error(`The Cue "${c.name}" is after everything has finished (${formatOffset(actorsEnd)}).`, c.id);
  }
  if (issues.some((i) => i.level === "error")) return issues;

  const duration = scenarioDuration(scenario);
  if (duration > LONG_SCENARIO_SECONDS) warn(`The Scenario runs for ${formatOffset(duration)}: longer than 2 hours.`);

  // Times when something is happening: Actors on the move, and every event.
  const busy: [number, number][] = [];
  for (const a of scenario.actors) {
    busy.push([a.appear, a.appear]);
    for (const s of planPath(a, undefined).stretches) if (s.speed > 0) busy.push([a.appear + s.start, a.appear + s.end]);
  }
  for (const e of scenario.timeline) busy.push([e.at, e.at], ...(e.marker.until !== undefined ? [[e.marker.until, e.marker.until] as [number, number]] : []));
  for (const c of scenario.cues) busy.push([c.at, c.at]);
  busy.sort((x, y) => x[0] - y[0]);
  let reached = 0;
  for (const [start, end] of busy) {
    if (start - reached > QUIET_GAP_SECONDS) {
      warn(`Nothing happens from ${formatOffset(reached)} to ${formatOffset(start)}.`);
    }
    reached = Math.max(reached, end);
  }
  return issues;
}

/** True if following `a`'s leaders leads back to `a`. */
function leadsBackTo(a: Draft["actors"][number], byId: Map<string, Draft["actors"][number]>): boolean {
  const seen = new Set([a.id]);
  for (let x = a.follow && byId.get(a.follow.actor); x; x = x.follow && byId.get(x.follow.actor)) {
    if (seen.has(x.id)) return true;
    seen.add(x.id);
  }
  return false;
}
