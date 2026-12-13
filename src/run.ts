import { buildDelete, buildEvent, buildIdentity } from "./cot.ts";
import type { DataSync } from "./datasync.ts";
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
  /** Publish into this Data Sync, so only its subscribers see the Run. */
  dataSync?: string;
  /** Called the first time the Run puts an item on TAK Clients. */
  onCreated?: (uid: string) => void;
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
  private readonly dataSync: string | undefined;
  private readonly onCreated: ((uid: string) => void) | undefined;

  constructor(
    readonly scenario: Scenario,
    private readonly send: Send,
    options: RunOptions = {},
  ) {
    this.id = options.id ?? globalThis.crypto.randomUUID().slice(0, 8);
    this.dataSync = options.dataSync;
    this.onCreated = options.onCreated;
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
        if (this.created.has(uid)) this.send(buildDelete(uid, actor.type, now, this.dataSync));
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
          dataSync: this.dataSync,
        }),
      );
      this.remember(uid, actor.type);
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
          dataSync: this.dataSync,
        }),
      );
      this.remember(uid, marker.type);
    });
  }

  /** How many items this Run currently has on TAK Clients. */
  get itemCount(): number {
    return this.created.size;
  }

  /** True once every Actor has finished and every timeline event has fired. */
  get complete(): boolean {
    return (
      this.fired.size === this.scenario.timeline.length &&
      this.scenario.actors.every((a) => this.finishedActors.has(a.id) || a.end === "hold")
    );
  }

  private remember(uid: string, type: string): void {
    if (this.created.has(uid)) return;
    this.created.set(uid, type);
    this.onCreated?.(uid);
  }

  /** End the Run and remove everything it put onto TAK Clients. Returns the uids removed. */
  reset(now: Date): string[] {
    const removed = [...this.created.keys()];
    for (const [uid, type] of this.created) this.send(buildDelete(uid, type, now, this.dataSync));
    this.created.clear();
    this.ended = true;
    return removed;
  }
}

export interface PlayerOptions extends Omit<RunOptions, "dataSync" | "onCreated"> {
  /** Publish into this Data Sync, so only its subscribers see the Run. */
  dataSync?: DataSync;
  tickMs?: number;
  /** Told about Data Sync problems; the Run keeps playing. */
  onError?: (err: Error) => void;
}

/**
 * Plays a Run from the real clock, keeping its Data Sync (if any) up to date:
 * the Data Sync is created if missing, items are added as they appear, and Reset
 * empties them out of it again.
 */
export class RunPlayer {
  readonly run: Run;
  private timer: ReturnType<typeof setInterval> | undefined;
  private startedAt = 0;
  private pending: Promise<unknown> = Promise.resolve();

  constructor(
    scenario: Scenario,
    private readonly send: Send,
    private readonly options: PlayerOptions = {},
  ) {
    const ds = options.dataSync;
    this.run = new Run(scenario, send, {
      ...options,
      dataSync: ds?.name,
      onCreated: ds ? (uid) => this.queue(() => ds.add([uid])) : undefined,
    });
  }

  async start(): Promise<void> {
    const s = this.run.scenario;
    const ds = this.options.dataSync;
    if (ds) {
      // Must be the first message on the connection: it tells the TAK Server who is sending.
      this.send(buildIdentity(ds.creatorUid, "TAK Training Presenter", new Date()));
      await ds.ensure(s.description?.trim() || s.name);
    }
    this.startedAt = Date.now();
    const tick = () => this.run.advanceTo((Date.now() - this.startedAt) / 1000, new Date());
    tick();
    this.timer = setInterval(tick, this.options.tickMs ?? 1000);
  }

  get elapsed(): number {
    return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0;
  }

  /** Stop the Run, remove its items from TAK Clients and empty them out of the Data Sync. */
  async reset(): Promise<void> {
    clearInterval(this.timer);
    const removed = this.run.reset(new Date());
    const ds = this.options.dataSync;
    if (ds) for (const uid of removed) this.queue(() => ds.remove(uid));
    await this.pending;
  }

  private queue(work: () => Promise<void>): void {
    this.pending = this.pending.then(work).catch((e: Error) => this.options.onError?.(e));
  }
}
