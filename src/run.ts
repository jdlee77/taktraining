import { buildAlert, buildChat, buildDelete, buildEvent, buildIdentity, buildRoute, buildShape, escape, SHAPE_TYPES } from "./cot.ts";
import type { DataSync, EnsureResult, ScenarioDataSync } from "./datasync.ts";
import { actorStateAt, planPath, rectangleCorners, resolve, type PathPlan } from "./geo.ts";
import { idOf, untilOf, viewsOf, type Actor, type LatLon, type Scenario, type TimelineEvent } from "./scenario.ts";

/** Sends one CoT message to the TAK Server. */
export type Send = (cotXml: string) => void;

/** How long a position report stays fresh on TAK Clients. When an Actor stops reporting, it greys out after this. */
const ACTOR_STALE_SECONDS = 30;
const MARKER_STALE_SECONDS = 24 * 60 * 60;
/** An active alert is sent again this often (real seconds), as ATAK's emergency button does. */
const ALERT_REPEAT_SECONDS = 15;
const ALERT_STALE_SECONDS = 60;

export interface RunOptions {
  /** Required for relocatable Scenarios; ignored for fixed ones. */
  anchor?: LatLon;
  /** Defaults to a random id. Every item the Run creates carries it in its uid. */
  id?: string;
  /** Publish into this Data Sync, so only its subscribers see the Run. */
  dataSync?: string;
  /**
   * Format 6: the Data Sync of each View, by View id, for a Scenario with Views. Each item
   * goes into the Data Syncs of the Views it shows in (every View, if it names none).
   */
  viewDataSyncs?: Record<string, string>;
  /** Called the first time the Run puts an item on TAK Clients, with the Data Syncs it went into. */
  onCreated?: (uid: string, dataSyncs: string[]) => void;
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
  /** Timeline items whose remove (or cancel) time has passed, whether or not they were ever shown. */
  private readonly removed = new Set<number>();
  /** Alerts going off now: uid → when it was last sent (real ms) and its event index. */
  private readonly activeAlerts = new Map<string, { lastSent: number; index: number }>();
  private readonly actorsById: Map<string, Actor>;
  private readonly plans: Map<string, PathPlan>;
  private ended = false;
  private readonly dataSync: string | undefined;
  private readonly viewDataSyncs: Record<string, string> | undefined;
  /** Which Data Syncs each item went into, so its delete goes to the same ones. */
  private readonly sentTo = new Map<string, string[] | undefined>();
  private readonly onCreated: ((uid: string, dataSyncs: string[]) => void) | undefined;

  constructor(
    readonly scenario: Scenario,
    private readonly send: Send,
    options: RunOptions = {},
  ) {
    this.id = options.id ?? globalThis.crypto.randomUUID().slice(0, 8);
    this.dataSync = options.dataSync;
    this.viewDataSyncs = scenario.views.length ? options.viewDataSyncs : undefined;
    if (scenario.views.length && options.viewDataSyncs) {
      const missing = scenario.views.filter((v) => !options.viewDataSyncs![v.id]);
      if (missing.length) throw new Error(`no Data Sync for the View${missing.length === 1 ? "" : "s"} ${missing.map((v) => v.name).join(", ")}`);
    }
    this.onCreated = options.onCreated;
    if (scenario.placement === "relocatable" && !options.anchor) {
      throw new Error(`"${scenario.name}" is relocatable, so the Run needs an Anchor`);
    }
    this.anchor = scenario.placement === "relocatable" ? options.anchor : undefined;
    this.plans = new Map(scenario.actors.map((a) => [a.id, planPath(a, this.anchor)]));
    this.actorsById = new Map(scenario.actors.map((a) => [a.id, a]));
  }

  uidFor(id: string): string {
    return `taktraining.${this.id}.${id}`;
  }

  /** The Data Syncs an item with these Views goes into, or undefined to send it to everyone. */
  dataSyncsFor(views: string[] | undefined): string[] | undefined {
    if (this.viewDataSyncs) {
      const ids = views ?? this.scenario.views.map((v) => v.id);
      return ids.map((id) => this.viewDataSyncs![id]).filter(Boolean);
    }
    return this.dataSync !== undefined ? [this.dataSync] : undefined;
  }

  /**
   * Bring TAK Clients up to `elapsed` seconds into the Run. While `paused`, Actors keep
   * reporting where they are (at speed 0) so TAK Clients don't grey them out.
   */
  advanceTo(elapsed: number, now: Date, { paused = false }: { paused?: boolean } = {}): void {
    if (this.ended) return;

    for (const actor of this.scenario.actors) {
      if (this.finishedActors.has(actor.id)) continue;
      const uid = this.uidFor(actor.id);
      const state = actorStateAt(actor, elapsed, this.anchor, this.plans.get(actor.id));
      if (!state.visible) continue;
      const end = actor.path.end;

      if (state.finished && end === "disappear") {
        if (this.created.has(uid)) this.send(buildDelete(uid, actor.type, now, this.sentTo.get(uid)));
        this.forget(uid);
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
          hae: state.alt,
          callsign: actor.callsign,
          track: { course: state.course, speed: paused ? 0 : state.speed },
          remarks: actor.remarks,
          dataSync: this.dataSyncsFor(actor.views),
          detailXml:
            (actor.team ? `<__group name="${escape(actor.team.color)}" role="${escape(actor.team.role)}"/>` : "") +
            userIcon(actor.icon),
        }),
      );
      this.remember(uid, actor.type, this.dataSyncsFor(actor.views));
      // "stale": one last report at the final waypoint, then silence, so TAK Clients grey it out.
      if (state.finished && end === "stale") this.finishedActors.add(actor.id);
    }

    this.scenario.timeline.forEach((event, i) => {
      const uid = this.uidFor(idOf(event));
      const until = untilOf(event);
      const removeNow = until !== undefined && until <= elapsed;
      if (this.fired.has(i)) {
        if (removeNow && !this.removed.has(i)) {
          this.removed.add(i);
          this.takeDown(event, uid, now, elapsed);
        } else if ("alert" in event && this.activeAlerts.has(uid)) {
          const active = this.activeAlerts.get(uid)!;
          if (now.getTime() - active.lastSent >= ALERT_REPEAT_SECONDS * 1000) this.sendAlert(event, uid, now, elapsed);
        }
        return;
      }
      if (event.at > elapsed) return;
      this.fired.add(i);
      // Jumped past both its appear and remove times: it never needs to be shown.
      if (removeNow) return void this.removed.add(i);
      this.putUp(event, i, uid, now, elapsed);
    });
  }

  /** Where an Actor is at `elapsed` (or where it will start, if it hasn't appeared yet). */
  private actorAt(id: string, elapsed: number): { actor: Actor; position: LatLon } {
    const actor = this.actorsById.get(id)!;
    const state = actorStateAt(actor, elapsed, this.anchor, this.plans.get(id));
    return { actor, position: state.visible ? state.position : resolve(actor.path.points[0], this.anchor) };
  }

  private putUp(event: TimelineEvent, index: number, uid: string, now: Date, elapsed: number): void {
    const to = this.dataSyncsFor(viewsOf(event));
    const common = { time: now, staleAfter: MARKER_STALE_SECONDS, dataSync: to };
    if ("marker" in event) {
      const { marker } = event;
      this.send(
        buildEvent({
          ...common,
          uid,
          type: marker.type,
          how: "h-g-i-g-o",
          position: resolve(marker.position, this.anchor),
          callsign: marker.callsign,
          remarks: marker.remarks,
          detailXml: userIcon(marker.icon),
        }),
      );
      this.remember(uid, marker.type, to);
    } else if ("route" in event) {
      const { route } = event;
      this.send(
        buildRoute({
          ...common,
          uid,
          name: route.name,
          points: route.points.map((p) => ({ ...resolve(p, this.anchor), ...(p.name ? { name: p.name } : {}) })),
          method: route.method,
          direction: route.direction,
          color: route.color,
          remarks: route.remarks,
        }),
      );
      this.remember(uid, "b-m-r", to);
    } else if ("shape" in event) {
      const { shape } = event;
      const pts = shape.points.map((p) => resolve(p, this.anchor));
      this.send(
        buildShape({
          ...common,
          uid,
          kind: shape.kind,
          label: shape.label ?? "",
          points: shape.kind === "rectangle" ? rectangleCorners(pts[0], pts[1]) : pts,
          radius: shape.radius,
          color: shape.color,
          fill: shape.fill,
          opacity: shape.opacity,
          remarks: shape.remarks,
        }),
      );
      this.remember(uid, SHAPE_TYPES[shape.kind], to);
    } else if ("alert" in event) {
      this.sendAlert(event, uid, now, elapsed);
    } else {
      const { chat } = event;
      const { actor, position } = this.actorAt(chat.from, elapsed);
      this.send(
        buildChat({
          messageId: `${uid}.${index}`,
          senderUid: this.uidFor(actor.id),
          senderType: actor.type,
          callsign: actor.callsign,
          text: chat.text,
          position,
          time: now,
          dataSync: to,
        }),
      );
    }
  }

  private sendAlert(event: Extract<TimelineEvent, { alert: unknown }>, uid: string, now: Date, elapsed: number, cancel = false): void {
    const { actor, position } = this.actorAt(event.alert.actor, elapsed);
    this.send(
      buildAlert(
        {
          uid,
          kind: event.alert.kind,
          actorUid: this.uidFor(actor.id),
          actorType: actor.type,
          callsign: actor.callsign,
          position,
          time: now,
          staleAfter: ALERT_STALE_SECONDS,
          dataSync: this.dataSyncsFor(event.alert.views),
        },
        { cancel },
      ),
    );
    if (cancel) this.activeAlerts.delete(uid);
    else this.activeAlerts.set(uid, { lastSent: now.getTime(), index: this.scenario.timeline.indexOf(event) });
  }

  private takeDown(event: TimelineEvent, uid: string, now: Date, elapsed: number): void {
    if ("alert" in event) {
      if (this.activeAlerts.has(uid)) this.sendAlert(event, uid, now, elapsed, true);
      return;
    }
    const type = this.created.get(uid);
    if (type !== undefined) this.send(buildDelete(uid, type, now, this.sentTo.get(uid)));
    this.forget(uid);
  }

  /**
   * Jump forward to `target` seconds. Lasting Events that were skipped (Actor positions,
   * markers) are applied, so TAK Clients end up as if the Run had played through.
   * Momentary Events (Chat Messages) that were skipped are dropped, so a burst of old
   * messages doesn't land on everyone at once.
   */
  jumpTo(target: number, now: Date): void {
    this.scenario.timeline.forEach((e, i) => {
      if ("chat" in e && e.at < target) this.fired.add(i);
    });
    this.advanceTo(target, now);
  }

  /** How many items this Run currently has on TAK Clients. */
  get itemCount(): number {
    return this.created.size;
  }

  /** True once every timeline event has fired and nothing more will change on TAK Clients. */
  get complete(): boolean {
    return (
      this.fired.size === this.scenario.timeline.length &&
      this.scenario.timeline.every((e, i) => untilOf(e) === undefined || this.removed.has(i)) &&
      this.scenario.actors.every((a) => this.finishedActors.has(a.id) || !["disappear", "stale"].includes(a.path.end))
    );
  }

  private remember(uid: string, type: string, to: string[] | undefined): void {
    if (this.created.has(uid)) return;
    this.created.set(uid, type);
    this.sentTo.set(uid, to);
    this.onCreated?.(uid, to ?? []);
  }

  private forget(uid: string): void {
    this.created.delete(uid);
    this.sentTo.delete(uid);
  }

  /** The Data Syncs each item now on TAK Clients went into. */
  get dataSyncsOfItems(): Map<string, string[]> {
    return new Map([...this.created.keys()].map((uid) => [uid, this.sentTo.get(uid) ?? []]));
  }

  /** End the Run and remove everything it put onto TAK Clients. Returns the uids removed. */
  reset(now: Date): string[] {
    for (const [uid, { index }] of this.activeAlerts) {
      this.sendAlert(this.scenario.timeline[index] as Extract<TimelineEvent, { alert: unknown }>, uid, now, 0, true);
    }
    const removed = [...this.created.keys()];
    for (const [uid, type] of this.created) this.send(buildDelete(uid, type, now, this.sentTo.get(uid)));
    this.created.clear();
    this.sentTo.clear();
    this.ended = true;
    return removed;
  }
}

export interface PlayerOptions extends Omit<RunOptions, "dataSync" | "viewDataSyncs" | "onCreated"> {
  /** Publish into this Data Sync, so only its subscribers see the Run. */
  dataSync?: DataSync;
  /**
   * Format 6: one Data Sync per View, for a Scenario with Views (see `scenarioDataSyncs`).
   * Used in place of `dataSync`.
   */
  dataSyncs?: ScenarioDataSync[];
  tickMs?: number;
  /** Told about Data Sync problems; the Run keeps playing. */
  onError?: (err: Error) => void;
}

/**
 * Plays a Run from the real clock, keeping its Data Syncs (if any) up to date:
 * they are created if missing, items are added as they appear, and Reset
 * empties them out again.
 */
export const SPEEDS = [1, 2, 5, 10] as const;
export type Speed = (typeof SPEEDS)[number];

export class RunPlayer {
  readonly run: Run;
  private timer: ReturnType<typeof setInterval> | undefined;
  private pending: Promise<unknown> = Promise.resolve();
  /** Run Time is `base` plus real time since `since`, times `speed`, while playing. */
  private clock = { started: false, playing: false, base: 0, since: 0, speed: 1 as Speed };

  private readonly dataSyncs: ScenarioDataSync[];
  private readonly byName: Map<string, DataSync>;

  constructor(
    scenario: Scenario,
    private readonly send: Send,
    private readonly options: PlayerOptions = {},
  ) {
    this.dataSyncs = options.dataSyncs ?? (options.dataSync ? [{ ds: options.dataSync }] : []);
    this.byName = new Map(this.dataSyncs.map((d) => [d.ds.name, d.ds]));
    const perView = this.dataSyncs.filter((d) => d.view);
    this.run = new Run(scenario, send, {
      ...options,
      dataSync: perView.length ? undefined : this.dataSyncs[0]?.ds.name,
      viewDataSyncs: perView.length ? Object.fromEntries(perView.map((d) => [d.view!.id, d.ds.name])) : undefined,
      onCreated: this.dataSyncs.length
        ? (uid, names) => {
            for (const name of names) {
              const ds = this.byName.get(name);
              if (ds) this.queue(() => ds.add([uid]));
            }
          }
        : undefined,
    });
  }

  /** What starting found for each Data Sync: new, this device's own, or one it took back. */
  readonly dataSyncsFound = new Map<string, EnsureResult>();

  /** The Data Syncs this Run publishes into: one, or one per View. */
  get dataSyncNames(): string[] {
    return this.dataSyncs.map((d) => d.ds.name);
  }

  async start(): Promise<void> {
    const s = this.run.scenario;
    if (this.dataSyncs.length) {
      // Must be the first message on the connection: it tells the TAK Server who is sending.
      this.send(buildIdentity(this.dataSyncs[0].ds.creatorUid, "TAK Training Presenter", new Date()));
      const about = s.description?.trim() || s.name;
      for (const { ds, view } of this.dataSyncs) this.dataSyncsFound.set(ds.name, await ds.ensure(view ? `${view.name} view: ${about}` : about));
    }
    this.clock = { started: true, playing: true, base: 0, since: Date.now(), speed: 1 };
    this.tick();
    this.timer = setInterval(() => this.tick(), this.options.tickMs ?? 1000);
  }

  private tick(): void {
    this.run.advanceTo(this.elapsed, new Date(), { paused: !this.clock.playing });
  }

  /** Run Time: seconds into the Scenario's timeline. */
  get elapsed(): number {
    const c = this.clock;
    if (!c.started) return 0;
    return c.playing ? c.base + ((Date.now() - c.since) / 1000) * c.speed : c.base;
  }

  get paused(): boolean {
    return this.clock.started && !this.clock.playing;
  }

  get speed(): Speed {
    return this.clock.speed;
  }

  pause(): void {
    if (!this.clock.playing) return;
    this.clock = { ...this.clock, base: this.elapsed, playing: false };
    this.tick();
  }

  resume(): void {
    if (!this.clock.started || this.clock.playing) return;
    this.clock = { ...this.clock, since: Date.now(), playing: true };
    this.tick();
  }

  setSpeed(speed: Speed): void {
    if (!SPEEDS.includes(speed)) throw new Error(`speed must be one of ${SPEEDS.join(", ")}`);
    this.clock = { ...this.clock, base: this.elapsed, since: Date.now(), speed };
  }

  /** The Cues still ahead of the Run. */
  get upcomingCues() {
    const t = this.elapsed;
    return this.run.scenario.cues.filter((c) => c.at > t);
  }

  /** Jump forward to a Cue (by name, ignoring case). Keeps the paused/playing state. */
  jumpTo(cueName: string): void {
    const cue = this.run.scenario.cues.find((c) => c.name.toLowerCase() === cueName.toLowerCase());
    if (!cue) throw new Error(`no Cue named "${cueName}"`);
    if (cue.at <= this.elapsed) throw new Error(`"${cue.name}" has already passed; Cues only jump forward`);
    this.clock = { ...this.clock, base: cue.at, since: Date.now() };
    this.run.jumpTo(cue.at, new Date());
  }

  /** Stop the Run, remove its items from TAK Clients and empty them out of the Data Sync. */
  async reset(): Promise<void> {
    clearInterval(this.timer);
    const where = this.run.dataSyncsOfItems;
    this.run.reset(new Date());
    for (const [uid, names] of where) {
      for (const name of names) {
        const ds = this.byName.get(name);
        if (ds) this.queue(() => ds.remove(uid));
      }
    }
    await this.pending;
  }

  private queue(work: () => Promise<void>): void {
    this.pending = this.pending.then(work).catch((e: Error) => this.options.onError?.(e));
  }
}

/** An iconset icon, for TAK Clients that have the iconset. */
function userIcon(path: string | undefined): string {
  return path ? `<usericon iconsetpath="${escape(path)}"/>` : "";
}
