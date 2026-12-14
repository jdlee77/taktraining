/**
 * Data Syncs on a TAK Server (called "missions" in the TAK Server API).
 * Each Scenario has one; Runs publish into it, so only its subscribers see them.
 */
import { viewSuffix, type Scenario, type ScenarioView } from "./scenario.ts";

export interface TakApiResponse {
  status: number;
  body: string;
}

/** Makes requests to a TAK Server's HTTPS API (usually port 8443, authenticated by client certificate). */
export interface TakApi {
  request(
    method: "GET" | "PUT" | "DELETE" | "POST",
    path: string,
    jsonBody?: unknown,
    headers?: Record<string, string>,
  ): Promise<TakApiResponse>;
  /** A GET whose answer is a file, such as a Data Sync archive. */
  download?(path: string): Promise<{ status: number; bytes: Uint8Array }>;
}

/**
 * Keeps the owner token TAK Server returns when this device creates a Data Sync.
 * It is returned only once and is needed for every later change, so it must persist.
 */
export interface DataSyncTokens {
  get(dataSyncName: string): string | undefined;
  set(dataSyncName: string, token: string): void;
  delete(dataSyncName: string): void;
}

export class MemoryTokens implements DataSyncTokens {
  private readonly tokens = new Map<string, string>();
  get = (name: string) => this.tokens.get(name);
  set = (name: string, token: string) => void this.tokens.set(name, token);
  delete = (name: string) => void this.tokens.delete(name);
}

/** One item in a Data Sync, as TAK Server lists it. */
export interface DataSyncItem {
  uid: string;
  type?: string;
  callsign?: string;
}

/** A Data Sync as TAK Server lists it. */
export interface DataSyncInfo {
  name: string;
  description: string;
  /** The client uid of the device that created it. */
  creatorUid: string;
  /** When it was created (ms since 1970), if TAK Server said. */
  created?: number;
  items: number;
}

/** What `ensure` found: a new Data Sync, this device's existing one, or one whose owner token it had to get back. */
export type EnsureResult = "created" | "existing" | "reclaimed";

export class TakApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The Data Sync name for a Scenario: CamelCase, no spaces, e.g. "TAKTrainingConvoyDemo". */
export function dataSyncNameFor(scenario: Scenario): string {
  const words = scenario.name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  return "TAKTraining" + words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
}

/** A Data Sync a Run publishes into, and the View it's for (Format 6), if the Scenario has Views. */
export interface ScenarioDataSync {
  view?: ScenarioView;
  ds: DataSync;
}

/** The Data Sync name for one View: the Scenario's Data Sync name, a dash, and the View's name in CamelCase. */
export function viewDataSyncName(base: string, view: { name: string }): string {
  return `${base}-${viewSuffix(view.name)}`;
}

/** Every Data Sync name a Scenario uses under `base`: `base` itself, or one per View. */
export function dataSyncNamesFor(scenario: Pick<Scenario, "views">, base: string): { view?: ScenarioView; name: string }[] {
  return scenario.views.length ? scenario.views.map((view) => ({ view, name: viewDataSyncName(base, view) })) : [{ name: base }];
}

/** The Data Syncs a Run of `scenario` publishes into, made with `make`. */
export function scenarioDataSyncs(scenario: Pick<Scenario, "views">, base: string, make: (name: string) => DataSync): ScenarioDataSync[] {
  return dataSyncNamesFor(scenario, base).map(({ view, name }) => ({ ...(view ? { view } : {}), ds: make(name) }));
}

/**
 * Why `name` can't be used as a Data Sync name, or null if it can. Letters, digits and
 * - _ . only: no spaces, and nothing TAK Server's input checks or URLs would mangle.
 */
export function dataSyncNameProblem(name: string): string | null {
  if (!name) return "Enter a name.";
  if (/\s/.test(name)) return "No spaces: use CamelCase, like TAKTrainingConvoyDemo.";
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return "Use only letters, digits, - _ and . in the name.";
  if (name.length > 100) return "Keep the name to 100 characters or fewer.";
  return null;
}

/**
 * TAK Server checks text parameters against its "MartiSafeString" pattern and refuses
 * anything else (such as ; ' " < >). Keep only what it accepts, on one line.
 */
export function martiSafe(text: string, maxLength = 255): string {
  return text
    .replace(/[^\p{L}\p{N}\s.()!=@#$&^*_\-+[\]{}:,/|\\]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/**
 * A Scenario's Data Sync. Participants are read-only subscribers; this device is its owner.
 *
 * TAK Server only passes on streamed CoT addressed to a Data Sync if the sending
 * connection's client uid has a subscription with write access, so the CoT connection must
 * identify itself with the same uid as `creatorUid` (see buildIdentity in cot.ts).
 */
export class DataSync {
  private readonly base: string;

  constructor(
    readonly name: string,
    private readonly api: TakApi,
    /** This device's uid on the TAK Server: the creator and owner of the Data Sync. */
    readonly creatorUid: string,
    private readonly tokens: DataSyncTokens,
  ) {
    const problem = dataSyncNameProblem(name);
    if (problem) throw new TakApiError(`"${name}" can't be used as a Data Sync name. ${problem}`, 0);
    this.base = `/Marti/api/missions/${encodeURIComponent(name)}`;
  }

  /**
   * Create the Data Sync unless it already exists. If it exists and this device created
   * it but lost its owner token (such as after a create TAK Server answered with an
   * error), the token is fetched again.
   *
   * No groups are named: TAK Server then creates it in the platform user's own groups
   * (unless that user is in __ANON__), so Participants sharing a group with it can find it.
   */
  async ensure(description: string): Promise<EnsureResult> {
    const existing = await this.api.request("GET", this.base);
    if (existing.status === 200) {
      if (this.tokens.get(this.name)) return "existing";
      if (await this.reclaim()) return "reclaimed";
      throw new TakApiError(this.notOursMessage(creatorOf(existing.body)), 403);
    }
    if (existing.status !== 404) this.fail("look up", existing);

    const query = new URLSearchParams({
      creatorUid: this.creatorUid,
      description: martiSafe(description),
      tool: "public",
      // Participants can see the Run but not change it.
      defaultRole: "MISSION_READONLY_SUBSCRIBER",
    });
    const created = await this.api.request("PUT", `${this.base}?${query}`);
    // TAK Server answers 500 if the new Data Sync's id reads back as 0, even though it was
    // created and the answer still carries the owner token (MissionApi.doInternalCreateMission).
    const token = tokenIn(created.body);
    if (token) {
      this.tokens.set(this.name, token);
      return "created";
    }
    if (created.status >= 200 && created.status < 300)
      throw new TakApiError(`The TAK Server created "${this.name}" but didn't return its owner token.`, created.status);
    // A create that failed part-way can still leave the Data Sync behind, owned by this device.
    if (await this.reclaim()) return "created";
    this.fail("create", created);
  }

  /**
   * Get this device's owner token back from the TAK Server, if this device (its client
   * uid, with the same TAK Server user) created the Data Sync. This only reads: TAK Server
   * keeps the creator's owner subscription, token included. Returns true if it worked.
   */
  async reclaim(): Promise<boolean> {
    const query = new URLSearchParams({ uid: this.creatorUid });
    const res = await this.api.request("GET", `${this.base}/subscription?${query}`);
    if (res.status !== 200) return false;
    let data: { token?: string; role?: { type?: string } } | undefined;
    try {
      data = JSON.parse(res.body).data;
    } catch {
      return false;
    }
    if (!data?.token || data.role?.type !== "MISSION_OWNER") return false;
    this.tokens.set(this.name, data.token);
    return true;
  }

  /** True if this device holds the owner token (and so can change or delete it). */
  get ownedHere(): boolean {
    return !!this.tokens.get(this.name);
  }

  /**
   * Delete the Data Sync from the TAK Server. Returns false if it didn't exist.
   * Without `notOwned`, it refuses one this device didn't create. With it, TAK Server
   * decides: by default it lets any user with write access in the Data Sync's groups
   * delete it. TAK Server keeps an archive of each deleted Data Sync in its Enterprise Sync.
   */
  async delete({ notOwned = false } = {}): Promise<boolean> {
    if (!this.ownedHere) {
      const res = await this.api.request("GET", this.base);
      if (res.status === 404) return false;
      if (res.status !== 200) this.fail("delete", res);
      if (!notOwned && !(await this.reclaim()))
        throw new TakApiError(
          `The Data Sync "${this.name}" wasn't created by this device, so it won't delete it here. ` +
            "Use Data Syncs on this TAK Server to delete it anyway, or delete it on the TAK Server (Data Sync / Mission Manager).",
          403,
        );
    }
    const query = new URLSearchParams({ creatorUid: this.creatorUid, deepDelete: "false" });
    const res = await this.api.request("DELETE", `${this.base}?${query}`, undefined, this.ownerHeaders());
    if (res.status === 404) {
      this.tokens.delete(this.name);
      return false;
    }
    if (res.status < 200 || res.status >= 300) this.fail("delete", res);
    this.tokens.delete(this.name);
    return true;
  }

  /**
   * The Data Sync as a TAK mission package (.zip): its items and files, which TAK Clients
   * and TAK Server can import. Anyone who can see the Data Sync can archive it.
   */
  async archive(): Promise<Uint8Array> {
    if (!this.api.download) throw new TakApiError("This device can't download archives.", 0);
    const res = await this.api.download(`${this.base}/archive`);
    if (res.status === 404) throw new TakApiError(`The Data Sync "${this.name}" isn't on the TAK Server.`, 404);
    if (res.status !== 200) this.fail("archive", { status: res.status, body: new TextDecoder().decode(res.bytes) });
    return res.bytes;
  }

  private ownerHeaders(): Record<string, string> {
    const token = this.tokens.get(this.name);
    // MissionAuthorization keeps the token separate from the certificate-based login.
    return token ? { MissionAuthorization: `Bearer ${token}` } : {};
  }

  /** Everything currently in the Data Sync. */
  async contents(): Promise<DataSyncItem[]> {
    const res = await this.api.request("GET", this.base, undefined, this.ownerHeaders());
    if (res.status === 404) return [];
    if (res.status !== 200) this.fail("read", res);
    type Listed = { data?: string; details?: { type?: string; callsign?: string } };
    const uids: Listed[] = JSON.parse(res.body).data?.[0]?.uids ?? [];
    return uids
      .filter((u) => typeof u.data === "string" && u.data.length > 0)
      .map((u) => ({ uid: u.data!, type: u.details?.type, callsign: u.details?.callsign }));
  }

  async add(uids: string[]): Promise<void> {
    if (!uids.length) return;
    const query = new URLSearchParams({ creatorUid: this.creatorUid });
    const res = await this.api.request("PUT", `${this.base}/contents?${query}`, { uids }, this.ownerHeaders());
    if (res.status < 200 || res.status >= 300) this.fail("add items to", res);
  }

  async remove(uid: string): Promise<void> {
    const query = new URLSearchParams({ uid, creatorUid: this.creatorUid });
    const res = await this.api.request("DELETE", `${this.base}/contents?${query}`, undefined, this.ownerHeaders());
    // Already gone is fine.
    if (res.status !== 404 && (res.status < 200 || res.status >= 300)) this.fail("remove items from", res);
  }

  private notOursMessage(creator: string | undefined): string {
    const sameUid = creator === this.creatorUid;
    return (
      `The Data Sync "${this.name}" already exists but ` +
      (sameUid
        ? "this device couldn't get its owner token back (it was probably created under another TAK Server user), so it can't publish into it. "
        : `wasn't created by this device${creator ? ` (it was created by ${creator})` : ""}, so it can't publish into it. `) +
      "Change the Data Sync name, or delete it under Data Syncs on this TAK Server (or on the TAK Server itself), then start again."
    );
  }

  private fail(action: string, res: TakApiResponse): never {
    let reason = "";
    try {
      // TAK Server explains refusals as {"status": ..., "message": ": <reason>"}.
      reason = String(JSON.parse(res.body).message ?? "").replace(/^[:\s]+/, "");
    } catch {
      // not JSON
    }
    const hint =
      res.status === 401 || res.status === 403
        ? " Check the Presenter user's groups on the TAK Server: it needs at least one group, and if the server limits " +
          "who can create Data Syncs (missionCreateGroupsRegex), one of its groups must match."
        : res.status >= 500
          ? " The TAK Server's own log (takserver-api.log) says why."
          : "";
    throw new TakApiError(
      `Couldn't ${action} the Data Sync "${this.name}" (HTTP ${res.status}${reason ? `: ${reason}` : ""}).${hint}`,
      res.status,
    );
  }
}

/** The owner token in TAK Server's answer to creating a Data Sync, if there is one. */
function tokenIn(body: string): string | undefined {
  try {
    const token = JSON.parse(body).data?.[0]?.token;
    return typeof token === "string" && token ? token : undefined;
  } catch {
    return undefined;
  }
}

function creatorOf(body: string): string | undefined {
  try {
    const uid = JSON.parse(body).data?.[0]?.creatorUid;
    return typeof uid === "string" && uid ? uid : undefined;
  } catch {
    return undefined;
  }
}

/** Every Data Sync this TAK Server user can see, newest first. */
export async function listDataSyncs(api: TakApi): Promise<DataSyncInfo[]> {
  const res = await api.request("GET", "/Marti/api/missions");
  if (res.status !== 200) throw new TakApiError(`Couldn't list the TAK Server's Data Syncs (HTTP ${res.status}).`, res.status);
  type Listed = { name?: string; description?: string; creatorUid?: string; createTime?: string; uids?: unknown[] };
  let data: Listed[] = [];
  try {
    data = JSON.parse(res.body).data ?? [];
  } catch {
    throw new TakApiError("The TAK Server's list of Data Syncs couldn't be read.", res.status);
  }
  return data
    .filter((m): m is Listed & { name: string } => typeof m?.name === "string" && m.name.length > 0)
    .map((m) => {
      const created = m.createTime ? Date.parse(m.createTime) : NaN;
      return {
        name: m.name,
        description: m.description ?? "",
        creatorUid: m.creatorUid ?? "",
        ...(Number.isFinite(created) ? { created } : {}),
        items: Array.isArray(m.uids) ? m.uids.length : 0,
      };
    })
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.name.localeCompare(b.name));
}
