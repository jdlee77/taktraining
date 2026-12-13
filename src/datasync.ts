/**
 * Data Syncs on a TAK Server (called "missions" in the TAK Server API).
 * Each Scenario has one; Runs publish into it, so only its subscribers see them.
 */
import type { Scenario } from "./scenario.ts";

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
   * Create the Data Sync unless it already exists. Returns true if it was created.
   * No groups are named: TAK Server then creates it in the platform user's own groups
   * (unless that user is in __ANON__), so Participants sharing a group with it can find it.
   */
  async ensure(description: string): Promise<boolean> {
    const existing = await this.api.request("GET", this.base);
    if (existing.status === 200) {
      if (!this.tokens.get(this.name)) {
        throw new TakApiError(
          `The Data Sync "${this.name}" already exists but wasn't created by this device, so it can't publish into it. ` +
            "Delete that Data Sync on the TAK Server (or use the device that created it), then start again.",
          403,
        );
      }
      return false;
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
    if (created.status < 200 || created.status >= 300) this.fail("create", created);

    let token: string | undefined;
    try {
      token = JSON.parse(created.body).data?.[0]?.token;
    } catch {
      // handled below
    }
    if (!token) throw new TakApiError(`The TAK Server created "${this.name}" but didn't return its owner token.`, created.status);
    this.tokens.set(this.name, token);
    return true;
  }

  /** True if this device created the Data Sync (and so can change or delete it). */
  get ownedHere(): boolean {
    return !!this.tokens.get(this.name);
  }

  /** Delete the Data Sync from the TAK Server. Returns false if it didn't exist. */
  async delete(): Promise<boolean> {
    if (!this.ownedHere) {
      const res = await this.api.request("GET", this.base);
      if (res.status === 404) return false;
      if (res.status === 200)
        throw new TakApiError(
          `The Data Sync "${this.name}" wasn't created by this device, so it can't delete it. Delete it on the TAK Server (Data Sync / Mission Manager) instead.`,
          403,
        );
      this.fail("delete", res);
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
        : "";
    throw new TakApiError(
      `Couldn't ${action} the Data Sync "${this.name}" (HTTP ${res.status}${reason ? `: ${reason}` : ""}).${hint}`,
      res.status,
    );
  }
}
