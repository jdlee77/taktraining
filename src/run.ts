import { randomUUID } from "node:crypto";
import { buildDelete, buildEvent } from "./cot.ts";
import { actorStateAt, resolve } from "./geo.ts";
import type { LatLon, Scenario } from "./scenario.ts";

/** Sends one CoT message to the TAK Server. */
export type Send = (cotXml: string) => void;

/** How long a position report stays fresh on TAK Clients. When an Actor stops reporting, it greys out after this. */
const ACTOR_STALE_SECONDS = 30;
const MARKER_STALE_SECONDS = 24 * 60 * 60;

export interface RunOptions {
  /** Required for relocatable Scenarios; ignored for fixed ones. */
  anchor?: LatLon;
  /** Defaults to a random id. Every item the Run creates carries it in its uid. */
  id?: string;
}

/**
 * One play of a Scenario. Time is passed in by the caller (`advanceTo`), so a Run is
 * deterministic; `RunPlayer` drives it from the real clock.
 */
export class Run {
  readonly id: string;
  private readonly anchor: LatLon | undefined;
  private readonly fired = new Set<number>();
  /** Everything this Run has put on TAK Clients: uid → CoT type. Reset deletes these. */
  private readonly created = new Map<string, string>();
  private readonly finishedActors = new Set<string>();
  private ended = false;

  constructor(
    readonly scenario: Scenario,
    private readonly send: Send,
    options: RunOptions = {},
  ) {
    this.id = options.id ?? randomUUID().slice(0, 8);
    if (scenario.placement === "relocatable" && !options.anchor) {
      throw new Error(`"${scenario.name}" is relocatable, so the Run needs an Anchor`);
    }
    this.anchor = scenario.placement === "relocatable" ? options.anchor : undefined;
  }

  uidFor(id: string): string {
    return `taktraining.${this.id}.${id}`;
  }

  /** Bring TAK Clients up to `elapsed` seconds into the Run. */
  advanceTo(elapsed: number, now: Date): void {
    if (this.ended) return;

    for (const actor of this.scenario.actors) {
      if (this.finishedActors.has(actor.id)) continue;
      const uid = this.uidFor(actor.id);
      const state = actorStateAt(actor, elapsed, this.anchor);

      if (state.finished && actor.end === "disappear") {
        if (this.created.has(uid)) this.send(buildDelete(uid, actor.type, now));
        this.created.delete(uid);
        this.finishedActors.add(actor.id);
        continue;
      }
      this.send(
        buildEvent({
          uid,
          type: actor.type,
          how: "m-g",
          time: now,
          staleAfter: ACTOR_STALE_SECONDS,
          position: state.position,
          callsign: actor.callsign,
          track: { course: state.course, speed: state.speed },
        }),
      );
      this.created.set(uid, actor.type);
      // "stale": one last report at the final waypoint, then silence, so TAK Clients grey it out.
      if (state.finished && actor.end === "stale") this.finishedActors.add(actor.id);
    }

    this.scenario.timeline.forEach((event, i) => {
      if (this.fired.has(i) || event.at > elapsed) return;
      this.fired.add(i);
      const { marker } = event;
      const uid = this.uidFor(marker.id);
      this.send(
        buildEvent({
          uid,
          type: marker.type,
          how: "h-g-i-g-o",
          time: now,
          staleAfter: MARKER_STALE_SECONDS,
          position: resolve(marker.position, this.anchor),
          callsign: marker.callsign,
          remarks: marker.remarks,
        }),
      );
      this.created.set(uid, marker.type);
    });
  }

  /** True once every Actor has finished and every timeline event has fired. */
  get complete(): boolean {
    return (
      this.fired.size === this.scenario.timeline.length &&
      this.scenario.actors.every((a) => this.finishedActors.has(a.id) || a.end === "hold")
    );
  }

  /** End the Run and remove everything it put onto TAK Clients. */
  reset(now: Date): void {
    for (const [uid, type] of this.created) this.send(buildDelete(uid, type, now));
    this.created.clear();
    this.ended = true;
  }
}

/** Drives a Run from the real clock. */
export class RunPlayer {
  private timer: NodeJS.Timeout | undefined;
  private startedAt = 0;

  constructor(
    readonly run: Run,
    private readonly tickMs = 1000,
  ) {}

  start(): void {
    this.startedAt = Date.now();
    const tick = () => this.run.advanceTo((Date.now() - this.startedAt) / 1000, new Date());
    tick();
    this.timer = setInterval(tick, this.tickMs);
  }

  get elapsed(): number {
    return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0;
  }

  reset(): void {
    clearInterval(this.timer);
    this.run.reset(new Date());
  }
}
