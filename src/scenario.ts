import { parse } from "yaml";
import { z } from "zod";

/** A position relative to the Anchor, in metres east and north of it. */
const Relative = z.object({ east: z.number(), north: z.number() }).strict();
/** An absolute position. */
const Absolute = z
  .object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })
  .strict();
const Position = z.union([Relative, Absolute]);

/** "+HH:MM:SS", "+MM:SS" or a number of seconds from the start of the Run. */
const Offset = z.union([
  z.number().nonnegative(),
  z
    .string()
    .regex(/^\+?(\d+:)?\d{1,2}:\d{2}$/, 'expected "+HH:MM:SS" or "+MM:SS"')
    .transform(parseOffset),
]);

const Id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and dashes");

const Actor = z
  .object({
    id: Id,
    callsign: z.string().min(1),
    /** CoT type, e.g. a-f-G-U-C for a friendly ground unit. */
    type: z.string().regex(/^[a-z](-[A-Za-z0-9]+)*$/, "expected a CoT type such as a-f-G-U-C"),
    route: z
      .object({
        /** Metres per second. */
        speed: z.number().positive(),
        waypoints: z.array(Position).min(1),
      })
      .strict(),
    /** What the Actor does after its last waypoint. */
    end: z.enum(["hold", "disappear", "stale"]).default("hold"),
  })
  .strict();

const MarkerEvent = z
  .object({
    at: Offset,
    marker: z
      .object({
        id: Id,
        callsign: z.string().min(1),
        type: z.string().default("b-m-p-s-m"),
        position: Position,
        remarks: z.string().optional(),
      })
      .strict(),
  })
  .strict();

/** A named point in the timeline the Presenter can jump forward to. */
const Cue = z.object({ name: z.string().min(1), at: Offset }).strict();

const ScenarioFile = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    placement: z.enum(["relocatable", "fixed"]),
    actors: z.array(Actor).default([]),
    timeline: z.array(MarkerEvent).default([]),
    cues: z.array(Cue).default([]),
  })
  .strict()
  .superRefine((s, ctx) => {
    const wantRelative = s.placement === "relocatable";
    const check = (p: z.infer<typeof Position>, path: (string | number)[]) => {
      if (("east" in p) !== wantRelative) {
        ctx.addIssue({
          code: "custom",
          path,
          message: wantRelative
            ? "a relocatable Scenario uses {east, north} positions"
            : "a fixed Scenario uses {lat, lon} positions",
        });
      }
    };
    s.actors.forEach((a, i) =>
      a.route.waypoints.forEach((w, j) => check(w, ["actors", i, "route", "waypoints", j])),
    );
    s.timeline.forEach((e, i) => check(e.marker.position, ["timeline", i, "marker", "position"]));

    const cueNames = s.cues.map((c) => c.name.toLowerCase());
    const dupeCues = cueNames.filter((n, i) => cueNames.indexOf(n) !== i);
    if (dupeCues.length) {
      ctx.addIssue({ code: "custom", path: ["cues"], message: `duplicate Cue names: ${[...new Set(dupeCues)].join(", ")}` });
    }

    const ids = [...s.actors.map((a) => a.id), ...s.timeline.map((e) => e.marker.id)];
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dupes.length) {
      ctx.addIssue({ code: "custom", path: [], message: `duplicate ids: ${[...new Set(dupes)].join(", ")}` });
    }
  });

export type Scenario = z.infer<typeof ScenarioFile>;
export type Actor = Scenario["actors"][number];
export type Cue = Scenario["cues"][number];
export type Position = z.infer<typeof Position>;
export type LatLon = z.infer<typeof Absolute>;

export function parseOffset(text: string): number {
  return text
    .replace(/^\+/, "")
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);
}

export class ScenarioError extends Error {}

/** Parse and validate Scenario YAML text. */
export function parseScenario(yamlText: string, source = "scenario"): Scenario {
  const result = ScenarioFile.safeParse(parse(yamlText));
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ScenarioError(`${source} is not a valid Scenario:\n${lines.join("\n")}`);
  }
  return result.data;
}
